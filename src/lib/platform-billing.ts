export type ActivationPlanCode = "starter" | "growth" | "enterprise";
export type ActivationCycle = "monthly" | "yearly";

export const ACTIVATION_PLANS: Record<
  ActivationPlanCode,
  { code: ActivationPlanCode; name: string; monthly: number; yearly: number; tagline: string }
> = {
  starter: {
    code: "starter",
    name: "Starter",
    monthly: 799,
    yearly: 7990,
    tagline: "Single boutique · 1 branch · Unlimited staff",
  },
  growth: {
    code: "growth",
    name: "Growth",
    monthly: 1999,
    yearly: 19990,
    tagline: "Growing boutique · Vault · Approvals · Analytics",
  },
  enterprise: {
    code: "enterprise",
    name: "Enterprise",
    monthly: 5999,
    yearly: 59990,
    tagline: "Multi-branch chain · Full governance & priority support",
  },
};

export interface PlatformCouponRow {
  id: string;
  code: string;
  description: string | null;
  discount_type: "percent" | "flat" | "free_trial";
  discount_value: number;
  trial_days: number;
  max_uses: number | null;
  usage_count: number;
  applicable_plans: string[] | null;
  expires_at: string | null;
  is_active: boolean;
}

export function normalizePlanCode(raw?: string | null): ActivationPlanCode {
  const s = (raw || "").toLowerCase().trim();
  if (s === "growth" || s === "boutique") return "growth";
  if (s === "enterprise" || s === "atelier") return "enterprise";
  return "starter";
}

export function getPlanBaseAmount(planCode: ActivationPlanCode, cycle: ActivationCycle): number {
  const plan = ACTIVATION_PLANS[planCode];
  return cycle === "yearly" ? plan.yearly : plan.monthly;
}

export function evaluatePlatformCoupon(
  coupon: PlatformCouponRow,
  planCode: ActivationPlanCode,
  cycle: ActivationCycle
): { valid: boolean; reason?: string; baseAmount: number; discountAmount: number; finalAmount: number; instantFreeActivation: boolean; days: number } {
  const baseAmount = getPlanBaseAmount(planCode, cycle);
  const defaultDays = cycle === "yearly" ? 365 : 30;

  if (!coupon.is_active) {
    return { valid: false, reason: "This coupon code is inactive.", baseAmount, discountAmount: 0, finalAmount: baseAmount, instantFreeActivation: false, days: defaultDays };
  }
  if (coupon.expires_at && new Date(coupon.expires_at).getTime() < Date.now()) {
    return { valid: false, reason: "This coupon code has expired.", baseAmount, discountAmount: 0, finalAmount: baseAmount, instantFreeActivation: false, days: defaultDays };
  }
  if (coupon.max_uses !== null && coupon.usage_count >= coupon.max_uses) {
    return { valid: false, reason: "This coupon code has reached its usage limit.", baseAmount, discountAmount: 0, finalAmount: baseAmount, instantFreeActivation: false, days: defaultDays };
  }
  if (coupon.applicable_plans && coupon.applicable_plans.length > 0 && !coupon.applicable_plans.includes(planCode)) {
    return { valid: false, reason: `This coupon does not apply to the ${ACTIVATION_PLANS[planCode].name} plan.`, baseAmount, discountAmount: 0, finalAmount: baseAmount, instantFreeActivation: false, days: defaultDays };
  }

  if (coupon.discount_type === "free_trial") {
    return {
      valid: true,
      baseAmount,
      discountAmount: baseAmount,
      finalAmount: 0,
      instantFreeActivation: true,
      days: Math.max(1, coupon.trial_days || 14),
    };
  }

  const rawDisc =
    coupon.discount_type === "percent"
      ? Math.round((baseAmount * Math.min(100, Number(coupon.discount_value))) / 100)
      : Math.round(Number(coupon.discount_value));
  const discountAmount = Math.min(baseAmount, Math.max(0, rawDisc));
  const finalAmount = Math.max(0, baseAmount - discountAmount);

  return {
    valid: true,
    baseAmount,
    discountAmount,
    finalAmount,
    instantFreeActivation: finalAmount <= 0,
    days: finalAmount <= 0 ? Math.max(1, coupon.trial_days || defaultDays) : defaultDays,
  };
}

export function getCashfreeConfig() {
  const appId = process.env.CASHFREE_APP_ID?.trim() || "";
  const secretKey = process.env.CASHFREE_SECRET_KEY?.trim() || "";
  const env = (process.env.CASHFREE_ENV || "sandbox").toLowerCase().trim();
  const baseUrl =
    env === "production" || env === "prod"
      ? "https://api.cashfree.com/pg"
      : "https://sandbox.cashfree.com/pg";
  return {
    configured: Boolean(appId && secretKey),
    appId,
    secretKey,
    env: env === "production" || env === "prod" ? "production" : "sandbox",
    baseUrl,
  };
}
