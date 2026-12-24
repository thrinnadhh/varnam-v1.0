import { MarketingShell } from "@/components/marketing/MarketingShell";
import type { Metadata } from "next";
import { PricingSection } from "@/components/marketing/PricingSection";
import { FaqAccordion } from "@/components/marketing/FaqAccordion";

export const metadata: Metadata = {
  title: "Pricing",
  description:
    "Simple Indian-rupee pricing for Starter Boutique, Growth Atelier, and Heritage Enterprise plans. Monthly or annual billing with 20% savings.",
};

function PricingPageInner() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
      <div className="mx-auto max-w-2xl text-center">
        <p className="text-xs font-semibold uppercase tracking-wider text-saffron-gold">
          Transparent Pricing
        </p>
        <h1 className="font-display mt-2 text-4xl font-semibold tracking-tight text-indigo sm:text-5xl">
          Simple plans for Indian boutiques.
        </h1>
        <p className="mt-4 text-sm leading-relaxed text-ink-muted sm:text-base">
          Choose Monthly or Annual (save 20%). Start with a guided demo and
          trial—no card charged until you go live.
        </p>
      </div>

      <div className="mt-12">
        <PricingSection showMatrix />
      </div>

      <div className="mx-auto mt-20 max-w-3xl">
        <h2 className="font-display text-center text-3xl font-semibold text-indigo">
          Billing &amp; Trial FAQ
        </h2>
        <div className="mt-8">
          <FaqAccordion />
        </div>
      </div>
    </div>
  );
}


export default function PricingPage() {
  return (
    <MarketingShell>
      <PricingPageInner />
    </MarketingShell>
  );
}
