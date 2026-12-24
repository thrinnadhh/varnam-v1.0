import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { buildUtf8Csv } from "@/lib/audit";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PAGE_SIZE = 1000;

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, "reports:branch_kpi");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const url = new URL(req.url);
  const type = (url.searchParams.get("type") || "invoices").toLowerCase();
  const fromParam = url.searchParams.get("from")?.trim() || "";
  const toParam = url.searchParams.get("to")?.trim() || "";

  if (!DATE_RE.test(fromParam) || !DATE_RE.test(toParam)) {
    return NextResponse.json(
      { error: "Valid from and to dates (YYYY-MM-DD) are required." },
      { status: 400 }
    );
  }
  if (!["b2cs", "hsn", "invoices"].includes(type)) {
    return NextResponse.json(
      { error: "type must be one of: b2cs, hsn, invoices" },
      { status: 400 }
    );
  }

  const fromIso = `${fromParam}T00:00:00.000+05:30`;
  const toIso = `${toParam}T23:59:59.999+05:30`;

  const admin = createAdminSupabaseClient();
  const invoices: Array<Record<string, unknown>> = [];

  for (let offset = 0; ; offset += PAGE_SIZE) {
    let query = admin
      .from("invoices")
      .select(
        "id, invoice_number, transaction_id, invoice_type, created_at, customer_name, customer_phone, customer_gstin, supply_type, subtotal, discount_amount, tax_amount, grand_total, amount_paid, balance_due, payment_status, due_at, settled_at, status, invoice_items(description_snapshot, hsn_code, hsn_snapshot, qty, unit_price, discount_amount, tax_rate, tax_amount, cgst_amount, sgst_amount, igst_amount, line_total)"
      )
      .eq("shop_id", access.shopId)
      .neq("status", "voided")
      .gte("created_at", fromIso)
      .lte("created_at", toIso)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);

    if (access.role !== "owner") {
      query = query.eq("branch_id", access.branchId);
    }

    const { data, error } = await query;
    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    const batch = (data ?? []) as Array<Record<string, unknown>>;
    invoices.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }

  let csv = "";
  const filename = `gstr1-${type}-${fromParam}-to-${toParam}.csv`;

  if (type === "b2cs") {
    const groups = new Map<
      string,
      {
        supplyType: string;
        rate: number;
        taxable: number;
        cgst: number;
        sgst: number;
        igst: number;
        cess: number;
      }
    >();

    for (const inv of invoices) {
      const supplyType = String(inv.supply_type || "intra_state");
      const items = (inv.invoice_items ?? []) as Array<Record<string, unknown>>;
      for (const it of items) {
        const rate = Number(it.tax_rate ?? 0);
        const lineTotal = Number(it.line_total ?? 0);
        const taxAmt = Number(it.tax_amount ?? 0);
        const taxable = round2(lineTotal - taxAmt);
        const key = `${supplyType}::${rate}`;
        const cur = groups.get(key) ?? {
          supplyType,
          rate,
          taxable: 0,
          cgst: 0,
          sgst: 0,
          igst: 0,
          cess: 0,
        };
        cur.taxable = round2(cur.taxable + taxable);
        cur.cgst = round2(cur.cgst + Number(it.cgst_amount ?? (supplyType === "intra_state" ? taxAmt / 2 : 0)));
        cur.sgst = round2(cur.sgst + Number(it.sgst_amount ?? (supplyType === "intra_state" ? taxAmt / 2 : 0)));
        cur.igst = round2(cur.igst + Number(it.igst_amount ?? (supplyType === "inter_state" ? taxAmt : 0)));
        groups.set(key, cur);
      }
    }

    const headers = [
      "Supply Type",
      "Rate (%)",
      "Taxable Value",
      "CGST Amount",
      "SGST Amount",
      "IGST Amount",
      "Cess Amount",
    ];
    const rows = Array.from(groups.values()).map((g) => [
      g.supplyType === "inter_state" ? "INTER-STATE" : "INTRA-STATE",
      g.rate,
      g.taxable.toFixed(2),
      g.cgst.toFixed(2),
      g.sgst.toFixed(2),
      g.igst.toFixed(2),
      g.cess.toFixed(2),
    ]);
    csv = buildUtf8Csv(headers, rows);
  } else if (type === "hsn") {
    const groups = new Map<
      string,
      {
        hsn: string;
        description: string;
        uqc: string;
        qty: number;
        totalValue: number;
        rate: number;
        taxable: number;
        cgst: number;
        sgst: number;
        igst: number;
      }
    >();

    for (const inv of invoices) {
      const supplyType = String(inv.supply_type || "intra_state");
      const items = (inv.invoice_items ?? []) as Array<Record<string, unknown>>;
      for (const it of items) {
        const hsn = String(it.hsn_code || it.hsn_snapshot || "NA").trim();
        const rate = Number(it.tax_rate ?? 0);
        const qty = Number(it.qty ?? 1);
        const lineTotal = Number(it.line_total ?? 0);
        const taxAmt = Number(it.tax_amount ?? 0);
        const taxable = round2(lineTotal - taxAmt);
        const key = `${hsn}::${rate}`;
        const cur = groups.get(key) ?? {
          hsn,
          description: String(it.description_snapshot || "Apparel"),
          uqc: "PCS",
          qty: 0,
          totalValue: 0,
          rate,
          taxable: 0,
          cgst: 0,
          sgst: 0,
          igst: 0,
        };
        cur.qty += qty;
        cur.totalValue = round2(cur.totalValue + lineTotal);
        cur.taxable = round2(cur.taxable + taxable);
        cur.cgst = round2(cur.cgst + Number(it.cgst_amount ?? (supplyType === "intra_state" ? taxAmt / 2 : 0)));
        cur.sgst = round2(cur.sgst + Number(it.sgst_amount ?? (supplyType === "intra_state" ? taxAmt / 2 : 0)));
        cur.igst = round2(cur.igst + Number(it.igst_amount ?? (supplyType === "inter_state" ? taxAmt : 0)));
        groups.set(key, cur);
      }
    }

    const headers = [
      "HSN",
      "Description",
      "UQC",
      "Total Quantity",
      "Total Value",
      "Rate (%)",
      "Taxable Value",
      "CGST Amount",
      "SGST Amount",
      "IGST Amount",
    ];
    const rows = Array.from(groups.values()).map((g) => [
      g.hsn,
      g.description,
      g.uqc,
      g.qty,
      g.totalValue.toFixed(2),
      g.rate,
      g.taxable.toFixed(2),
      g.cgst.toFixed(2),
      g.sgst.toFixed(2),
      g.igst.toFixed(2),
    ]);
    csv = buildUtf8Csv(headers, rows);
  } else {
    const headers = [
      "Invoice Number",
      "Transaction ID",
      "Invoice Date",
      "Customer Name",
      "Customer Phone",
      "Customer GSTIN",
      "Supply Type",
      "Subtotal",
      "Discount",
      "Tax Amount",
      "Grand Total",
      "Amount Paid",
      "Balance Due",
      "Payment Status",
      "Due At",
      "Settled At",
    ];
    const rows = invoices.map((inv) => [
      inv.invoice_number,
      inv.transaction_id,
      inv.created_at,
      inv.customer_name || "Walk-in",
      inv.customer_phone || "",
      inv.customer_gstin || "",
      inv.supply_type || "intra_state",
      Number(inv.subtotal ?? 0).toFixed(2),
      Number(inv.discount_amount ?? 0).toFixed(2),
      Number(inv.tax_amount ?? 0).toFixed(2),
      Number(inv.grand_total ?? 0).toFixed(2),
      Number(inv.amount_paid ?? 0).toFixed(2),
      Number(inv.balance_due ?? 0).toFixed(2),
      inv.payment_status || "paid",
      inv.due_at || "",
      inv.settled_at || "",
    ]);
    csv = buildUtf8Csv(headers, rows);
  }

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
