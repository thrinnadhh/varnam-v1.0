import { NextResponse } from "next/server";
import { getStaffContext } from "@/lib/auth";

export async function GET(req: Request) {
  const auth = await getStaffContext(req, ["reports:shift_close", "billing:returns"]);
  if (!auth.ok) return auth.response;

  const url = new URL(req.url);
  const q = (url.searchParams.get("q") || "").trim().toLowerCase();

  const { data: invoices, error } = await auth.supabase
    .from("invoices")
    .select(
      "id, public_token, invoice_number, invoice_type, customer_name, customer_phone, subtotal, discount_amount, tax_amount, grand_total, status, created_at, invoice_items(id, dress_item_id, variant_id, tag_code_snapshot, description_snapshot, size_snapshot, qty, unit_price, line_total, line_status, returned_at), invoice_payments(id, method, amount, reference_note)"
    )
    .eq("shop_id", auth.ctx.shopId)
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  let list = invoices ?? [];
  if (q) {
    list = list.filter(
      (inv) =>
        inv.invoice_number.toLowerCase().includes(q) ||
        (inv.customer_name ?? "").toLowerCase().includes(q) ||
        (inv.customer_phone ?? "").toLowerCase().includes(q) ||
        (inv.invoice_items ?? []).some((it: { tag_code_snapshot?: string | null }) =>
          (it.tag_code_snapshot ?? "").toLowerCase().includes(q)
        )
    );
  }

  return NextResponse.json({ invoices: list });
}
