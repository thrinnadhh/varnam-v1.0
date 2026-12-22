import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, ["billing:returns", "reports:shift_close"]);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const rawQ = (new URL(req.url).searchParams.get("q") || "").trim();
  const q = rawQ.toLowerCase();

  const admin = createAdminSupabaseClient();
  const { data: invoices, error } = await admin
    .from("invoices")
    .select(
      "id, transaction_id, public_token, invoice_number, invoice_type, customer_name, customer_phone, customer_email, customer_gstin, is_walk_in, payment_mode, discount_type, discount_value, subtotal, discount_amount, tax_amount, grand_total, status, created_at, invoice_items(id, dress_item_id, variant_id, tag_code_snapshot, description_snapshot, size_snapshot, qty, unit_price, discount_amount, line_total, net_paid_amount, line_status, returned_at), invoice_payments(id, method, amount, reference_note)"
    )
    .eq("shop_id", access.shopId)
    .order("created_at", { ascending: false })
    .limit(150);

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  let list = invoices ?? [];
  if (q) {
    const digitsOnly = q.replace(/\D/g, "");
    list = list.filter((inv) => {
      const txn = (inv.transaction_id as string | null) ?? "";
      const num = (inv.invoice_number as string | null) ?? "";
      const name = (inv.customer_name as string | null) ?? "";
      const phone = (inv.customer_phone as string | null) ?? "";
      const itemHit = ((inv.invoice_items ?? []) as Array<{ tag_code_snapshot?: string | null }>).some(
        (it) => (it.tag_code_snapshot ?? "").toLowerCase().includes(q)
      );
      return (
        txn.toLowerCase().includes(q) ||
        (digitsOnly.length >= 3 && txn.includes(digitsOnly)) ||
        num.toLowerCase().includes(q) ||
        name.toLowerCase().includes(q) ||
        phone.toLowerCase().includes(q) ||
        itemHit
      );
    });
  }

  return NextResponse.json({ invoices: list });
}
