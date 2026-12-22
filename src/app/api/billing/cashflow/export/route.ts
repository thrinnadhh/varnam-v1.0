import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { computeShopCashflow } from "@/lib/billing/cashflow";

function sanitizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, ["billing:checkout", "reports:shift_close"]);
  if (!guard.ok) return guard.response;

  const url = new URL(req.url);
  try {
    const data = await computeShopCashflow({
      shopId: guard.access.shopId,
      period: url.searchParams.get("period"),
      from: url.searchParams.get("from"),
      to: url.searchParams.get("to"),
      paymentMode: url.searchParams.get("payment_mode"),
    });

    const headers = [
      "Type",
      "Transaction ID",
      "Timestamp (IST)",
      "Customer",
      "Items",
      "Payment Mode",
      "Cash (INR)",
      "UPI (INR)",
      "Discount (INR)",
      "Net Total (INR)",
      "Status",
    ];
    const lines = [
      headers.map(sanitizeCsvCell).join(","),
      ...data.ledger.map((row) =>
        [
          row.type,
          row.transaction_id,
          new Date(row.timestamp).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }),
          row.customer,
          row.items_count,
          row.payment_mode,
          row.cash_amount,
          row.upi_amount,
          row.discount_amount,
          row.net_total,
          row.status,
        ]
          .map(sanitizeCsvCell)
          .join(",")
      ),
    ];
    const csv = "\uFEFF" + lines.join("\r\n");
    const safeShopCode = guard.access.shopCode.replace(/[^A-Za-z0-9._-]/g, "");
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="cashflow-${safeShopCode}-${data.range.from}-to-${data.range.to}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    console.error("GET /api/billing/cashflow/export error:", err);
    return NextResponse.json({ error: "Export failed" }, { status: 500 });
  }
}
