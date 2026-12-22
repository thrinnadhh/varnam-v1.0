import { NextResponse } from "next/server";
import { fetchPublicShopCatalog } from "@/lib/public-queries";

export async function GET(
  _req: Request,
  context: { params: Promise<{ shopCode: string }> }
) {
  try {
    const { shopCode } = await context.params;
    const data = await fetchPublicShopCatalog(shopCode);
    if (!data) {
      return NextResponse.json({ error: "Shop not found" }, { status: 404 });
    }
    return NextResponse.json(data, {
      headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=120" },
    });
  } catch (err) {
    console.error("GET /api/public/shops/[shopCode] error:", err);
    return NextResponse.json({ error: "Failed to load shop catalog" }, { status: 500 });
  }
}
