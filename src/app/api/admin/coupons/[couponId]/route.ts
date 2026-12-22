import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { recordAuditLog } from "@/lib/audit/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const patchCouponSchema = z.object({
  is_active: z.boolean().optional(),
  valid_until: z.string().nullable().optional(),
  max_uses: z.number().int().positive().nullable().optional(),
  max_discount_cap: z.number().finite().positive().nullable().optional(),
  allow_stacking: z.boolean().optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ couponId: string }> }
) {
  const guard = await requireStaffAccess(req, ["staff:manage_branch", "staff:manage_admins"]);
  if (!guard.ok) return guard.response;

  const { couponId } = await context.params;
  const parsed = patchCouponSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid update payload" }, { status: 400 });
  }

  const updates: Record<string, unknown> = {};
  if (parsed.data.is_active !== undefined) updates.is_active = parsed.data.is_active;
  if (parsed.data.allow_stacking !== undefined) updates.allow_stacking = parsed.data.allow_stacking;
  if (parsed.data.max_uses !== undefined) updates.max_uses = parsed.data.max_uses;
  if (parsed.data.max_discount_cap !== undefined) updates.max_discount_cap = parsed.data.max_discount_cap;
  if (parsed.data.valid_until !== undefined) {
    updates.valid_until = parsed.data.valid_until ? new Date(parsed.data.valid_until).toISOString() : null;
  }

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin
    .from("shop_coupons")
    .update(updates)
    .eq("id", couponId)
    .eq("shop_id", guard.access.shopId)
    .select()
    .single();

  if (error || !data) {
    return NextResponse.json({ error: error?.message || "Coupon not found" }, { status: 404 });
  }

  await recordAuditLog({
    shopId: guard.access.shopId,
    branchId: guard.access.branchId,
    actorUserId: guard.access.user.id,
    actorRole: guard.access.role,
    action: "coupon_updated",
    entityType: "shop_coupon",
    entityId: couponId,
    displayCode: data.code as string,
    after: updates,
  });

  return NextResponse.json({ coupon: data });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ couponId: string }> }
) {
  const guard = await requireStaffAccess(req, ["staff:manage_branch", "staff:manage_admins"]);
  if (!guard.ok) return guard.response;

  const { couponId } = await context.params;
  const admin = createAdminSupabaseClient();
  const { data: existing } = await admin
    .from("shop_coupons")
    .select("id, code, usage_count")
    .eq("id", couponId)
    .eq("shop_id", guard.access.shopId)
    .maybeSingle();

  if (!existing) return NextResponse.json({ error: "Coupon not found" }, { status: 404 });

  if (Number(existing.usage_count ?? 0) > 0) {
    await admin
      .from("shop_coupons")
      .update({ is_active: false })
      .eq("id", couponId)
      .eq("shop_id", guard.access.shopId);
    return NextResponse.json({ deactivated: true, deleted: false });
  }

  await admin.from("shop_coupons").delete().eq("id", couponId).eq("shop_id", guard.access.shopId);
  return NextResponse.json({ deleted: true });
}
