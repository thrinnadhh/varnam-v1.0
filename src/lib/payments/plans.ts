export type SaasPlanCode = "starter" | "growth" | "enterprise";
export type SaasBillingCycle = "monthly" | "annual";

export interface SaasPlanDefinition {
  code: SaasPlanCode;
  name: string;
  tagline: string;
  monthlyInr: number;
  annualInr: number;
  features: string[];
  popular?: boolean;
}

/**
 * Single server-side source of truth for Vastram OS SaaS subscription pricing.
 * Client-submitted amounts are NEVER trusted.
 */
export const SAAS_PLANS: Record<SaasPlanCode, SaasPlanDefinition> = {
  starter: {
    code: "starter",
    name: "Starter",
    tagline: "Single boutique · 1 branch · Unlimited staff",
    monthlyInr: 799,
    annualInr: 7990,
    features: [
      "Up to 1,000 active dresses",
      "QR tag studio & public scan pages",
      "POS billing, GST & thermal receipts",
      "Unlimited staff accounts",
    ],
  },
  growth: {
    code: "growth",
    name: "Growth",
    tagline: "Growing boutique · Vault · Approvals · Analytics",
    monthlyInr: 1999,
    annualInr: 19990,
    popular: true,
    features: [
      "Up to 5,000 active dresses",
      "Price approval workflow & audit logs",
      "Document Vault & custom departments",
      "GSTR-1 exports, dues & cash drawer",
    ],
  },
  enterprise: {
    code: "enterprise",
    name: "Enterprise",
    tagline: "Multi-branch chain · Full governance & priority support",
    monthlyInr: 5999,
    annualInr: 59990,
    features: [
      "Multi-branch isolation & owner controls",
      "High-quota storage & priority support",
      "Bulk MRP math & supplier purchase bills",
      "Dedicated onboarding SLA",
    ],
  },
};

export function normalizeSaasPlanCode(raw?: string | null): SaasPlanCode | null {
  const s = (raw ?? "").toLowerCase().trim();
  if (s === "starter") return "starter";
  if (s === "growth" || s === "boutique") return "growth";
  if (s === "enterprise" || s === "atelier") return "enterprise";
  return null;
}

export function normalizeSaasBillingCycle(raw?: string | null): SaasBillingCycle | null {
  const s = (raw ?? "").toLowerCase().trim();
  if (s === "monthly") return "monthly";
  if (s === "annual" || s === "yearly") return "annual";
  return null;
}

export function getSaasPlanPrice(planCode: SaasPlanCode, cycle: SaasBillingCycle): {
  amountInr: number;
  durationDays: number;
  plan: SaasPlanDefinition;
} {
  const plan = SAAS_PLANS[planCode];
  return {
    plan,
    amountInr: cycle === "annual" ? plan.annualInr : plan.monthlyInr,
    durationDays: cycle === "annual" ? 365 : 30,
  };
}
