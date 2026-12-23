import { NextResponse } from "next/server";
import { requirePlatformSuperAdmin } from "@/lib/super-admin-guard";

export async function GET() {
  const guard = await requirePlatformSuperAdmin();
  if (!guard.ok) return guard.response;

  const { admin } = guard;
  const now = new Date();
  const in7Days = new Date(now.getTime() + 7 * 86400000).toISOString();

  const [shopsRes, subsRes, plansRes, feedbackRes, logsRes, dressesRes] = await Promise.all([
    admin
      .from("shops")
      .select("id, shop_code, name, city, account_status, payment_status, plan_expires_at, grace_until, r2_bytes_used"),
    admin.from("shop_subscriptions").select("shop_id, plan_code, status, expires_at"),
    admin.from("subscription_plans").select("code, name, price_inr_monthly"),
    admin
      .from("platform_feedback_tickets")
      .select("id", { count: "exact", head: true })
      .in("status", ["new", "under_review", "planned", "in_progress"]),
    admin
      .from("platform_audit_logs")
      .select("id, actor_id, action, target_shop_id, metadata, created_at")
      .order("created_at", { ascending: false })
      .limit(12),
    admin.from("dress_items").select("id", { count: "exact", head: true }),
  ]);

  const shops = shopsRes.data ?? [];
  const subsByShop = new Map((subsRes.data ?? []).map((s) => [s.shop_id as string, s]));
  const planPrice = new Map((plansRes.data ?? []).map((p) => [p.code as string, Number(p.price_inr_monthly ?? 0)]));

  let activeShops = 0;
  let expiringSoon = 0;
  let unpaidCount = 0;
  let frozenOrHold = 0;
  let graceCount = 0;
  let mrrInr = 0;
  let totalR2Bytes = 0;

  const upcomingRenewals: Array<{
    id: string;
    shop_code: string;
    name: string;
    city: string | null;
    account_status: string;
    payment_status: string;
    plan_code: string;
    expires_at: string | null;
    grace_until: string | null;
  }> = [];

  for (const s of shops) {
    const sub = subsByShop.get(s.id as string);
    const planCode = (sub?.plan_code as string) || "starter";
    const expiresAt = (s.plan_expires_at as string | null) || (sub?.expires_at as string | null) || null;
    const status = (s.account_status as string) || "active";
    const payStatus = (s.payment_status as string) || "paid";
    totalR2Bytes += Number(s.r2_bytes_used ?? 0);

    if (status === "active" || status === "grace_period") {
      activeShops += 1;
      if (payStatus === "paid") {
        mrrInr += planPrice.get(planCode) ?? 0;
      }
    }
    if (status === "grace_period") graceCount += 1;
    if (status === "frozen" || status === "on_hold") frozenOrHold += 1;
    if (payStatus === "unpaid" || payStatus === "overdue") unpaidCount += 1;

    if (expiresAt && expiresAt <= in7Days) {
      expiringSoon += 1;
      upcomingRenewals.push({
        id: s.id as string,
        shop_code: s.shop_code as string,
        name: s.name as string,
        city: (s.city as string | null) ?? null,
        account_status: status,
        payment_status: payStatus,
        plan_code: planCode,
        expires_at: expiresAt,
        grace_until: (s.grace_until as string | null) ?? null,
      });
    }
  }

  upcomingRenewals.sort((a, b) =>
    (a.expires_at ?? "9999").localeCompare(b.expires_at ?? "9999")
  );

  return NextResponse.json({
    active_shops: activeShops,
    total_shops: shops.length,
    expiring_soon_count: expiringSoon,
    unpaid_count: unpaidCount,
    frozen_or_hold_count: frozenOrHold,
    grace_period_count: graceCount,
    mrr_inr: mrrInr,
    total_dresses: dressesRes.count ?? 0,
    total_r2_bytes: totalR2Bytes,
    open_feedback_count: feedbackRes.count ?? 0,
    upcoming_renewals: upcomingRenewals.slice(0, 10),
    recent_platform_logs: logsRes.data ?? [],
  });
}
