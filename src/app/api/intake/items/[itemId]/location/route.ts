import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import { invalidateInventoryCache } from "@/lib/cache";
import { recordAuditLog } from "@/lib/audit/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const bodySchema = z.object({
  shelfNote: z.string().trim().max(120),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ itemId: string }> }
) {
  const guard = await requireStaffAccess(req, "inventory:edit_shelf");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const subCheck = await requireActiveSubscription(access.shopId);
  if (!subCheck.ok) return subCheck.response;

  const { itemId } = await context.params;
  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid shelfNote (max 120 chars)" }, { status: 400 });
  }

  const shelfNote = parsed.data.shelfNote.length > 0 ? parsed.data.shelfNote : null;
  const admin = createAdminSupabaseClient();
  const { data: before } = await admin
    .from("dress_items")
    .select("shelf_note, variant_id, design_variants(group_id), qr_tags(display_code, short_token)")
    .eq("id", itemId)
    .eq("shop_id", access.shopId)
    .maybeSingle();

  const { error } = await access.supabase
    .from("dress_items")
    .update({ shelf_note: shelfNote })
    .eq("id", itemId)
    .eq("shop_id", access.shopId);

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  const qrRel = before?.qr_tags as
    | { display_code?: string; short_token?: string }
    | Array<{ display_code?: string; short_token?: string }>
    | null;
  const qr = Array.isArray(qrRel) ? qrRel[0] : qrRel;
  const dvRel = before?.design_variants as
    | { group_id?: string }
    | Array<{ group_id?: string }>
    | null;
  const dv = Array.isArray(dvRel) ? dvRel[0] : dvRel;

  await Promise.all([
    invalidateInventoryCache({
      shopId: access.shopId,
      shopCode: access.shopCode,
      shortTokens: qr?.short_token ? [qr.short_token] : [],
      variantIds: before?.variant_id ? [before.variant_id as string] : [],
      groupIds: dv?.group_id ? [dv.group_id] : [],
    }),
    recordAuditLog({
      shopId: access.shopId,
      branchId: access.branchId,
      actorUserId: access.user.id,
      actorRole: access.role,
      action: "shelf_updated",
      entityType: "dress_item",
      entityId: itemId,
      displayCode: qr?.display_code ?? null,
      before: { shelf_note: before?.shelf_note ?? null },
      after: { shelf_note: shelfNote },
    }),
  ]);

  return NextResponse.json({ ok: true, shelf_note: shelfNote });
}
