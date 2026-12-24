import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import {
  evaluatePlatformCoupon,
  getCashfreeConfig,
  getPlanBaseAmount,
  normalizePlanCode,
  type PlatformCouponRow,
} from "@/lib/platform-billing";

const schema = z.object({
  plan_code: z.string(),
  billing_cycle: z.enum(["monthly", "yearly"]).default("monthly"),
  coupon_code: z.string().trim().max(40).optional().nullable(),
  customer_phone: z.string().trim().max(20).optional().nullable(),
});

export async function POST(req: Request) {
  const guard = await requireStaffAccess(req);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  if (access.role !== "owner") {
    return NextResponse.json(
      { error: { code: "OWNER_ONLY", message: "Only the Shop Owner can start a subscription payment." } },
      { status: 403 }
    );
  }

  const cf = getCashfreeConfig();
  if (!cf.configured) {
    return NextResponse.json(
      {
        error: {
          code: "CASHFREE_NOT_CONFIGURED",
          message:
            "Cashfree keys are not set on this deployment yet. Add CASHFREE_APP_ID, CASHFREE_SECRET_KEY & CASHFREE_ENV, or use a free-trial coupon like FREE14.",
        },
      },
      { status: 503 }
    );
  }

  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "INVALID_PAYLOAD", message: "Invalid payment order request." } },
      { status: 400 }
    );
  }

  const planCode = normalizePlanCode(parsed.data.plan_code);
  const cycle = parsed.data.billing_cycle;
  const admin = createAdminSupabaseClient();

  let baseAmount = getPlanBaseAmount(planCode, cycle);
  let discountAmount = 0;
  let finalAmount = baseAmount;
  let appliedCouponCode: string | null = null;

  if (parsed.data.coupon_code) {
    const { data: coupon } = await admin
      .from("platform_coupons")
      .select("*")
      .ilike("code", parsed.data.coupon_code.trim().toUpperCase())
      .maybeSingle();
    if (!coupon) {
      return NextResponse.json(
        { error: { code: "COUPON_NOT_FOUND", message: "Coupon code not found." } },
        { status: 404 }
      );
    }
    const evalRes = evaluatePlatformCoupon(coupon as PlatformCouponRow, planCode, cycle);
    if (!evalRes.valid) {
      return NextResponse.json(
        { error: { code: "COUPON_INVALID", message: evalRes.reason || "Invalid coupon." } },
        { status: 400 }
      );
    }
    baseAmount = evalRes.baseAmount;
    discountAmount = evalRes.discountAmount;
    finalAmount = evalRes.finalAmount;
    appliedCouponCode = coupon.code as string;
  }

  if (finalAmount <= 0) {
    return NextResponse.json(
      {
        error: {
          code: "USE_FREE_REDEEM",
          message: "Amount due is ₹0. Click Activate Free Trial to redeem immediately.",
        },
      },
      { status: 400 }
    );
  }

  const cfOrderId = `VRN_${access.shopCode}_${Date.now()}_${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const origin = new URL(req.url).origin;
  const phone = (parsed.data.customer_phone || "9999999999").replace(/\D/g, "").slice(-10) || "9999999999";

  const cfRes = await fetch(`${cf.baseUrl}/orders`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-client-id": cf.appId,
      "x-client-secret": cf.secretKey,
      "x-api-version": "2023-08-01",
    },
    body: JSON.stringify({
      order_id: cfOrderId,
      order_amount: Number(finalAmount.toFixed(2)),
      order_currency: "INR",
      customer_details: {
        customer_id: access.user.id,
        customer_email: access.user.email || `${access.shopCode.toLowerCase()}@varnam.in`,
        customer_phone: phone,
        customer_name: access.shop.name,
      },
      order_meta: {
        return_url: `${origin}/activate?order_id={order_id}&status=return`,
        notify_url: `${origin}/api/webhooks/cashfree`,
      },
      order_note: `Varnam ${planCode} (${cycle}) for ${access.shopCode}`,
    }),
  });

  const cfJson = (await cfRes.json().catch(() => ({}))) as {
    payment_session_id?: string;
    order_id?: string;
    message?: string;
  };

  if (!cfRes.ok || !cfJson.payment_session_id) {
    return NextResponse.json(
      {
        error: {
          code: "CASHFREE_ORDER_FAILED",
          message: cfJson.message || "Could not create Cashfree payment order.",
        },
      },
      { status: 502 }
    );
  }

  await admin.from("platform_payment_orders").insert({
    cf_order_id: cfOrderId,
    shop_id: access.shopId,
    user_id: access.user.id,
    plan_code: planCode,
    billing_cycle: cycle,
    base_amount: baseAmount,
    discount_amount: discountAmount,
    final_amount: finalAmount,
    coupon_code: appliedCouponCode,
    status: "pending",
  });

  return NextResponse.json({
    order_id: cfOrderId,
    payment_session_id: cfJson.payment_session_id,
    env: cf.env,
    final_amount: finalAmount,
  });
}
