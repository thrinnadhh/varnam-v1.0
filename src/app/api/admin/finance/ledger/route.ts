import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, ["reports:shift_close", "reports:branch_kpi"]);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") || "").trim().toLowerCase();
  const mode = (url.searchParams.get("mode") || "").trim().toLowerCase();

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin
    .from("invoices")
    .select(
      "id, public_token, invoice_number, invoice_type, customer_name, customer_phone, subtotal, discount_amount, tax_amount, grand_total, status, voided_at, void_reason, created_by, created_at, invoice_items(id, tag_code_snapshot, description_snapshot, size_snapshot, qty, line_total, line_status), invoice_payments(method, amount)"
    )
    .eq("shop_id", access.shopId)
    .order("created_at", { ascending: false })
    .limit(150);

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  let rows = (data ?? []).map((inv) => {
    const subtotal = Number(inv.subtotal ?? 0);
    const discount = Number(inv.discount_amount ?? 0);
    const discount_pct = subtotal > 0 ? Math.round((discount / subtotal) * 10000) / 100 : 0;
    const tag_codes = ((inv.invoice_items ?? []) as Array<{ tag_code_snapshot?: string | null }>)
      .map((it) => it.tag_code_snapshot)
      .filter(Boolean);
    return {
      ...inv,
      subtotal,
      discount_amount: discount,
      discount_pct,
      tax_amount: Number(inv.tax_amount ?? 0),
      grand_total: Number(inv.grand_total ?? 0),
      tag_codes,
      receipt_url: `/r/${inv.public_token}`,
    };
  });

  if (q) {
    rows = rows.filter(
      (r) =>
        r.invoice_number.toLowerCase().includes(q) ||
        (r.customer_name ?? "").toLowerCase().includes(q) ||
        (r.customer_phone ?? "").toLowerCase().includes(q) ||
        r.tag_codes.some((t) => String(t).toLowerCase().includes(q))
    );
  }

  if (mode && mode !== "all") {
    rows = rows.filter((r) =>
      ((r.invoice_payments ?? []) as Array<{ method: string }>).some((p) => p.method === mode)
    );
  }

  return NextResponse.json({ invoices: rows });
}
