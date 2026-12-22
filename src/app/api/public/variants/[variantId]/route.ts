import { NextResponse } from "next/server";
import { fetchPublicVariant } from "@/lib/public-queries";

export async function GET(
  _req: Request,
  context: { params: Promise<{ variantId: string }> }
) {
  try {
    const { variantId } = await context.params;
    const data = await fetchPublicVariant(variantId);
    if (!data) {
      return NextResponse.json({ error: "Variant not found" }, { status: 404 });
    }
    return NextResponse.json(data, {
      headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=120" },
    });
  } catch (err) {
    console.error("GET /api/public/variants/[variantId] error:", err);
    return NextResponse.json({ error: "Failed to load product" }, { status: 500 });
  }
}
