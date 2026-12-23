import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, ["reports:branch_kpi", "reports:shift_close"]);
  if (!guard.ok) return guard.response;

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin
    .from("eod_cash_drawer_closes")
    .select("*")
    .eq("shop_id", guard.access.shopId)
    .order("business_date", { ascending: false })
    .limit(60);

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ closes: data ?? [] });
}
