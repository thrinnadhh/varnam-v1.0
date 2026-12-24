import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { getShopSubscriptionSnapshot } from "@/lib/subscription-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

/**
 * GET /api/admin/subscription
 * Accessible to `owner` and `admin` even when shop is `expired` or `locked`
 * so they can inspect renewal status and usage.
 */
export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, "reports:branch_kpi");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const admin = createAdminSupabaseClient();

  const [subscription, plansRes] = await Promise.all([
    getShopSubscriptionSnapshot(access.shopId, { bypassCache: true }),
    admin
      .from("subscription_plans")
      .select("code, name, price_inr_monthly, max_active_dresses, max_photos_per_dress, max_branches, max_staff, is_active")
      .eq("is_active", true)
      .order("price_inr_monthly", { ascending: true }),
  ]);

  const safeSubscription = subscription
    ? (() => {
        const { total_storage_bytes: _omitted, ...rest } = subscription;
        void _omitted;
        return rest;
      })()
    : null;

  return NextResponse.json({
    subscription: safeSubscription,
    plans: plansRes.data ?? [],
  });
}
