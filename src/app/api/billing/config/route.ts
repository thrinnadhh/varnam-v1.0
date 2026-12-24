import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, "billing:checkout");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const admin = createAdminSupabaseClient();

  const { data: shop, error } = await admin
    .from("shops")
    .select(
      "name, shop_code, phone, address, upi_id, billing_mode, gstin, shop_state_code, receipt_paper_width, receipt_footer, allow_partial_payments, partial_payment_min_pct, default_due_days, max_cash_out_without_pin, is_tax_inclusive, max_discount_pct, discount_pin_required"
    )
    .eq("id", access.shopId)
    .single();

  if (error || !shop) {
    return NextResponse.json({ error: "Shop not found" }, { status: 404 });
  }

  return NextResponse.json({
    shop_name: shop.name,
    shop_code: shop.shop_code,
    shop_phone: shop.phone ?? null,
    shop_address: shop.address ?? null,
    upi_id: shop.upi_id ?? null,
    billing_mode: shop.billing_mode,
    gstin: shop.gstin ?? null,
    shop_state_code: shop.shop_state_code ?? null,
    receipt_paper_width: (shop.receipt_paper_width as "58mm" | "80mm" | "a4") || "80mm",
    receipt_footer: shop.receipt_footer ?? null,
    allow_partial_payments: Boolean(shop.allow_partial_payments),
    partial_payment_min_pct: Number(shop.partial_payment_min_pct ?? 0),
    default_due_days: Number(shop.default_due_days ?? 7),
    max_cash_out_without_pin: Number(shop.max_cash_out_without_pin ?? 1000),
    is_tax_inclusive: Boolean(shop.is_tax_inclusive ?? true),
    max_discount_pct: Number(shop.max_discount_pct ?? 0),
    discount_pin_required: Boolean(shop.discount_pin_required ?? false),
  });
}
