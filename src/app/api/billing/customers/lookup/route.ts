import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

function normalizeIndianPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  return digits.length > 10 ? digits.slice(-10) : digits;
}

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, "billing:checkout");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const rawPhone = new URL(req.url).searchParams.get("phone") || "";
  const phone = normalizeIndianPhone(rawPhone);
  if (phone.length < 10) {
    return NextResponse.json({ customer: null });
  }

  const admin = createAdminSupabaseClient();
  const { data: customer } = await admin
    .from("shop_customers")
    .select("id, phone, name, email, gstin, notes, total_visits, total_spent, store_credit_balance, last_visit_at")
    .eq("shop_id", access.shopId)
    .eq("phone", phone)
    .maybeSingle();

  return NextResponse.json({ customer: customer ?? null });
}
