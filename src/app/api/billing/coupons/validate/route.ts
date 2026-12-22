import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const validateSchema = z.object({
  code: z.string().trim().min(1).max(32),
  subtotal: z.number().finite().min(0),
});

export async function POST(req: Request) {
  const guard = await requireStaffAccess(req, "billing:checkout");
  if (!guard.ok) return guard.response;

  const parsed = validateSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ valid: false, reason: "Invalid coupon request" }, { status: 400 });
  }

  const code = parsed.data.code.toUpperCase();
  const admin = createAdminSupabaseClient();
  const { data: coupon } = await admin
    .from("shop_coupons")
    .select("*")
    .eq("shop_id", guard.access.shopId)
    .eq("code", code)
    .maybeSingle();

  if (!coupon || !coupon.is_active) {
    return NextResponse.json({ valid: false, reason: `Coupon "${code}" is invalid or inactive.` });
  }

  const now = Date.now();
  if (coupon.valid_from && now < new Date(coupon.valid_from as string).getTime()) {
    return NextResponse.json({ valid: false, reason: `Coupon "${code}" is not active yet.` });
  }
  if (coupon.valid_until && now > new Date(coupon.valid_until as string).getTime()) {
    return NextResponse.json({ valid: false, reason: `Coupon "${code}" has expired.` });
  }
  if (parsed.data.subtotal < Number(coupon.min_order_amount ?? 0)) {
    return NextResponse.json({
      valid: false,
      reason: `Minimum order ₹${coupon.min_order_amount} required for "${code}".`,
    });
  }
  if (coupon.max_uses != null && Number(coupon.usage_count ?? 0) >= Number(coupon.max_uses)) {
    return NextResponse.json({ valid: false, reason: `Coupon "${code}" has reached its usage limit.` });
  }

  let calculated = 0;
  if (coupon.discount_type === "percent") {
    calculated = Math.round(parsed.data.subtotal * (Number(coupon.discount_value) / 100) * 100) / 100;
    if (coupon.max_discount_cap != null) {
      calculated = Math.min(calculated, Number(coupon.max_discount_cap));
    }
  } else {
    calculated = Number(coupon.discount_value);
  }
  calculated = Math.min(calculated, parsed.data.subtotal);

  return NextResponse.json({
    valid: true,
    coupon_id: coupon.id,
    code: coupon.code,
    discount_type: coupon.discount_type,
    discount_value: Number(coupon.discount_value),
    calculated_discount: calculated,
    allow_stacking: Boolean(coupon.allow_stacking),
  });
}
