import { MarketingShell } from "@/components/marketing/MarketingShell";
import type { Metadata } from "next";
import { SUPPORT_EMAIL } from "@/lib/marketing/config";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: "How Varnam collects, stores, and protects boutique and customer data.",
};

function PrivacyPageInner() {
  return (
    <article className="mx-auto max-w-3xl px-4 py-14 sm:px-6 sm:py-20">
      <p className="text-xs font-semibold uppercase tracking-wider text-saffron-gold">
        Legal
      </p>
      <h1 className="font-display mt-2 text-4xl font-semibold text-indigo">
        Privacy Policy
      </h1>
      <p className="mt-2 font-mono text-xs text-ink-muted">
        Last updated: December 2026
      </p>

      <div className="mt-8 space-y-6 text-sm leading-relaxed text-ink">
        <section>
          <h2 className="font-display text-xl font-semibold text-indigo">
            1. Information We Collect
          </h2>
          <p className="mt-2 text-ink-muted">
            When you submit an onboarding or demo request on Varnam, we collect
            your boutique name, owner name, WhatsApp phone number, city/state,
            branch count, estimated inventory size, and selected plan. Inside the
            Varnam application, each boutique tenant controls its own staff,
            inventory, invoice, and customer receipt records.
          </p>
        </section>

        <section>
          <h2 className="font-display text-xl font-semibold text-indigo">
            2. Multi-Tenant Data Isolation
          </h2>
          <p className="mt-2 text-ink-muted">
            Every boutique operates in a strictly isolated tenant scope enforced
            by PostgreSQL Row-Level Security (RLS) and server-side RBAC checks.
            Internal purchase/cost prices are stripped server-side for non-owner
            roles and are never exposed on public QR lookbook pages.
          </p>
        </section>

        <section>
          <h2 className="font-display text-xl font-semibold text-indigo">
            3. How We Use Your Information
          </h2>
          <p className="mt-2 text-ink-muted">
            Onboarding contact details are used solely to schedule your product
            demo, provision your boutique workspace, and provide WhatsApp or
            email support. We do not sell or rent boutique or customer data to
            third parties.
          </p>
        </section>

        <section>
          <h2 className="font-display text-xl font-semibold text-indigo">
            4. Data Retention &amp; Deletion
          </h2>
          <p className="mt-2 text-ink-muted">
            You may request export or deletion of your onboarding inquiry or
            tenant account at any time by writing to{" "}
            <a
              href={`mailto:${SUPPORT_EMAIL}`}
              className="font-medium text-indigo underline"
            >
              {SUPPORT_EMAIL}
            </a>
            .
          </p>
        </section>
      </div>
    </article>
  );
}


export default function PrivacyPage() {
  return (
    <MarketingShell>
      <PrivacyPageInner />
    </MarketingShell>
  );
}
