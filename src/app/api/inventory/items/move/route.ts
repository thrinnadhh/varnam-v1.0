import { NextResponse } from "next/server";
import { getStaffContext } from "@/lib/auth";
import { moveItemSchema } from "@/lib/validators";
import { invalidateInventoryCache } from "@/lib/cache";
import { recordAuditLog } from "@/lib/audit/logger";
import { mapRpcErrorToHttpStatus } from "@/lib/qr-tokens";

export async function POST(req: Request) {
  const auth = await getStaffContext(req, "inventory:move_group");
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json();
    const parsed = moveItemSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid move payload", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { data, error } = await auth.supabase.rpc("move_variant_or_item_to_group", {
      p_shop_id: auth.ctx.shopId,
      p_target_group_id: parsed.data.target_group_id,
      p_variant_id: parsed.data.variant_id,
      p_dress_item_id: parsed.data.dress_item_id ?? null,
      p_actor_id: auth.ctx.userId,
    });

    if (error) {
      const mapped = mapRpcErrorToHttpStatus(error.message);
      return NextResponse.json({ error: mapped.error }, { status: mapped.status });
    }

    const result = data as {
      moved_variant_id?: string;
      source_variant_id?: string;
      source_group_id?: string;
      target_group_id?: string;
      short_tokens?: string[];
    };

    await Promise.all([
      invalidateInventoryCache({
        shopId: auth.ctx.shopId,
        shopCode: auth.ctx.shopCode,
        shortTokens: result.short_tokens,
        variantIds: [result.moved_variant_id, result.source_variant_id].filter(Boolean) as string[],
        groupIds: [result.source_group_id, result.target_group_id].filter(Boolean) as string[],
      }),
      recordAuditLog({
        shopId: auth.ctx.shopId,
        actorUserId: auth.ctx.userId,
        actorRole: auth.ctx.role,
        action: "group_moved",
        entityType: "dress_item",
        entityId: parsed.data.dress_item_id ?? parsed.data.variant_id,
        before: { group_id: result.source_group_id ?? null },
        after: { group_id: result.target_group_id ?? parsed.data.target_group_id },
      }),
    ]);

    return NextResponse.json(result);
  } catch (err) {
    console.error("POST /api/inventory/items/move error:", err);
    return NextResponse.json({ error: "Failed to move item" }, { status: 500 });
  }
}
