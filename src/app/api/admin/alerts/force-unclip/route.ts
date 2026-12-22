import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { writeAuditLog } from "@/lib/audit";
import { invalidateInventoryCache } from "@/lib/cache";
import { mapRpcErrorToHttpStatus } from "@/lib/qr-tokens";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const bodySchema = z.object({
  qr_tag_ids: z.array(z.string().uuid()).min(1).max(100),
  reason: z.string().trim().max(240).optional(),
});

/**
 * POST /api/admin/alerts/force-unclip
 * Frees sold QR tags atomically and writes immutable `tag.force_unclip` audit entry.
 */
export async function POST(req: Request) {
  const guard = await requireStaffAccess(req, "billing:unclip_tag");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  // Verify all supplied qr_tag_ids belong to caller's shop before executing RPC
  const uniqueTagIds = Array.from(new Set(parsed.data.qr_tag_ids));
  const admin = createAdminSupabaseClient();
  const { count: ownedCount } = await admin
    .from("qr_tags")
    .select("id", { count: "exact", head: true })
    .eq("shop_id", access.shopId)
    .in("id", uniqueTagIds);

  if ((ownedCount ?? 0) !== uniqueTagIds.length) {
    return NextResponse.json(
      { error: "One or more QR tags do not belong to this shop." },
      { status: 404 }
    );
  }

  const { data, error } = await access.supabase.rpc("unclip_and_free_tags", {
    p_shop_id: access.shopId,
    p_qr_tag_ids: uniqueTagIds,
    p_actor_id: access.user.id,
  });

  if (error) {
    const mapped = mapRpcErrorToHttpStatus(error.message);
    return NextResponse.json({ error: mapped.error }, { status: mapped.status });
  }

  const result = (data ?? {}) as {
    short_tokens?: string[];
    variant_ids?: string[];
    group_ids?: string[];
  };

  await Promise.all([
    invalidateInventoryCache({
      shopId: access.shopId,
      shopCode: access.shopCode,
      shortTokens: result.short_tokens,
      variantIds: result.variant_ids,
      groupIds: result.group_ids,
    }),
    writeAuditLog({
      shopId: access.shopId,
      branchId: access.branchId,
      actorUserId: access.user.id,
      actorRole: access.role,
      action: "tag.force_unclip",
      entityType: "qr_tag",
      entityId: parsed.data.qr_tag_ids.join(","),
      afterJson: { freed_count: parsed.data.qr_tag_ids.length },
      reason: parsed.data.reason ?? "Admin force-unclip from overview alerts",
    }),
  ]);

  return NextResponse.json({ ok: true, result });
}
