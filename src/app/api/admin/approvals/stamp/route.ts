import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import { invalidateInventoryCache } from "@/lib/cache";
import { recordAuditLog } from "@/lib/audit/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const stampSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(200),
  decision: z.enum(["approved", "rejected"]),
  adjusted_price: z.number().finite().positive().optional(),
  note: z.string().trim().max(240).optional(),
});

export async function POST(req: Request) {
  const guard = await requireStaffAccess(req, ["staff:manage_branch", "staff:manage_admins"]);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const subCheck = await requireActiveSubscription(access.shopId);
  if (!subCheck.ok) return subCheck.response;

  const parsed = stampSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid approval payload" },
      { status: 400 }
    );
  }

  const admin = createAdminSupabaseClient();
  if (access.role === "admin") {
    const { data: selfMem } = await admin
      .from("shop_members")
      .select("can_approve_prices")
      .eq("shop_id", access.shopId)
      .eq("user_id", access.user.id)
      .maybeSingle();
    if (selfMem && selfMem.can_approve_prices === false) {
      return NextResponse.json(
        {
          error: {
            code: "PRICE_APPROVAL_NOT_PERMITTED",
            message: "Owner has not enabled price approval permission for your account.",
          },
        },
        { status: 403 }
      );
    }
  }
  const nowIso = new Date().toISOString();

  // Verify ownership & collect affected group/variant/tag tokens for Redis eviction
  const { data: variants, error: fetchErr } = await admin
    .from("design_variants")
    .select("id, group_id, color_label, retail_price, approval_status, dress_items(qr_tags(short_token, display_code))")
    .eq("shop_id", access.shopId)
    .in("id", parsed.data.ids);

  if (fetchErr || !variants || variants.length === 0) {
    return NextResponse.json({ error: "No matching variants found in this shop." }, { status: 404 });
  }

  const ownedIds = variants.map((v) => v.id as string);
  const patch: Record<string, unknown> = {
    approval_status: parsed.data.decision,
    approved_by: access.user.id,
    approved_at: nowIso,
    approval_note: parsed.data.note ?? null,
    updated_at: nowIso,
  };
  if (parsed.data.adjusted_price !== undefined && ownedIds.length === 1) {
    patch.retail_price = parsed.data.adjusted_price;
  }

  const { error: updateErr } = await admin
    .from("design_variants")
    .update(patch)
    .eq("shop_id", access.shopId)
    .in("id", ownedIds);

  if (updateErr) {
    return NextResponse.json({ error: updateErr.message }, { status: 400 });
  }

  const shortTokens: string[] = [];
  const groupIds: string[] = [];
  for (const v of variants) {
    if (v.group_id) groupIds.push(v.group_id as string);
    for (const it of (v.dress_items ?? []) as Array<{ qr_tags?: { short_token?: string } | Array<{ short_token?: string }> | null }>) {
      const qr = Array.isArray(it.qr_tags) ? it.qr_tags[0] : it.qr_tags;
      if (qr?.short_token) shortTokens.push(qr.short_token);
    }
  }

  await Promise.all([
    invalidateInventoryCache({
      shopId: access.shopId,
      shopCode: access.shopCode,
      shortTokens,
      variantIds: ownedIds,
      groupIds,
    }),
    recordAuditLog({
      shopId: access.shopId,
      branchId: access.branchId,
      actorUserId: access.user.id,
      actorRole: access.role,
      action: parsed.data.decision === "approved" ? "price_approved" : "price_rejected",
      entityType: "design_variant",
      entityId: ownedIds.length === 1 ? ownedIds[0] : `bulk:${ownedIds.length}`,
      after: {
        decision: parsed.data.decision,
        count: ownedIds.length,
        adjusted_price: parsed.data.adjusted_price ?? null,
        note: parsed.data.note ?? null,
      },
      summary: `${parsed.data.decision === "approved" ? "Approved" : "Rejected"} ${ownedIds.length} product(s)/price(s)`,
    }),
  ]);

  return NextResponse.json({
    ok: true,
    decision: parsed.data.decision,
    stamped_count: ownedIds.length,
  });
}
