import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import {
  activateShopPlanFromOrder,
  fetchCashfreePgOrder,
  getCashfreeRuntimeConfig,
  SANDBOX_SETUP_MESSAGE,
} from "@/lib/payments/cashfree";

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  if (access.role !== "owner") {
    return NextResponse.json(
      { error: { code: "OWNER_ONLY", message: "Only the Shop Owner can verify subscription payments." } },
      { status: 403 }
    );
  }

  const orderId = new URL(req.url).searchParams.get("order_id")?.trim() || "";
  if (!orderId) {
    return NextResponse.json(
      { error: { code: "MISSING_ORDER_ID", message: "order_id query parameter is required." } },
      { status: 400 }
    );
  }

  const admin = createAdminSupabaseClient();
  const { data: order } = await admin
    .from("saas_payment_orders")
    .select("*")
    .eq("cf_order_id", orderId)
    .maybeSingle();

  // Strict tenant isolation: never leak whether an order belongs to another shop
  if (!order || order.shop_id !== access.shopId) {
    return NextResponse.json(
      { error: { code: "ORDER_NOT_FOUND", message: "Subscription order not found." } },
      { status: 404 }
    );
  }

  if (order.status === "paid") {
    return NextResponse.json({
      ok: true,
      order_id: orderId,
      status: "paid",
      already_processed: true,
      plan_code: order.plan_code,
      billing_cycle: order.billing_cycle,
      period_start: order.period_start,
      period_end: order.period_end,
    });
  }

  const config = getCashfreeRuntimeConfig();
  if (!config.isConfigured) {
    return NextResponse.json(
      { error: { code: "CASHFREE_SANDBOX_SETUP", message: SANDBOX_SETUP_MESSAGE } },
      { status: 503 }
    );
  }

  const cfRes = await fetchCashfreePgOrder({ config, orderId });
  if (!cfRes.ok) {
    return NextResponse.json(
      { error: { code: "CASHFREE_VERIFY_FAILED", message: cfRes.error || "Verification failed." } },
      { status: 502 }
    );
  }

  if (cfRes.orderStatus === "PAID") {
    const expectedAmount = Number(order.amount_inr);
    const paidAmount = Number(cfRes.orderAmount ?? 0);
    if (Math.abs(paidAmount - expectedAmount) > 0.01) {
      return NextResponse.json(
        { error: { code: "AMOUNT_MISMATCH", message: "Paid amount does not match order amount." } },
        { status: 409 }
      );
    }

    const activated = await activateShopPlanFromOrder({ cfOrderId: orderId });
    if (!activated.ok) {
      return NextResponse.json(
        { error: { code: "ACTIVATION_FAILED", message: activated.error || "Plan activation failed." } },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      order_id: orderId,
      status: "paid",
      already_processed: activated.alreadyProcessed,
      plan_code: activated.planCode,
      billing_cycle: activated.billingCycle,
      period_start: activated.periodStart,
      period_end: activated.periodEnd,
    });
  }

  return NextResponse.json({
    ok: true,
    order_id: orderId,
    status: (cfRes.orderStatus || order.status || "created").toLowerCase(),
    plan_code: order.plan_code,
    billing_cycle: order.billing_cycle,
  });
}
