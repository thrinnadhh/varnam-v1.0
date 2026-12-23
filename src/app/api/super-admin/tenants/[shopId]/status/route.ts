import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePlatformSuperAdmin } from "@/lib/super-admin-guard";
import { cacheKeys } from "@/lib/cache";
import { safeDel } from "@/lib/redis";
import { recordPlatformAudit } from "@/lib/platform-audit";

const actionSchema = z.object({
  action: z.enum([
    "activate",
    "hold",
    "freeze",
    "extend_grace",
    "mark_paid",
    "update_overrides",
  ]),
  reason: z.string().trim().max(400).optional(),
  grace_days: z.number().int().min(1).max(60).optional(),
  grace_until: z.string().optional(),
  extend_months: z.number().int().min(1).max(24).optional(),
  plan_code: z.string().trim().min(1).max(40).optional(),
  city: z.string().trim().max(80).optional(),
  custom_max_active_dresses: z.number().int().min(1).nullable().optional(),
  custom_max_images: z.number().int().min(1).nullable().optional(),
  custom_max_staff: z.number().int().min(1).nullable().optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ shopId: string }> }
) {
  const guard = await requirePlatformSuperAdmin();
  if (!guard.ok) return guard.response;

  const { shopId } = await context.params;
  const parsed = actionSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid status update payload" },
      { status: 400 }
    );
  }

  const d = parsed.data;
  const { admin, user } = guard;

  const { data: currentShop, error: fetchErr } = await admin
    .from("shops")
    .select("id, shop_code, account_status, payment_status, plan_expires_at, grace_until")
    .eq("id", shopId)
    .maybeSingle();

  if (fetchErr || !currentShop) {
    return NextResponse.json({ error: "Boutique not found" }, { status: 404 });
  }

  const shopUpdates: Record<string, unknown> = {};
  const subUpdates: Record<string, unknown> = { updated_at: new Date().toISOString(), updated_by: user.id };

  if (d.action === "activate") {
    shopUpdates.account_status = "active";
    shopUpdates.status_reason = null;
    subUpdates.status = "active";
    subUpdates.lock_reason = null;
    subUpdates.locked_at = null;
  } else if (d.action === "hold") {
    shopUpdates.account_status = "on_hold";
    shopUpdates.status_reason = d.reason || "Account placed on hold by platform admin";
    subUpdates.lock_reason = d.reason || "Account placed on hold";
  } else if (d.action === "freeze") {
    shopUpdates.account_status = "frozen";
    shopUpdates.status_reason = d.reason || "Account frozen by platform admin";
    subUpdates.status = "locked";
    subUpdates.lock_reason = d.reason || "Account frozen";
    subUpdates.locked_at = new Date().toISOString();
  } else if (d.action === "extend_grace") {
    const baseMs = Math.max(
      Date.now(),
      currentShop.grace_until ? new Date(currentShop.grace_until as string).getTime() : 0
    );
    const nextGrace = d.grace_until
      ? new Date(d.grace_until).toISOString()
      : new Date(baseMs + (d.grace_days ?? 7) * 86400000).toISOString();
    shopUpdates.account_status = "grace_period";
    shopUpdates.grace_until = nextGrace;
    shopUpdates.status_reason = d.reason || `Grace period extended to ${nextGrace.slice(0, 10)}`;
    subUpdates.grace_until = nextGrace;
    subUpdates.status = "grace_period";
  } else if (d.action === "mark_paid") {
    const baseMs = Math.max(
      Date.now(),
      currentShop.plan_expires_at ? new Date(currentShop.plan_expires_at as string).getTime() : 0
    );
    const months = d.extend_months ?? 1;
    const nextExpiry = new Date(baseMs + months * 30 * 86400000).toISOString();
    shopUpdates.account_status = "active";
    shopUpdates.payment_status = "paid";
    shopUpdates.plan_expires_at = nextExpiry;
    shopUpdates.grace_until = null;
    shopUpdates.status_reason = null;
    subUpdates.status = "active";
    subUpdates.payment_status = "paid";
    subUpdates.expires_at = nextExpiry;
    subUpdates.grace_until = null;
    subUpdates.lock_reason = null;
    subUpdates.locked_at = null;
  } else if (d.action === "update_overrides") {
    if (d.city !== undefined) shopUpdates.city = d.city || null;
    if (d.custom_max_images !== undefined) {
      shopUpdates.custom_max_images = d.custom_max_images;
      subUpdates.custom_max_images = d.custom_max_images;
    }
    if (d.custom_max_active_dresses !== undefined) {
      subUpdates.custom_max_active_dresses = d.custom_max_active_dresses;
    }
    if (d.custom_max_staff !== undefined) {
      subUpdates.custom_max_staff = d.custom_max_staff;
    }
    if (d.plan_code !== undefined) {
      subUpdates.plan_code = d.plan_code;
    }
  }

  if (Object.keys(shopUpdates).length > 0) {
    const { error } = await admin.from("shops").update(shopUpdates).eq("id", shopId);
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  }
  if (Object.keys(subUpdates).length > 2) {
    await admin.from("shop_subscriptions").update(subUpdates).eq("shop_id", shopId);
  }

  await Promise.all([
    safeDel(cacheKeys.subShop(shopId)),
    safeDel(`shop:policy:${shopId}`),
    safeDel(`shop:theme:${shopId}`),
    recordPlatformAudit({
      actorId: user.id,
      action: `tenant.${d.action}`,
      targetShopId: shopId,
      metadata: {
        shop_code: currentShop.shop_code,
        reason: d.reason ?? null,
        ...shopUpdates,
      },
    }),
  ]);

  return NextResponse.json({ ok: true, shop_id: shopId, action: d.action, updates: shopUpdates });
}
