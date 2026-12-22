import { NextResponse } from "next/server";
import { getStaffContext } from "@/lib/auth";
import { generateStickerSheetPdf } from "@/lib/pdf-stickers";
import { stickerPresetSchema } from "@/lib/validators";

export async function GET(
  req: Request,
  context: { params: Promise<{ batchNo: string }> }
) {
  const auth = await getStaffContext(req, "inventory:print_qr_pdf");
  if (!auth.ok) return auth.response;

  try {
    const { batchNo } = await context.params;
    const batchNum = Number(batchNo);
    if (!Number.isInteger(batchNum) || batchNum < 1) {
      return NextResponse.json({ error: "Invalid batch number" }, { status: 400 });
    }

    const url = new URL(req.url);
    const presetParsed = stickerPresetSchema.safeParse(url.searchParams.get("preset") ?? "50-up");
    const preset = presetParsed.success ? presetParsed.data : "50-up";

    const { data: tags, error } = await auth.supabase
      .from("qr_tags")
      .select("tag_code, short_token")
      .eq("shop_id", auth.ctx.shopId)
      .eq("batch_no", batchNum)
      .order("tag_code", { ascending: true });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (!tags || tags.length === 0) {
      return NextResponse.json({ error: "No tags found for this batch" }, { status: 404 });
    }

    const pdfBytes = await generateStickerSheetPdf({
      shopCode: auth.ctx.shopCode,
      batchNo: batchNum,
      tags,
      preset,
    });

    const filename = `${auth.ctx.shopCode}-batch-${batchNum}-${preset}.pdf`;
    return new NextResponse(Buffer.from(pdfBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    console.error("GET /api/qr/batch/[batchNo]/pdf error:", err);
    return NextResponse.json({ error: "Failed to build sticker PDF" }, { status: 500 });
  }
}
