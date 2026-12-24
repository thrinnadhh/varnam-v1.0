"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, Sparkles } from "lucide-react";
import { PRICING_TIERS, type BillingCycle, type PlanSlug } from "@/lib/marketing/data";

function formatInr(amount: number): string {
  return `₹${amount.toLocaleString("en-IN")}`;
}

export function PricingSection({
  showMatrix = false,
}: {
  showMatrix?: boolean;
}) {
  const [cycle, setCycle] = useState<BillingCycle>("yearly");
  const cashfreeEnabled = process.env.NEXT_PUBLIC_ENABLE_CASHFREE === "true";

  const getCtaHref = (slug: PlanSlug) => {
    return `/register?plan=${slug}&billing=${cycle}`;
  };

  return (
    <div>
      {/* Billing Cycle Toggle */}
      <div className="flex flex-col items-center justify-center gap-3 sm:flex-row">
        <div className="inline-flex rounded-xl border border-sand-border bg-sand-surface p-1">
          <button
            type="button"
            onClick={() => setCycle("monthly")}
            className={`rounded-lg px-4 py-2 text-xs font-semibold transition-colors sm:text-sm ${
              cycle === "monthly"
                ? "bg-indigo text-warm-sand shadow-sm"
                : "text-ink-muted hover:text-indigo"
            }`}
          >
            Monthly
          </button>
          <button
            type="button"
            onClick={() => setCycle("yearly")}
            className={`rounded-lg px-4 py-2 text-xs font-semibold transition-colors sm:text-sm ${
              cycle === "yearly"
                ? "bg-indigo text-warm-sand shadow-sm"
                : "text-ink-muted hover:text-indigo"
            }`}
          >
            Annual Billing
          </button>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full bg-saffron-soft px-3 py-1 text-xs font-semibold text-saffron-gold">
          <Sparkles className="h-3.5 w-3.5" />
          Save 20% yearly
        </span>
      </div>

      {/* Pricing Cards */}
      <div className="mt-10 grid gap-6 lg:grid-cols-3">
        {PRICING_TIERS.map((tier) => {
          const price =
            cycle === "yearly" ? tier.yearlyPrice : tier.monthlyPrice;
          return (
            <div
              key={tier.slug}
              className={`relative flex flex-col rounded-2xl border p-6 sm:p-7 ${
                tier.popular
                  ? "border-saffron-gold bg-white shadow-xl shadow-saffron-gold/10 ring-1 ring-saffron-gold/40"
                  : "border-sand-border bg-white/90"
              }`}
            >
              {tier.popular && (
                <span className="absolute -top-3 left-6 rounded-full bg-saffron-gold px-3 py-0.5 text-[11px] font-bold uppercase tracking-wider text-indigo-deep">
                  Most Popular
                </span>
              )}

              <div>
                <h3 className="font-display text-2xl font-semibold text-indigo">
                  {tier.name}
                </h3>
                <p className="mt-2 min-h-[40px] text-sm text-ink-muted">
                  {tier.tagline}
                </p>
              </div>

              <div className="mt-6 flex items-baseline gap-1.5 border-b border-sand-border pb-6">
                <span className="font-mono text-3xl font-bold tracking-tight text-indigo tabular-nums sm:text-4xl">
                  {price !== null ? formatInr(price) : tier.priceLabel}
                </span>
                <span className="text-sm text-ink-muted">
                  {price !== null ? "/month" : "/month custom"}
                </span>
              </div>

              {price !== null && cycle === "yearly" && (
                <p className="mt-2 text-xs text-silk-emerald">
                  Billed annually ({formatInr(price * 12)}/yr)
                </p>
              )}

              <ul className="mt-6 flex-1 space-y-3 text-sm text-ink">
                {tier.features.map((feat) => (
                  <li key={feat} className="flex items-start gap-2.5">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-silk-emerald" />
                    <span>{feat}</span>
                  </li>
                ))}
              </ul>

              <Link
                href={getCtaHref(tier.slug)}
                className={`mt-8 inline-flex w-full items-center justify-center rounded-xl px-4 py-3 text-sm font-semibold transition-colors ${
                  tier.popular
                    ? "bg-indigo text-warm-sand hover:bg-indigo-deep"
                    : "border border-indigo/20 bg-sand-surface text-indigo hover:bg-indigo hover:text-warm-sand"
                }`}
              >
                {tier.ctaLabel}
              </Link>
            </div>
          );
        })}
      </div>

      {/* Feature Matrix (shown on /pricing) */}
      {showMatrix && (
        <div className="mt-16 overflow-x-auto rounded-2xl border border-sand-border bg-white">
          <table className="w-full min-w-[640px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-sand-border bg-sand-surface/80">
                <th className="px-5 py-4 font-display text-base font-semibold text-indigo">
                  Feature Comparison
                </th>
                {PRICING_TIERS.map((tier) => (
                  <th
                    key={tier.slug}
                    className="px-5 py-4 font-semibold text-indigo"
                  >
                    {tier.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-sand-border/80">
              {[
                ["Branches", "branches"],
                ["Active Dresses", "dresses"],
                ["Staff Seats", "staff"],
                ["App Domain", "subdomain"],
                ["Price Approvals", "approvals"],
                ["CSV Bulk Import", "csvImport"],
                ["Bulk MRP Math (+ − × ÷)", "bulkMath"],
                ["Private Document Vault", "vault"],
                ["Admin Approve Prices Toggle", "adminPriceToggle"],
                ["Coupon Engine", "coupons"],
                ["Audit Log Retention", "auditLogs"],
                ["Theme Customization", "customTheme"],
                ["Onboarding & Support", "support"],
              ].map(([label, key]) => (
                <tr key={key} className="hover:bg-warm-sand/50">
                  <td className="px-5 py-3.5 font-medium text-ink">{label}</td>
                  {PRICING_TIERS.map((tier) => (
                    <td
                      key={tier.slug}
                      className="px-5 py-3.5 text-ink-muted"
                    >
                      {tier.limits[key as keyof typeof tier.limits]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
