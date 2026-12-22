import { NextResponse } from "next/server";
import { getStaffContext } from "@/lib/auth";
import { unclipTagsSchema } from "@/lib/validators";
import { invalidateInventoryCache } from "@/lib/cache";
import { recordAuditLog } from "@/lib/audit/logger";
import { mapRpcErrorToHttpStatus } from "@/lib/qr-tokens";

export async function POST(req: Request) {
  const auth = await getStaffContext(req, "billing:unclip_tag");
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json();
    const parsed = unclipTagsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { data, error } = await auth.supabase.rpc("unclip_and_free_tags", {
      p_shop_id: auth.ctx.shopId,
      p_qr_tag_ids: parsed.data.qr_tag_ids,
      p_actor_id: auth.ctx.userId,
    });

    if (error) {
      const mapped = mapRpcErrorToHttpStatus(error.message);
      return NextResponse.json({ error: mapped.error }, { status: mapped.status });
    }

    const result = data as {
      freed_tag_ids?: string[];
      short_tokens?: string[];
      variant_ids?: string[];
      group_ids?: string[];
    };

    await Promise.all([
      invalidateInventoryCache({
        shopId: auth.ctx.shopId,
        shopCode: auth.ctx.shopCode,
        shortTokens: result.short_tokens,
        variantIds: result.variant_ids,
        groupIds: result.group_ids,
      }),
      recordAuditLog({
        shopId: auth.ctx.shopId,
        actorUserId: auth.ctx.userId,
        actorRole: auth.ctx.role,
        action: "tag_unclipped",
        entityType: "qr_tag",
        after: {
          freed_tag_ids: result.freed_tag_ids ?? parsed.data.qr_tag_ids,
          short_tokens: result.short_tokens ?? [],
        },
        summary: `Unclipped & freed ${(result.freed_tag_ids ?? parsed.data.qr_tag_ids).length} tag(s)`,
      }),
    ]);

    return NextResponse.json(result);
  } catch (err) {
    console.error("POST /api/qr/unclip error:", err);
    return NextResponse.json({ error: "Failed to unclip tags" }, { status: 500 });
  }
}
