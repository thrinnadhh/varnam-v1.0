import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { buildUtf8Csv, canRoleViewCostByPolicy, getShopPolicy } from "@/lib/audit";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

/**
 * GET /api/admin/finance/exports/:type
 * Types: `gstr1` | `cash-upi-register` | `margins` (strictly Owner or policy-enabled Admin!)
 */
export async function GET(
  req: Request,
  context: { params: Promise<{ type: string }> }
) {
  const { type } = await context.params;
  const guard = await requireStaffAccess(req, "reports:branch_kpi");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const policy = await getShopPolicy(access.shopId);
  const canViewCost = canRoleViewCostByPolicy(access.role, policy);
  const admin = createAdminSupabaseClient();

  if (type === "margins" && !canViewCost) {
    return NextResponse.json(
      { error: "Forbidden: Margin CSV export requires Owner access (or enabled cost-price policy)." },
      { status: 403 }
    );
  }

  const safeCode = access.shopCode.replace(/[^A-Za-z0-9._-]/g, "");
  if (type === "gstr1") {
    const { data: invoices } = await admin
      .from("invoices")
      .select("invoice_number, created_at, invoice_type, customer_name, subtotal, discount_amount, tax_amount, grand_total, status")
      .eq("shop_id", access.shopId)
      .neq("status", "voided")
      .order("created_at", { ascending: false })
      .limit(1000);

    const headers = [
      "Invoice No",
      "Date",
      "Type",
      "Customer / B2C",
      "Taxable Value",
      "CGST",
      "SGST",
      "Total GST",
      "Grand Total",
    ];
    const rows = (invoices ?? []).map((inv) => {
      const tax = Number(inv.tax_amount ?? 0);
      const halfTax = Math.round((tax / 2) * 100) / 100;
      const grand = Number(inv.grand_total ?? 0);
      const taxable = Math.round((grand - tax) * 100) / 100;
      return [
        inv.invoice_number,
        new Date(inv.created_at as string).toISOString().slice(0, 10),
        inv.invoice_type,
        inv.customer_name || "B2C Walk-in",
        taxable.toFixed(2),
        halfTax.toFixed(2),
        (tax - halfTax).toFixed(2),
        tax.toFixed(2),
        grand.toFixed(2),
      ];
    });

    const csv = buildUtf8Csv(headers, rows);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${safeCode}-gstr1-sales.csv"`,
        "Cache-Control": "no-store",
      },
    });
  }

  if (type === "cash-upi-register") {
    const { data: invoices } = await admin
      .from("invoices")
      .select("invoice_number, created_at, grand_total, status, invoice_payments(method, amount)")
      .eq("shop_id", access.shopId)
      .neq("status", "voided")
      .order("created_at", { ascending: false })
      .limit(1000);

    const headers = ["Invoice No", "Date", "Cash", "UPI", "Card", "Store Credit", "Total"];
    const rows = (invoices ?? []).map((inv) => {
      const byMethod = { cash: 0, upi: 0, card: 0, store_credit: 0 };
      for (const p of (inv.invoice_payments ?? []) as Array<{ method: keyof typeof byMethod; amount: number }>) {
        byMethod[p.method] = (byMethod[p.method] ?? 0) + Number(p.amount ?? 0);
      }
      return [
        inv.invoice_number,
        new Date(inv.created_at as string).toISOString().slice(0, 10),
        byMethod.cash.toFixed(2),
        byMethod.upi.toFixed(2),
        byMethod.card.toFixed(2),
        byMethod.store_credit.toFixed(2),
        Number(inv.grand_total ?? 0).toFixed(2),
      ];
    });

    const csv = buildUtf8Csv(headers, rows);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${safeCode}-cash-upi-register.csv"`,
        "Cache-Control": "no-store",
      },
    });
  }

  if (type === "margins") {
    const { data: items } = await admin
      .from("invoice_items")
      .select(
        "description_snapshot, tag_code_snapshot, size_snapshot, qty, line_total, line_status, invoices!inner(shop_id, invoice_number, created_at, status), design_variants(cost_price)"
      )
      .eq("invoices.shop_id", access.shopId)
      .neq("invoices.status", "voided")
      .eq("line_status", "sold")
      .limit(1000);

    const headers = [
      "Invoice No",
      "Date",
      "Item",
      "Tag Code",
      "Size",
      "Qty",
      "Sale Total",
      "Unit Cost",
      "Gross Profit",
      "Margin %",
    ];
    const rows = (items ?? []).map((it) => {
      const invRel = it.invoices as { invoice_number?: string; created_at?: string } | Array<{ invoice_number?: string; created_at?: string }>;
      const inv = Array.isArray(invRel) ? invRel[0] : invRel;
      const dvRel = it.design_variants as { cost_price?: number | null } | Array<{ cost_price?: number | null }> | null;
      const dv = Array.isArray(dvRel) ? dvRel[0] : dvRel;
      const qty = Number(it.qty ?? 1);
      const sale = Number(it.line_total ?? 0);
      const unitCost = dv?.cost_price != null ? Number(dv.cost_price) : 0;
      const profit = sale - unitCost * qty;
      const pct = sale > 0 ? Math.round((profit / sale) * 10000) / 100 : 0;
      return [
        inv?.invoice_number ?? "",
        inv?.created_at ? new Date(inv.created_at).toISOString().slice(0, 10) : "",
        it.description_snapshot,
        it.tag_code_snapshot ?? "",
        it.size_snapshot ?? "",
        qty,
        sale.toFixed(2),
        unitCost.toFixed(2),
        profit.toFixed(2),
        pct.toFixed(2),
      ];
    });

    const csv = buildUtf8Csv(headers, rows);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${safeCode}-margins.csv"`,
        "Cache-Control": "no-store",
      },
    });
  }

  return NextResponse.json({ error: `Unknown export type: ${type}` }, { status: 404 });
}
