import { NextResponse } from "next/server";
import { getStaffContext } from "@/lib/auth";
import { createBatchSchema } from "@/lib/validators";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import { recordAuditLog } from "@/lib/audit/logger";

export async function POST(req: Request) {
  const auth = await getStaffContext(req, "inventory:print_qr_pdf");
  if (!auth.ok) return auth.response;

  const subCheck = await requireActiveSubscription(auth.ctx.shopId);
  if (!subCheck.ok) return subCheck.response;

  try {
    const body = await req.json();
    const parsed = createBatchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { data, error } = await auth.supabase.rpc("generate_qr_batch", {
      p_shop_id: auth.ctx.shopId,
      p_count: parsed.data.count,
      p_actor_id: auth.ctx.userId,
    });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    const result = data as { batch_no: number; count: number; generated_tags: unknown[] };
    await recordAuditLog({
      shopId: auth.ctx.shopId,
      actorUserId: auth.ctx.userId,
      actorRole: auth.ctx.role,
      action: "qr_batch_generated",
      entityType: "qr_batch",
      entityId: String(result.batch_no),
      after: {
        batch_no: result.batch_no,
        count: result.count,
        preset: parsed.data.preset,
      },
      summary: `Generated QR batch #${result.batch_no} (${result.count} tags, ${parsed.data.preset})`,
    });
    return NextResponse.json({
      ...result,
      preset: parsed.data.preset,
      pdf_url: `/api/qr/batch/${result.batch_no}/pdf?preset=${parsed.data.preset}`,
    });
  } catch (err) {
    console.error("POST /api/qr/batch error:", err);
    return NextResponse.json({ error: "Failed to generate QR batch" }, { status: 500 });
  }
}
