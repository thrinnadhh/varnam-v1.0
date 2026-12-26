import { NextResponse } from "next/server";
import { fetchPublicVariant } from "@/lib/public-queries";
import { getOptionalQrViewer } from "@/lib/qr-access-server";

export async function GET(
  _req: Request,
  context: { params: Promise<{ variantId: string }> }
) {
  try {
    const { variantId } = await context.params;
    const viewer = await getOptionalQrViewer();
    const data = await fetchPublicVariant(variantId, viewer);
    if (!data) {
      return NextResponse.json({ error: "Variant not found" }, { status: 404 });
    }
    return NextResponse.json(data, {
      headers: {
        "Cache-Control": "no-store",
        Vary: "Cookie",
      },
    });
  } catch (err) {
    console.error("GET /api/public/variants/[variantId] error:", err);
    return NextResponse.json({ error: "Failed to load product" }, { status: 500 });
  }
}
