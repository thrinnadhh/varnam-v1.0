import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import {
  createCashfreePgOrder,
  generateCashfreeOrderId,
  getCashfreeClientMode,
  getCashfreeRuntimeConfig,
  SANDBOX_SETUP_MESSAGE,
} from "@/lib/payments/cashfree";
import {
  getSaasPlanPrice,
  normalizeSaasBillingCycle,
  normalizeSaasPlanCode,
} from "@/lib/payments/plans";

const createOrderSchema = z.object({
  plan_code: z.string().min(1),
  billing_cycle: z.string().default("monthly"),
});

export async function POST(req: Request) {
  const guard = await requireStaffAccess(req);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  if (access.role !== "owner") {
    return NextResponse.json(
      { error: { code: "OWNER_ONLY", message: "Only the Shop Owner can manage subscription payments." } },
      { status: 403 }
    );
  }

  const parsed = createOrderSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "INVALID_PAYLOAD", message: "Invalid plan or billing cycle." } },
      { status: 400 }
    );
  }

  const planCode = normalizeSaasPlanCode(parsed.data.plan_code);
  const billingCycle = normalizeSaasBillingCycle(parsed.data.billing_cycle);
  if (!planCode || !billingCycle) {
    return NextResponse.json(
      { error: { code: "INVALID_PLAN", message: "Unsupported plan code or billing cycle." } },
      { status: 400 }
    );
  }

  const config = getCashfreeRuntimeConfig();
  if (!config.isConfigured) {
    return NextResponse.json(
      {
        error: {
          code: "CASHFREE_SANDBOX_SETUP",
          message: SANDBOX_SETUP_MESSAGE,
        },
        cashfree_mode: getCashfreeClientMode(),
      },
      { status: 503 }
    );
  }

  // Always compute price server-side from the canonical plan registry (never trust client amount)
  const { amountInr, plan } = getSaasPlanPrice(planCode, billingCycle);
  const cfOrderId = generateCashfreeOrderId(access.shopCode);
  const appOrigin = (process.env.NEXT_PUBLIC_APP_URL || "https://vastramqr.com").replace(/\/+$/, "");

  const admin = createAdminSupabaseClient();
  const { data: shopRow } = await admin
    .from("shops")
    .select("phone")
    .eq("id", access.shopId)
    .maybeSingle();

  const rawPhone = String((shopRow as { phone?: string | null } | null)?.phone ?? "");
  const customerPhone = rawPhone.replace(/\D/g, "").slice(-10) || "9999999999";

  // Insert pending order first so webhooks never arrive before the DB record exists
  const { error: insertErr } = await admin.from("saas_payment_orders").insert({
    shop_id: access.shopId,
    initiated_by: access.user.id,
    cf_order_id: cfOrderId,
    plan_code: planCode,
    billing_cycle: billingCycle,
    amount_inr: amountInr,
    currency: "INR",
    status: "created",
  });

  if (insertErr) {
    console.error("Failed to insert saas_payment_orders row:", insertErr);
    return NextResponse.json(
      { error: { code: "ORDER_CREATE_FAILED", message: "Failed to initialize subscription order." } },
      { status: 500 }
    );
  }

  const cfRes = await createCashfreePgOrder({
    config,
    orderId: cfOrderId,
    amountInr,
    customerId: access.user.id,
    customerEmail: access.user.email || `${access.shopCode.toLowerCase()}@vastramqr.com`,
    customerPhone,
    customerName: access.shop.name,
    returnUrl: `${appOrigin}/admin/subscription?order_id={order_id}`,
    notifyUrl: `${appOrigin}/api/webhooks/cashfree`,
    orderNote: `Vastram OS ${plan.name} (${billingCycle}) for ${access.shopCode}`,
  });

  if (!cfRes.ok || !cfRes.paymentSessionId) {
    await admin
      .from("saas_payment_orders")
      .update({ status: "failed", updated_at: new Date().toISOString() })
      .eq("cf_order_id", cfOrderId);
    return NextResponse.json(
      {
        error: {
          code: "CASHFREE_ORDER_FAILED",
          message: cfRes.error || "Could not create Cashfree payment order.",
        },
      },
      { status: 502 }
    );
  }

  await admin
    .from("saas_payment_orders")
    .update({
      payment_session_id: cfRes.paymentSessionId,
      updated_at: new Date().toISOString(),
    })
    .eq("cf_order_id", cfOrderId);

  return NextResponse.json({
    order_id: cfOrderId,
    payment_session_id: cfRes.paymentSessionId,
    cashfree_mode: config.env,
    amount_inr: amountInr,
    plan_code: planCode,
    billing_cycle: billingCycle,
  });
}
