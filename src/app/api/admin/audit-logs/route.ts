import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { hasPermission } from "@/lib/rbac/permissions";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

function toIstRangeIso(dateStr: string, endOfDay: boolean): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  return `${dateStr}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}+05:30`;
}

export interface AuditLogRow {
  id: string;
  shop_id: string;
  branch_id: string | null;
  actor_user_id: string | null;
  actor_name: string;
  actor_staff_code: string | null;
  actor_role: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  display_code: string | null;
  before_json: Record<string, unknown> | null;
  after_json: Record<string, unknown> | null;
  metadata: Record<string, unknown> | null;
  reason: string | null;
  created_at: string;
}

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, ["staff:manage_branch", "staff:manage_admins"]);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const url = new URL(req.url);
  const actorId = (url.searchParams.get("actor_id") || "").trim();
  const actionFilter = (url.searchParams.get("action") || "").trim();
  const requestedBranchId = (url.searchParams.get("branch_id") || "").trim();
  const branchId = hasPermission(access.role, "branch:switch_all")
    ? requestedBranchId
    : access.branchId;
  const roleGroup = (url.searchParams.get("role_group") || "").trim().toLowerCase();
  const q = (url.searchParams.get("q") || "").trim().toLowerCase();
  const fromDate = (url.searchParams.get("from") || "").trim();
  const toDate = (url.searchParams.get("to") || "").trim();
  const limit = Math.min(100, Math.max(10, Number(url.searchParams.get("limit") || 40)));
  const spOffset = Math.max(0, Number(url.searchParams.get("salesperson_offset") || 0));
  const admOffset = Math.max(0, Number(url.searchParams.get("admin_offset") || 0));

  const admin = createAdminSupabaseClient();
  let query = admin
    .from("audit_logs")
    .select(
      "id, shop_id, branch_id, actor_user_id, actor_role, action, entity_type, entity_id, display_code, before_json, after_json, metadata, reason, created_at"
    )
    .eq("shop_id", access.shopId)
    .order("created_at", { ascending: false })
    .limit(500);

  if (actorId) query = query.eq("actor_user_id", actorId);
  if (branchId && branchId !== "all") query = query.eq("branch_id", branchId);
  if (actionFilter && actionFilter !== "all") query = query.eq("action", actionFilter);
  if (roleGroup === "salesperson") query = query.eq("actor_role", "salesperson");
  else if (roleGroup === "admin") query = query.in("actor_role", ["admin", "owner"]);

  const fromIso = fromDate ? toIstRangeIso(fromDate, false) : null;
  const toIso = toDate ? toIstRangeIso(toDate, true) : null;
  if (fromIso) query = query.gte("created_at", fromIso);
  if (toIso) query = query.lte("created_at", toIso);

  const [{ data, error }, { data: members }] = await Promise.all([
    query,
    admin
      .from("shop_members")
      .select("user_id, staff_code, role")
      .eq("shop_id", access.shopId),
  ]);

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  const memberMap = new Map(
    (members ?? []).map((m) => [
      m.user_id as string,
      { staff_code: (m.staff_code as string | null) ?? null, role: m.role as string },
    ])
  );

  const userNameMap = new Map<string, string>();
  try {
    const { data: users } = await admin.auth.admin.listUsers({ perPage: 200 });
    for (const u of users?.users ?? []) {
      userNameMap.set(
        u.id,
        (u.user_metadata?.full_name as string | undefined) ||
          u.email?.split("@")[0] ||
          "Staff"
      );
    }
  } catch {
    // non-fatal
  }

  let logs: AuditLogRow[] = (data ?? []).map((row) => {
    const before = (row.before_json ?? null) as Record<string, unknown> | null;
    const after = (row.after_json ?? null) as Record<string, unknown> | null;
    const displayCode =
      (row.display_code as string | null) ||
      (after?.display_code as string | undefined) ||
      (before?.display_code as string | undefined) ||
      null;
    const actorInfo = row.actor_user_id ? memberMap.get(row.actor_user_id as string) : undefined;
    return {
      id: row.id as string,
      shop_id: row.shop_id as string,
      branch_id: (row.branch_id as string | null) ?? null,
      actor_user_id: (row.actor_user_id as string | null) ?? null,
      actor_name: row.actor_user_id
        ? userNameMap.get(row.actor_user_id as string) || "Staff"
        : "System",
      actor_staff_code: actorInfo?.staff_code ?? null,
      actor_role: row.actor_role as string,
      action: row.action as string,
      entity_type: row.entity_type as string,
      entity_id: (row.entity_id as string | null) ?? null,
      display_code: displayCode,
      before_json: before,
      after_json: after,
      metadata: (row.metadata ?? null) as Record<string, unknown> | null,
      reason: (row.reason as string | null) ?? null,
      created_at: row.created_at as string,
    };
  });

  if (q) {
    logs = logs.filter((l) => {
      const hay = JSON.stringify({
        action: l.action,
        display_code: l.display_code,
        actor_name: l.actor_name,
        actor_staff_code: l.actor_staff_code,
        entity_type: l.entity_type,
        entity_id: l.entity_id,
        reason: l.reason,
        before: l.before_json,
        after: l.after_json,
      }).toLowerCase();
      return hay.includes(q);
    });
  }

  const allSalesperson = logs.filter((l) => l.actor_role === "salesperson");
  const allCashManager = logs.filter((l) => l.actor_role === "billing_manager");
  const allAdmin = logs.filter((l) => l.actor_role === "admin" || l.actor_role === "owner");

  const priceChangesCount = logs.filter((l) => {
    if (l.action === "price_updated" || l.action === "price.update") return true;
    const bPrice = l.before_json?.retail_price;
    const aPrice = l.after_json?.retail_price;
    return bPrice !== undefined && aPrice !== undefined && String(bPrice) !== String(aPrice);
  }).length;

  const salespersonSlice = allSalesperson.slice(spOffset, spOffset + limit);
  const adminSlice = allAdmin.slice(admOffset, admOffset + limit);

  const actors = (members ?? []).map((m) => ({
    user_id: m.user_id as string,
    name: userNameMap.get(m.user_id as string) || "Staff",
    staff_code: (m.staff_code as string | null) ?? null,
    role: m.role as string,
  }));

  return NextResponse.json({
    logs,
    salesperson_logs: salespersonSlice,
    cash_manager_logs: allCashManager.slice(0, limit),
    admin_logs: adminSlice,
    has_more_salesperson: spOffset + limit < allSalesperson.length,
    has_more_admin: admOffset + limit < allAdmin.length,
    summary: {
      salesperson_count: allSalesperson.length,
      cash_manager_count: allCashManager.length,
      admin_count: allAdmin.length,
      price_changes_count: priceChangesCount,
      total_count: logs.length,
    },
    actors,
  });
}
