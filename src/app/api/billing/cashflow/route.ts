import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { computeShopCashflow } from "@/lib/billing/cashflow";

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
    return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("GET /api/billing/cashflow error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to compute cash flow" },
      { status: 500 }
    );
  }
}
