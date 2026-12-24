import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { getCashfreeConfig } from "@/lib/platform-billing";
import { safeDel } from "@/lib/redis";
import { cacheKeys } from "@/lib/cache";

/**
 * POST /api/webhooks/cashfree
 * Verifies Cashfree HMAC-SHA256 webhook signature and activates the shop idempotently.
 */
export async function POST(req: Request) {
  const cf = getCashfreeConfig();
  if (!cf.configured) {
    return NextResponse.json({ error: "Cashfree not configured" }, { status: 503 });
  }

  const rawBody = await req.text();
  const signature = req.headers.get("x-webhook-signature") || "";
  const timestamp = req.headers.get("x-webhook-timestamp") || "";

  if (!signature || !timestamp) {
    return NextResponse.json({ error: "Missing webhook signature headers" }, { status: 400 });
  }

  const rawTs = Number(timestamp);
  if (!Number.isFinite(rawTs) || rawTs <= 0) {
    return NextResponse.json({ error: "Invalid webhook timestamp" }, { status: 400 });
  }

  const expected = crypto
    .createHmac("sha256", cf.secretKey)
    .update(timestamp + rawBody)
    .digest("base64");

  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return NextResponse.json({ error: "Invalid webhook signature" }, { status: 401 });
  }

  // Enforce ±5 minute replay window (handles both Unix seconds and milliseconds)
  const tsMs = rawTs < 1e12 ? rawTs * 1000 : rawTs;
  const maxSkewMs = 5 * 60 * 1000;
  if (Math.abs(Date.now() - tsMs) > maxSkewMs) {
    return NextResponse.json({ error: "Webhook timestamp outside allowed window" }, { status: 401 });
  }

  let payload: {
    type?: string;
    data?: {
      order?: { order_id?: string };
      payment?: { cf_payment_id?: string | number; payment_status?: string };
    };
  } = {};
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const orderId = payload?.data?.order?.order_id;
  const paymentStatus = payload?.data?.payment?.payment_status;
  if (!orderId || paymentStatus !== "SUCCESS") {
    return NextResponse.json({ ok: true, ignored: true });
  }

  const admin = createAdminSupabaseClient();
  const { data: order } = await admin
    .from("platform_payment_orders")
    .select("*")
    .eq("cf_order_id", orderId)
    .maybeSingle();

  if (!order || order.status === "paid") {
    return NextResponse.json({ ok: true, already_processed: true });
  }

  const days = order.billing_cycle === "yearly" ? 365 : 30;
  const { data: claimedOrder, error: claimError } = await admin
    .from("platform_payment_orders")
    .update({
      status: "paid",
      cf_payment_id: String(payload.data?.payment?.cf_payment_id ?? ""),
      paid_at: new Date().toISOString(),
    })
    .eq("id", order.id)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();

  if (claimError) {
    console.error("Failed to claim platform payment order:", claimError);
    return NextResponse.json({ error: "Failed to process payment order" }, { status: 500 });
  }

  if (!claimedOrder) {
    return NextResponse.json({ ok: true, already_processed: true });
  }

  const { error: rpcError } = await admin.rpc("activate_shop_subscription", {
    p_shop_id: order.shop_id as string,
    p_actor_user_id: order.user_id as string,
    p_plan_code: order.plan_code as string,
    p_status: "active",
    p_days: days,
    p_coupon_code: (order.coupon_code as string | null) ?? null,
    p_notes: `Cashfree payment ${orderId} verified`,
  });

  if (rpcError) {
    await admin
      .from("platform_payment_orders")
      .update({ status: "pending", paid_at: null })
      .eq("id", order.id)
      .eq("status", "paid");
    console.error("activate_shop_subscription failed:", rpcError);
    return NextResponse.json({ error: "Failed to activate subscription" }, { status: 500 });
  }

  await safeDel(cacheKeys.subShop(order.shop_id as string));

  return NextResponse.json({ ok: true, activated: true });
}
