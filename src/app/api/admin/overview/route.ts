import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { canRoleViewCostByPolicy, getShopPolicy } from "@/lib/audit";
import { cacheKeys, MAX_PIN_ATTEMPTS } from "@/lib/cache";
import { safeGet, safeGetTtl } from "@/lib/redis";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, "reports:branch_kpi");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const url = new URL(req.url);
  const range = url.searchParams.get("range") || "today";
  const fromParam = url.searchParams.get("from");
  const toParam = url.searchParams.get("to");

  const now = new Date();
  let fromDate = new Date(now);
  fromDate.setHours(0, 0, 0, 0);
  if (range === "7d") fromDate = new Date(now.getTime() - 7 * 86400 * 1000);
  else if (range === "30d") fromDate = new Date(now.getTime() - 30 * 86400 * 1000);
  else if (range === "custom" && fromParam) fromDate = new Date(fromParam);

  const toDate = toParam ? new Date(toParam) : now;
  const policy = await getShopPolicy(access.shopId);
  const showCost = canRoleViewCostByPolicy(access.role, policy);
  const admin = createAdminSupabaseClient();

  const [kpiRes, poolRes, unclipRes, auditRes, membersRes] = await Promise.all([
    admin.rpc("get_owner_kpi_summary", {
      p_shop_id: access.shopId,
      p_branch_id: access.role === "owner" ? null : access.branchId,
      p_from: fromDate.toISOString(),
      p_to: toDate.toISOString(),
    }),
    admin.rpc("get_qr_pool_health", {
      p_shop_id: access.shopId,
      p_branch_id: access.role === "owner" ? null : access.branchId,
    }),
    admin
      .from("dress_items")
      .select("id, size_code, sold_at, active_qr_tag_id, qr_tags(id, tag_code, short_token), design_variants(color_label, dress_groups!group_id(group_code))")
      .eq("shop_id", access.shopId)
      .eq("status", "sold")
      .not("active_qr_tag_id", "is", null)
      .order("sold_at", { ascending: true })
      .limit(25),
    admin
      .from("audit_logs")
      .select("id, actor_role, action, entity_type, entity_id, reason, created_at")
      .eq("shop_id", access.shopId)
      .in("action", [
        "invoice.void",
        "discount.override",
        "tag.force_unclip",
        "pin.unlock",
        "staff.disable",
        "price.update",
        "cost_price.update",
      ])
      .order("created_at", { ascending: false })
      .limit(12),
    admin
      .from("shop_members")
      .select("user_id, role")
      .eq("shop_id", access.shopId)
      .eq("is_active", true),
  ]);

  const rawKpi = (kpiRes.data ?? {}) as Record<string, unknown>;
  const safeKpi = showCost
    ? rawKpi
    : (() => {
        const { gross_margin: _gm, margin_pct: _mp, ...rest } = rawKpi;
        return rest;
      })();

  const pendingUnclipAlerts = (unclipRes.data ?? []).map((it) => {
    const soldAtMs = it.sold_at ? new Date(it.sold_at as string).getTime() : Date.now();
    const ageHours = Math.max(0, Math.round(((Date.now() - soldAtMs) / 3600000) * 10) / 10);
    const severity = ageHours >= 24 ? "red" : ageHours >= policy.unclip_alert_hours ? "amber" : "info";
    const qrRel = it.qr_tags as { id?: string; tag_code?: string; short_token?: string } | Array<{ id?: string; tag_code?: string; short_token?: string }> | null;
    const qr = Array.isArray(qrRel) ? qrRel[0] : qrRel;
    const dvRel = it.design_variants as { color_label?: string; dress_groups?: { group_code?: string } | Array<{ group_code?: string }> | null } | Array<{ color_label?: string; dress_groups?: { group_code?: string } | Array<{ group_code?: string }> | null }> | null;
    const dv = Array.isArray(dvRel) ? dvRel[0] : dvRel;
    const grp = Array.isArray(dv?.dress_groups) ? dv?.dress_groups[0] : dv?.dress_groups;
    return {
      item_id: it.id,
      qr_tag_id: qr?.id ?? it.active_qr_tag_id,
      tag_code: qr?.tag_code ?? "—",
      short_token: qr?.short_token ?? null,
      color_label: dv?.color_label ?? "—",
      group_code: grp?.group_code ?? "—",
      size_code: it.size_code,
      sold_at: it.sold_at,
      age_hours: ageHours,
      severity,
    };
  });

  // Read active 5-attempt PIN lockouts from Upstash Redis (fail-open)
  const pinLockouts: Array<{ user_id: string; role: string; attempts: number; retry_after_sec: number }> = [];
  for (const m of membersRes.data ?? []) {
    const key = cacheKeys.pinFail(access.shopId, m.user_id as string);
    const attempts = (await safeGet<number>(key)) ?? 0;
    if (attempts >= MAX_PIN_ATTEMPTS) {
      const ttl = (await safeGetTtl(key)) ?? 0;
      pinLockouts.push({
        user_id: m.user_id as string,
        role: m.role as string,
        attempts,
        retry_after_sec: Math.max(0, ttl),
      });
    }
  }

  return NextResponse.json({
    shop_code: access.shopCode,
    shop_name: access.shop.name,
    role: access.role,
    can_view_cost: showCost,
    range,
    kpis: safeKpi,
    pool_health: poolRes.data ?? {},
    alerts: {
      pending_unclip: pendingUnclipAlerts,
      pin_lockouts: pinLockouts,
      recent_high_risk: auditRes.data ?? [],
    },
    policy: {
      unclip_alert_hours: policy.unclip_alert_hours,
      max_billing_discount_pct: policy.max_billing_discount_pct,
      admin_can_view_cost_price: policy.admin_can_view_cost_price,
    },
  });
}
