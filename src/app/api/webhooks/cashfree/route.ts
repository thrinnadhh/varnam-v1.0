import { NextResponse } from "next/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import {
  activateShopPlanFromOrder,
  computeWebhookEventHash,
  getCashfreeRuntimeConfig,
  verifyCashfreeWebhookSignature,
} from "@/lib/payments/cashfree";
import { safeDel } from "@/lib/redis";
import { cacheKeys } from "@/lib/cache";

/**
 * GET / HEAD /api/webhooks/cashfree
 * Reachability check for Cashfree Dashboard webhook test pings (adapted from vet-reference).
 */
export async function GET() {
  return NextResponse.json(
    { ok: true, status: "ready", endpoint: "/api/webhooks/cashfree" },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}

export async function HEAD() {
  return new NextResponse(null, { status: 200, headers: { "Cache-Control": "no-store" } });
}

/**
 * POST /api/webhooks/cashfree
 * Public webhook endpoint — protected strictly by Web Crypto HMAC-SHA256 signature verification.
 * Handles both `saas_payment_orders` (Vastram OS subscriptions) and legacy `platform_payment_orders`.
 */
export async function POST(req: Request) {
  const config = getCashfreeRuntimeConfig();
  if (!config.secretKey) {
    return NextResponse.json({ error: "Cashfree secret not configured" }, { status: 401 });
  }

  const rawBody = await req.text();
  const signature = req.headers.get("x-webhook-signature");
  const timestamp = req.headers.get("x-webhook-timestamp");

  const sigCheck = await verifyCashfreeWebhookSignature({
    rawBody,
    signature,
    timestamp,
    secretKey: config.secretKey,
  });

  if (!sigCheck.valid) {
    return NextResponse.json({ error: sigCheck.reason || "Invalid webhook signature" }, { status: 401 });
  }

  let payload: {
    type?: string;
    data?: {
      order?: { order_id?: string; order_amount?: number };
      payment?: { cf_payment_id?: string | number; payment_status?: string };
    };
  } = {};

  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const eventType = (payload.type || "").toUpperCase();
  const orderId = payload.data?.order?.order_id;
  const paymentStatus = (payload.data?.payment?.payment_status || "").toUpperCase();
  const cfPaymentId = payload.data?.payment?.cf_payment_id
    ? String(payload.data.payment.cf_payment_id)
    : null;

  if (!orderId) {
    return NextResponse.json({ ok: true, ignored: true });
  }

  const eventHash = await computeWebhookEventHash(signature || "", timestamp || "", rawBody);
  const admin = createAdminSupabaseClient();

  // 1. Primary path: saas_payment_orders (034_cashfree_saas_subscriptions.sql)
  const { data: saasOrder } = await admin
    .from("saas_payment_orders")
    .select("id, shop_id, amount_inr, status")
    .eq("cf_order_id", orderId)
    .maybeSingle();

  if (saasOrder) {
    if (eventType === "PAYMENT_SUCCESS_WEBHOOK" || paymentStatus === "SUCCESS") {
      if (payload.data?.order?.order_amount !== undefined) {
        const expected = Number(saasOrder.amount_inr);
        const received = Number(payload.data.order.order_amount);
        if (Math.abs(received - expected) > 0.01) {
          return NextResponse.json({ error: "Order amount mismatch" }, { status: 400 });
        }
      }

      const activated = await activateShopPlanFromOrder({
        cfOrderId: orderId,
        cfPaymentId,
        webhookEventHash: eventHash,
      });

      if (!activated.ok) {
        return NextResponse.json({ error: activated.error || "Activation failed" }, { status: 500 });
      }
      return NextResponse.json({
        ok: true,
        activated: !activated.alreadyProcessed,
        already_processed: Boolean(activated.alreadyProcessed),
      });
    }

    if (eventType === "PAYMENT_FAILED_WEBHOOK" || paymentStatus === "FAILED") {
      await admin
        .from("saas_payment_orders")
        .update({ status: "failed", updated_at: new Date().toISOString() })
        .eq("id", saasOrder.id)
        .neq("status", "paid");
      return NextResponse.json({ ok: true, status: "failed" });
    }

    if (eventType === "PAYMENT_USER_DROPPED_WEBHOOK" || paymentStatus === "USER_DROPPED") {
      await admin
        .from("saas_payment_orders")
        .update({ status: "user_dropped", updated_at: new Date().toISOString() })
        .eq("id", saasOrder.id)
        .neq("status", "paid");
      return NextResponse.json({ ok: true, status: "user_dropped" });
    }

    return NextResponse.json({ ok: true, ignored: true });
  }

  // 2. Legacy path: platform_payment_orders (/activate onboarding flow)
  if (paymentStatus !== "SUCCESS" && eventType !== "PAYMENT_SUCCESS_WEBHOOK") {
    return NextResponse.json({ ok: true, ignored: true });
  }

  const { data: legacyOrder } = await admin
    .from("platform_payment_orders")
    .select("*")
    .eq("cf_order_id", orderId)
    .maybeSingle();

  if (!legacyOrder || legacyOrder.status === "paid") {
    return NextResponse.json({ ok: true, already_processed: true });
  }

  const days = legacyOrder.billing_cycle === "yearly" ? 365 : 30;
  const { data: claimedOrder, error: claimError } = await admin
    .from("platform_payment_orders")
    .update({
      status: "paid",
      cf_payment_id: cfPaymentId || "",
      paid_at: new Date().toISOString(),
    })
    .eq("id", legacyOrder.id)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();

  if (claimError || !claimedOrder) {
    return NextResponse.json({ ok: true, already_processed: true });
  }

  const { error: rpcError } = await admin.rpc("activate_shop_subscription", {
    p_shop_id: legacyOrder.shop_id as string,
    p_actor_user_id: legacyOrder.user_id as string,
    p_plan_code: legacyOrder.plan_code as string,
    p_status: "active",
    p_days: days,
    p_coupon_code: (legacyOrder.coupon_code as string | null) ?? null,
    p_notes: `Cashfree payment ${orderId} verified`,
  });

  if (rpcError) {
    await admin
      .from("platform_payment_orders")
      .update({ status: "pending", paid_at: null })
      .eq("id", legacyOrder.id)
      .eq("status", "paid");
    return NextResponse.json({ error: "Failed to activate subscription" }, { status: 500 });
  }

  await safeDel(cacheKeys.subShop(legacyOrder.shop_id as string));
  return NextResponse.json({ ok: true, activated: true });
}
