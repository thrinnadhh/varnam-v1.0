import { NextResponse } from "next/server";
import { getStaffContext } from "@/lib/auth";
import { replaceTagSchema } from "@/lib/validators";
import { invalidateInventoryCache } from "@/lib/cache";
import { recordAuditLog } from "@/lib/audit/logger";
import { mapRpcErrorToHttpStatus } from "@/lib/qr-tokens";

export async function POST(req: Request) {
  const auth = await getStaffContext(req, "inventory:replace_tag");
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json();
    const parsed = replaceTagSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { data, error } = await auth.supabase.rpc("replace_item_qr_tag", {
      p_shop_id: auth.ctx.shopId,
      p_dress_item_id: parsed.data.dress_item_id,
      p_new_qr_tag_id: parsed.data.new_qr_tag_id,
      p_old_reason: parsed.data.old_reason,
      p_actor_id: auth.ctx.userId,
    });

    if (error) {
      const mapped = mapRpcErrorToHttpStatus(error.message);
      return NextResponse.json({ error: mapped.error }, { status: mapped.status });
    }

    const result = data as {
      variant_id?: string;
      group_id?: string;
      short_tokens?: string[];
    };

    await Promise.all([
      invalidateInventoryCache({
        shopId: auth.ctx.shopId,
        shopCode: auth.ctx.shopCode,
        shortTokens: result.short_tokens,
        variantIds: result.variant_id ? [result.variant_id] : [],
        groupIds: result.group_id ? [result.group_id] : [],
      }),
      recordAuditLog({
        shopId: auth.ctx.shopId,
        actorUserId: auth.ctx.userId,
        actorRole: auth.ctx.role,
        action: "qr_replaced",
        entityType: "dress_item",
        entityId: parsed.data.dress_item_id,
        after: {
          old_reason: parsed.data.old_reason,
          new_qr_tag_id: parsed.data.new_qr_tag_id,
          short_tokens: result.short_tokens ?? [],
        },
        summary: `Replaced QR tag (${parsed.data.old_reason})`,
      }),
    ]);

    return NextResponse.json(result);
  } catch (err) {
    console.error("POST /api/qr/replace error:", err);
    return NextResponse.json({ error: "Failed to replace QR tag" }, { status: 500 });
  }
}
