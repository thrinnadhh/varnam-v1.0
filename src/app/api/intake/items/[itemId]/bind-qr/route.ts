import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import { invalidateInventoryCache } from "@/lib/cache";
import { recordAuditLog } from "@/lib/audit/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const bindSchema = z.object({
  mode: z.enum(["scan", "manual_id", "auto_assign"]),
  value: z.string().trim().max(64).optional(),
  replaceOldStatus: z.enum(["free", "available", "damaged", "lost", "retired"]).optional(),
});

function normalizeManualId(raw: string, shopCode: string): string {
  const cleaned = raw.trim().toUpperCase();
  if (/^\d{1,6}$/.test(cleaned)) {
    return `${shopCode}-${cleaned.padStart(Math.max(4, cleaned.length), "0")}`;
  }
  return cleaned;
}

export async function POST(
  req: Request,
  context: { params: Promise<{ itemId: string }> }
) {
  const guard = await requireStaffAccess(req, "inventory:intake");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const subCheck = await requireActiveSubscription(access.shopId);
  if (!subCheck.ok) return subCheck.response;

  const { itemId } = await context.params;
  const parsed = bindSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid bind payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const identifier =
    parsed.data.mode === "manual_id" && parsed.data.value
      ? normalizeManualId(parsed.data.value, access.shopCode)
      : parsed.data.value ?? null;

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin.rpc("bind_qr_tag_to_item", {
    p_shop_id: access.shopId,
    p_branch_id: access.branchId,
    p_item_id: itemId,
    p_mode: parsed.data.mode,
    p_identifier: identifier,
    p_replace_old_status: parsed.data.replaceOldStatus ?? "available",
    p_actor_user_id: access.user.id,
  });

  if (error) {
    const msg = error.message || "Failed to bind QR tag";
    const code =
      msg.includes("TAG_ALREADY_ACTIVE")
        ? "TAG_ALREADY_ACTIVE"
        : msg.includes("TAG_PENDING_UNCLIP")
        ? "TAG_PENDING_UNCLIP"
        : msg.includes("TAG_RETIRED")
        ? "TAG_RETIRED"
        : msg.includes("TAG_NOT_FOUND")
        ? "TAG_NOT_FOUND"
        : msg.includes("ITEM_NOT_BINDABLE")
        ? "ITEM_NOT_BINDABLE"
        : "BIND_FAILED";
    const status = code === "TAG_NOT_FOUND" ? 404 : code === "BIND_FAILED" ? 400 : 409;
    return NextResponse.json({ error: msg, code }, { status });
  }

  const result = (data ?? {}) as {
    old_short_token?: string | null;
    new_short_token?: string | null;
    new_display_code?: string;
    variant_id?: string | null;
    group_id?: string | null;
  };

  let variantId = result.variant_id ?? null;
  let groupId = result.group_id ?? null;
  if (!variantId || !groupId) {
    const { data: itemMeta } = await admin
      .from("dress_items")
      .select("variant_id, design_variants(group_id)")
      .eq("id", itemId)
      .eq("shop_id", access.shopId)
      .maybeSingle();
    if (itemMeta?.variant_id) variantId = itemMeta.variant_id as string;
    const dvRel = itemMeta?.design_variants as
      | { group_id?: string }
      | Array<{ group_id?: string }>
      | null;
    const dv = Array.isArray(dvRel) ? dvRel[0] : dvRel;
    if (dv?.group_id) groupId = dv.group_id;
  }

  // Evict both old and new QR token caches in Upstash Redis + write audit log
  const tokens = [result.old_short_token, result.new_short_token].filter(Boolean) as string[];
  await Promise.all([
    invalidateInventoryCache({
      shopId: access.shopId,
      shopCode: access.shopCode,
      shortTokens: tokens,
      variantIds: variantId ? [variantId] : [],
      groupIds: groupId ? [groupId] : [],
    }),
    recordAuditLog({
      shopId: access.shopId,
      branchId: access.branchId,
      actorUserId: access.user.id,
      actorRole: access.role,
      action: result.old_short_token ? "qr_replaced" : "qr_bound",
      entityType: "dress_item",
      entityId: itemId,
      displayCode: result.new_display_code ?? null,
      before: result.old_short_token ? { short_token: result.old_short_token } : null,
      after: {
        short_token: result.new_short_token ?? null,
        display_code: result.new_display_code ?? null,
        mode: parsed.data.mode,
      },
    }),
  ]);

  return NextResponse.json(result);
}
