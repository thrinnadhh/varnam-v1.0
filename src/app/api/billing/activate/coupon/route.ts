import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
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

  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { valid: false, reason: "Enter a valid coupon code." },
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
      { valid: false, reason: `Coupon "${code}" was not found.` },
      { status: 404 }
    );
  }

  const planCode = normalizePlanCode(parsed.data.plan_code);
  const result = evaluatePlatformCoupon(
    coupon as PlatformCouponRow,
    planCode,
    parsed.data.billing_cycle
  );

  if (!result.valid) {
    return NextResponse.json({ valid: false, reason: result.reason }, { status: 400 });
  }

  return NextResponse.json({
    valid: true,
    code: coupon.code,
    description: coupon.description,
    discount_type: coupon.discount_type,
    discount_value: coupon.discount_value,
    base_amount: result.baseAmount,
    discount_amount: result.discountAmount,
    final_amount: result.finalAmount,
    instant_free_activation: result.instantFreeActivation,
    days: result.days,
  });
}
