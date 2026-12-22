import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const ALLOWED_PERIODS = new Set(["week", "month", "3_months", "semi_annual", "year"]);

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, [
    "inventory:intake",
    "inventory:reprint_tag",
    "reports:branch_kpi",
  ]);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const rawPeriod = (new URL(req.url).searchParams.get("period") || "month").toLowerCase();
  const period = ALLOWED_PERIODS.has(rawPeriod) ? rawPeriod : "month";

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin.rpc("get_salesperson_profile_stats", {
    p_shop_id: access.shopId,
    p_user_id: access.user.id,
    p_period: period,
  });

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  const fullName =
    (access.user.user_metadata?.full_name as string | undefined) ||
    (access.user.user_metadata?.name as string | undefined) ||
    access.user.email?.split("@")[0] ||
    "Staff";

  return NextResponse.json({
    ...((data ?? {}) as Record<string, unknown>),
    full_name: fullName,
    email: access.user.email ?? null,
    shop_code: access.shopCode,
    shop_name: access.shop.name,
  });
}
