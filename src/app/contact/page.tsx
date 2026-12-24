import { MarketingShell } from "@/components/marketing/MarketingShell";
import type { Metadata } from "next";
import Link from "next/link";
import { Mail, MessageCircle, Clock, ArrowRight } from "lucide-react";
import {
  buildWhatsAppUrl,
  DEFAULT_DEMO_WA_MESSAGE,
  SUPPORT_EMAIL,
} from "@/lib/marketing/config";

export const metadata: Metadata = {
  title: "Contact & Support",
  description:
    "Reach the Varnam team on WhatsApp or email for boutique demos, onboarding, and support.",
};

function ContactPageInner() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-14 sm:px-6 sm:py-20">
      <div className="max-w-2xl">
        <p className="text-xs font-semibold uppercase tracking-wider text-saffron-gold">
          Contact &amp; Support
        </p>
        <h1 className="font-display mt-2 text-4xl font-semibold text-indigo">
          We&apos;re here to help your boutique go live smoothly.
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-ink-muted sm:text-base">
          Message us on WhatsApp for the fastest response on demos, QR sticker
          templates, Excel CSV migration, or plan upgrades.
        </p>
      </div>

      <div className="mt-10 grid gap-5 sm:grid-cols-2">
        <div className="rounded-2xl border border-sand-border bg-white p-6">
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-soft text-silk-emerald">
            <MessageCircle className="h-5 w-5" />
          </span>
          <h2 className="font-display mt-4 text-xl font-semibold text-indigo">
            WhatsApp Business
          </h2>
          <p className="mt-1.5 text-sm text-ink-muted">
            Fastest channel for live demos, trial setup, and counter support.
          </p>
          <a
            href={buildWhatsAppUrl(DEFAULT_DEMO_WA_MESSAGE)}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-5 inline-flex items-center gap-2 rounded-lg bg-silk-emerald px-4 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-95"
          >
            Chat on WhatsApp
            <ArrowRight className="h-4 w-4" />
          </a>
        </div>

        <div className="rounded-2xl border border-sand-border bg-white p-6">
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-saffron-soft text-saffron-gold">
            <Mail className="h-5 w-5" />
          </span>
          <h2 className="font-display mt-4 text-xl font-semibold text-indigo">
            Email Support
          </h2>
          <p className="mt-1.5 text-sm text-ink-muted">
            For enterprise quotes, billing invoices, and privacy inquiries.
          </p>
          <a
            href={`mailto:${SUPPORT_EMAIL}`}
            className="mt-5 inline-flex items-center gap-2 rounded-lg border border-sand-border bg-sand-surface px-4 py-2.5 font-mono text-sm font-semibold text-indigo hover:bg-indigo hover:text-warm-sand"
          >
            {SUPPORT_EMAIL}
          </a>
        </div>
      </div>

      <div className="mt-8 flex flex-col items-start justify-between gap-4 rounded-2xl border border-sand-border bg-sand-surface/80 p-6 sm:flex-row sm:items-center">
        <div className="flex items-start gap-3">
          <Clock className="mt-0.5 h-5 w-5 shrink-0 text-indigo" />
          <div>
            <p className="text-sm font-semibold text-indigo">
              Support Hours (IST)
            </p>
            <p className="text-xs text-ink-muted">
              Monday – Saturday, 10:00 AM to 8:00 PM IST
            </p>
          </div>
        </div>
        <Link
          href="/register"
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo px-4 py-2.5 text-sm font-semibold text-warm-sand hover:bg-indigo-deep"
        >
          Book a 10-Min Demo
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    </div>
  );
}


export default function ContactPage() {
  return (
    <MarketingShell>
      <ContactPageInner />
    </MarketingShell>
  );
}
