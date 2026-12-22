import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePlatformSuperAdmin } from "@/lib/super-admin-guard";
import { evictSubscriptionCache } from "@/lib/cache";

const patchSubSchema = z.object({
  plan_code: z.enum(["starter", "growth", "pro"]).optional(),
  status: z.enum(["trial", "active", "grace_period", "expired", "locked"]).optional(),
  expires_at: z.string().datetime().optional(),
  extend_days: z.number().int().min(1).max(3650).optional(),
  grace_days: z.number().int().min(0).max(60).optional(),
  custom_max_active_dresses: z.number().int().min(1).nullable().optional(),
  custom_max_photos_per_dress: z.number().int().min(1).max(20).nullable().optional(),
  custom_max_branches: z.number().int().min(1).max(100).nullable().optional(),
  custom_max_staff: z.number().int().min(1).max(500).nullable().optional(),
  lock_reason: z.string().trim().max(300).nullable().optional(),
  payment_reference: z.string().trim().max(120).optional(),
  notes: z.string().trim().max(300).optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ shopId: string }> }
) {
  const guard = await requirePlatformSuperAdmin();
  if (!guard.ok) return guard.response;

  const { shopId } = await context.params;
  const parsed = patchSubSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid subscription payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { admin, user } = guard;
  const { data: existing } = await admin
    .from("shop_subscriptions")
    .select("*")
    .eq("shop_id", shopId)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: "Shop subscription not found" }, { status: 404 });
  }

  const updates: Record<string, unknown> = {
    updated_by: user.id,
    updated_at: new Date().toISOString(),
  };

  if (parsed.data.plan_code !== undefined) updates.plan_code = parsed.data.plan_code;
  if (parsed.data.status !== undefined) {
    updates.status = parsed.data.status;
    if (parsed.data.status === "locked") {
      updates.locked_at = new Date().toISOString();
      updates.lock_reason = parsed.data.lock_reason ?? "Locked by Platform Super Admin";
    } else if (existing.status === "locked") {
      updates.locked_at = null;
      updates.lock_reason = null;
    }
  }
  if (parsed.data.lock_reason !== undefined && parsed.data.status === undefined) {
    updates.lock_reason = parsed.data.lock_reason;
  }
  if (parsed.data.grace_days !== undefined) updates.grace_days = parsed.data.grace_days;
  if (parsed.data.custom_max_active_dresses !== undefined) {
    updates.custom_max_active_dresses = parsed.data.custom_max_active_dresses;
  }
  if (parsed.data.custom_max_photos_per_dress !== undefined) {
    updates.custom_max_photos_per_dress = parsed.data.custom_max_photos_per_dress;
  }
  if (parsed.data.custom_max_branches !== undefined) {
    updates.custom_max_branches = parsed.data.custom_max_branches;
  }
  if (parsed.data.custom_max_staff !== undefined) {
    updates.custom_max_staff = parsed.data.custom_max_staff;
  }

  let newExpiresAt: string | undefined = parsed.data.expires_at;
  if (!newExpiresAt && parsed.data.extend_days) {
    const baseMs = Math.max(Date.now(), new Date(existing.expires_at as string).getTime());
    newExpiresAt = new Date(baseMs + parsed.data.extend_days * 86400 * 1000).toISOString();
  }
  if (newExpiresAt) updates.expires_at = newExpiresAt;

  const { data: updated, error } = await admin
    .from("shop_subscriptions")
    .update(updates)
    .eq("shop_id", shopId)
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  // Determine immutable audit event type
  let eventType = "override_updated";
  if (parsed.data.status === "locked") eventType = "locked";
  else if (existing.status === "locked" && parsed.data.status === "active") eventType = "unlocked";
  else if (parsed.data.plan_code && parsed.data.plan_code !== existing.plan_code) eventType = "plan_upgraded";
  else if (newExpiresAt) eventType = "renewed";

  await admin.from("subscription_events").insert({
    shop_id: shopId,
    actor_user_id: user.id,
    event_type: eventType,
    from_plan: existing.plan_code,
    to_plan: updated.plan_code,
    previous_expires_at: existing.expires_at,
    new_expires_at: updated.expires_at,
    payment_reference: parsed.data.payment_reference ?? null,
    notes: parsed.data.notes ?? parsed.data.lock_reason ?? null,
  });

  // Instant Redis eviction so locks/unlocks take effect on the very next request
  await evictSubscriptionCache(shopId);

  return NextResponse.json({ subscription: updated });
}
