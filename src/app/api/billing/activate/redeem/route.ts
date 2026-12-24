import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { safeDel } from "@/lib/redis";
import { cacheKeys } from "@/lib/cache";
import {
  evaluatePlatformCoupon,
  normalizePlanCode,
  type PlatformCouponRow,
} from "@/lib/platform-billing";

const schema = z.object({
  code: z.string().trim().min(2).max(40),
  plan_code: z.string(),
  billing_cycle: z.enum(["monthly", "yearly"]).default("monthly"),
});

export async function POST(req: Request) {
  const guard = await requireStaffAccess(req);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  if (access.role !== "owner") {
    return NextResponse.json(
      { error: { code: "OWNER_ONLY", message: "Only the Shop Owner can activate a subscription." } },
      { status: 403 }
    );
  }

  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "INVALID_PAYLOAD", message: "Invalid coupon redemption request." } },
      { status: 400 }
    );
  }

  const admin = createAdminSupabaseClient();
  const code = parsed.data.code.toUpperCase();
  const { data: coupon } = await admin
    .from("platform_coupons")
    .select("*")
    .ilike("code", code)
    .maybeSingle();

  if (!coupon) {
    return NextResponse.json(
      { error: { code: "COUPON_NOT_FOUND", message: `Coupon "${code}" was not found.` } },
      { status: 404 }
    );
  }

  const planCode = normalizePlanCode(parsed.data.plan_code);
  const evalRes = evaluatePlatformCoupon(
    coupon as PlatformCouponRow,
    planCode,
    parsed.data.billing_cycle
  );

  if (!evalRes.valid) {
    return NextResponse.json(
      { error: { code: "COUPON_INVALID", message: evalRes.reason || "Invalid coupon." } },
      { status: 400 }
    );
  }
  if (!evalRes.instantFreeActivation) {
    return NextResponse.json(
      {
        error: {
          code: "PAYMENT_REQUIRED",
          message: `This coupon leaves ₹${evalRes.finalAmount} due. Complete payment via Cashfree to activate.`,
        },
      },
      { status: 402 }
    );
  }

  const { data: actData, error: actErr } = await admin.rpc("activate_shop_subscription", {
    p_shop_id: access.shopId,
    p_actor_user_id: access.user.id,
    p_plan_code: planCode,
    p_status: coupon.discount_type === "free_trial" ? "trial" : "active",
    p_days: evalRes.days,
    p_coupon_code: coupon.code as string,
    p_notes: `Activated using coupon ${coupon.code} (${evalRes.days} days)`,
  });

  if (actErr) {
    const msg = actErr.message || "Coupon activation failed.";
    if (msg.includes("COUPON_EXHAUSTED")) {
      return NextResponse.json(
        { error: { code: "COUPON_EXHAUSTED", message: "This coupon has reached its maximum redemption limit." } },
        { status: 409 }
      );
    }
    if (msg.includes("COUPON_EXPIRED")) {
      return NextResponse.json(
        { error: { code: "COUPON_EXPIRED", message: "This coupon has expired." } },
        { status: 400 }
      );
    }
    if (msg.includes("COUPON_INVALID")) {
      return NextResponse.json(
        { error: { code: "COUPON_INVALID", message: "This coupon is invalid or no longer active." } },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { error: { code: "ACTIVATION_FAILED", message: msg } },
      { status: 400 }
    );
  }

  await safeDel(cacheKeys.subShop(access.shopId));

  return NextResponse.json({
    ok: true,
    activation: actData,
    defaultHome: "/admin",
  });
}
