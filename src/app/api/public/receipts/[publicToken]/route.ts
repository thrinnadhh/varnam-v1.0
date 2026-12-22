import { NextResponse } from "next/server";
import { fetchPublicReceipt } from "@/lib/public-queries";

export async function GET(
  _req: Request,
  context: { params: Promise<{ publicToken: string }> }
) {
  try {
    const { publicToken } = await context.params;
    const data = await fetchPublicReceipt(publicToken);
    if (!data) {
      return NextResponse.json({ error: "Receipt not found" }, { status: 404 });
    }
    return NextResponse.json(data, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    console.error("GET /api/public/receipts/[publicToken] error:", err);
    return NextResponse.json({ error: "Failed to load receipt" }, { status: 500 });
  }
}
