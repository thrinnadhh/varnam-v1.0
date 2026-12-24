import { MarketingShell } from "@/components/marketing/MarketingShell";
import type { Metadata } from "next";
import { SUPPORT_EMAIL } from "@/lib/marketing/config";

export const metadata: Metadata = {
  title: "Terms of Service",
  description: "Terms governing use of the Varnam boutique inventory and billing platform.",
};

function TermsPageInner() {
  return (
    <article className="mx-auto max-w-3xl px-4 py-14 sm:px-6 sm:py-20">
      <p className="text-xs font-semibold uppercase tracking-wider text-saffron-gold">
        Legal
      </p>
      <h1 className="font-display mt-2 text-4xl font-semibold text-indigo">
        Terms of Service
      </h1>
      <p className="mt-2 font-mono text-xs text-ink-muted">
        Last updated: December 2026
      </p>

      <div className="mt-8 space-y-6 text-sm leading-relaxed text-ink">
        <section>
          <h2 className="font-display text-xl font-semibold text-indigo">
            1. Service Overview
          </h2>
          <p className="mt-2 text-ink-muted">
            Varnam provides a cloud-based software-as-a-service (SaaS) platform
            for boutique inventory tracking, QR tagging, staff governance, and
            counter billing. Access is provided on a subscription basis aligned
            with your chosen plan tier (Starter Boutique, Growth Atelier, or
            Heritage Enterprise).
          </p>
        </section>

        <section>
          <h2 className="font-display text-xl font-semibold text-indigo">
            2. Account Security &amp; Staff Roles
          </h2>
          <p className="mt-2 text-ink-muted">
            Shop Owners are responsible for assigning accurate roles and branch
            scopes, maintaining confidential Owner PINs, and promptly
            deactivating departed staff accounts. Varnam provides forced
            first-login password changes and instant session revocation to
            support your governance.
          </p>
        </section>

        <section>
          <h2 className="font-display text-xl font-semibold text-indigo">
            3. Billing, Trials &amp; Cancellation
          </h2>
          <p className="mt-2 text-ink-muted">
            Subscriptions are billed monthly or annually in Indian Rupees (INR).
            Plans carry zero long-term lock-in and may be cancelled before the
            next renewal cycle. Expired or suspended accounts enter read-only
            mode so historical records remain accessible for review and export.
          </p>
        </section>

        <section>
          <h2 className="font-display text-xl font-semibold text-indigo">
            4. Contact
          </h2>
          <p className="mt-2 text-ink-muted">
            For questions regarding these terms or enterprise SLAs, contact{" "}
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


export default function TermsPage() {
  return (
    <MarketingShell>
      <TermsPageInner />
    </MarketingShell>
  );
}
