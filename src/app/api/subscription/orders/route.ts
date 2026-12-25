import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  if (access.role !== "owner") {
    return NextResponse.json(
      { error: { code: "OWNER_ONLY", message: "Only the Shop Owner can view billing orders." } },
      { status: 403 }
    );
  }

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin
    .from("saas_payment_orders")
    .select("id, cf_order_id, plan_code, billing_cycle, amount_inr, currency, status, period_start, period_end, paid_at, created_at")
    .eq("shop_id", access.shopId)
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ orders: data ?? [] }, { headers: { "Cache-Control": "no-store" } });
}
