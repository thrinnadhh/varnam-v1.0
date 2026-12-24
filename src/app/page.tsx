import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  FileSpreadsheet,
  FolderLock,
  Lock,
  MessageCircle,
  Printer,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Split,
  Tag,
  Wallet,
  XCircle,
  Zap,
} from "lucide-react";
import { HeroPreview } from "@/components/marketing/HeroPreview";
import { RoleExplorer } from "@/components/marketing/RoleExplorer";
import { PricingSection } from "@/components/marketing/PricingSection";
import { FaqAccordion } from "@/components/marketing/FaqAccordion";
import { ScrollReveal } from "@/components/marketing/ScrollReveal";
import { MarketingShell } from "@/components/marketing/MarketingShell";
import { buildWhatsAppUrl, DEFAULT_DEMO_WA_MESSAGE, SITE_URL } from "@/lib/marketing/config";
import { FAQS, PROBLEMS } from "@/lib/marketing/data";

const WORKFLOW_STEPS = [
  {
    step: "01",
    title: "Tag & Upload on the Floor",
    desc: "Sales staff photograph the saree, pick a rack location, and bind a pre-printed QR tag in one tap. Prices wait safely in Pending Approval.",
    icon: QrCode,
  },
  {
    step: "02",
    title: "Owner Stamps Approved Prices",
    desc: "Review new pieces and markups from your phone in seconds. Cost prices stay strictly hidden from salespersons and cashiers.",
    icon: ShieldCheck,
  },
  {
    step: "03",
    title: "Bill in 5 Seconds & Close Clean",
    desc: "Scan tags, apply coupons, accept Split UPI + Cash with idempotency protection, issue Store Credit on returns, and close EOD per branch.",
    icon: Split,
  },
];

const BILLING_FEATURES = [
  {
    icon: Split,
    title: "Split UPI + Cash",
    desc: "Accept part UPI and part cash on a single bill with exact rupee reconciliation.",
  },
  {
    icon: Wallet,
    title: "Torn-QR Return → Store Credit",
    desc: "Look up bills by phone or invoice, mark damaged tags, and credit the customer's wallet instantly.",
  },
  {
    icon: RefreshCw,
    title: "1-Step Exchange",
    desc: "Process a return, scan the new garment, and offset Store Credit in one seamless counter flow.",
  },
  {
    icon: Lock,
    title: "Idempotent Checkout",
    desc: "UUID idempotency keys ensure flaky counter Wi-Fi or double-clicks never create duplicate invoices.",
  },
  {
    icon: Tag,
    title: "Coupon Engine",
    desc: "Percentage with max cap, flat ₹ off, minimum order thresholds, and campaign validity windows.",
  },
  {
    icon: Printer,
    title: "Thermal / A4 Receipts & EOD Close",
    desc: "Clean public receipts plus branch-scoped EOD cash drawer reconciliation before shutters close.",
  },
];

const DIFFERENTIATORS = [
  {
    icon: Smartphone,
    title: "Zero Expensive Hardware",
    desc: "Runs on any Android phone, iPad, MacBook, or Windows counter PC. Installable right to your home screen for a native app feel.",
  },
  {
    icon: QrCode,
    title: "Public Customer QR Lookbook (/q/[token])",
    desc: "Customers scanning a tag without logging in see clean boutique branding, fabric details, and approved price—never internal cost data.",
  },
  {
    icon: ShieldCheck,
    title: "Bank-Grade Multi-Tenant Security",
    desc: "Postgres Row-Level Security, Cloudflare Workers edge speed, fail-closed subscription & permission guards, and full staff audit trails.",
  },
  {
    icon: FileSpreadsheet,
    title: "Bulk CSV & (+ − × ÷) MRP Math Bar",
    desc: "Import your Excel sheet or select rows to apply + − × ÷ math directly on MRP with rounding presets (₹1 / ₹10 / ₹50) and live Before → After preview before finalizing.",
  },
];

export default function HomePage() {
  const softwareJsonLd = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "Varnam",
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web, Android, iOS, macOS, Windows",
    url: SITE_URL,
    description:
      "Multi-tenant boutique inventory, QR tagging, owner price approvals, and split UPI + Cash counter billing for Indian saree, ethnic wear, and designer boutiques.",
    offers: {
      "@type": "AggregateOffer",
      priceCurrency: "INR",
      lowPrice: "799",
      highPrice: "5999",
      offerCount: "3",
    },
  };

  const faqJsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: FAQS.map((item) => ({
      "@type": "Question",
      name: item.q,
      acceptedAnswer: {
        "@type": "Answer",
        text: item.a,
      },
    })),
  };

  return (
    <MarketingShell>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(softwareJsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd) }}
      />

      {/* HERO */}
      <section className="relative overflow-hidden border-b border-sand-border bg-atelier-grid">
        <div className="mx-auto max-w-6xl px-4 pb-16 pt-12 sm:px-6 sm:pb-24 sm:pt-16">
          <div className="grid items-center gap-12 lg:grid-cols-12">
            <div className="lg:col-span-6">
              <span className="inline-flex items-center gap-2 rounded-full border border-saffron-gold/30 bg-saffron-soft px-3.5 py-1.5 text-xs font-semibold text-saffron-gold">
                <Zap className="h-3.5 w-3.5" />
                Built for Indian Saree, Ethnic &amp; Designer Boutiques
              </span>

              <h1 className="font-display mt-5 text-4xl font-semibold leading-[1.12] tracking-tight text-indigo sm:text-5xl">
                Run your boutique floor, QR tags, and billing counter—without
                price leaks or end-of-day chaos.
              </h1>

              <p className="mt-5 max-w-xl text-base leading-relaxed text-ink-muted sm:text-lg">
                One secure workspace for your{" "}
                <strong className="font-semibold text-ink">
                  Salespersons, Cash Managers, Branch Admins, and Owners
                </strong>
                . Tag pieces in seconds, lock prices behind owner approval,
                settle split UPI + Cash bills, and close every cash drawer to
                the last rupee.
              </p>

              <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center">
                <Link
                  href="/register"
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo px-6 py-3.5 text-sm font-semibold text-warm-sand shadow-md shadow-indigo/15 transition-colors hover:bg-indigo-deep"
                >
                  Register Your Shop
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <a
                  href={buildWhatsAppUrl(DEFAULT_DEMO_WA_MESSAGE)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-sand-border bg-white px-6 py-3.5 text-sm font-semibold text-indigo transition-colors hover:bg-sand-surface"
                >
                  <MessageCircle className="h-4 w-4 text-silk-emerald" />
                  Chat on WhatsApp
                </a>
              </div>

              <div className="mt-7 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs font-medium text-ink-muted">
                <span>Works on any phone or PC</span>
                <span className="text-saffron-gold">•</span>
                <span>No expensive barcode scanner needed</span>
                <span className="text-saffron-gold">•</span>
                <span>Multi-branch ready</span>
                <span className="text-saffron-gold">•</span>
                <span className="font-mono tabular-nums">67ms Cloudflare Edge</span>
              </div>
            </div>

            <div className="lg:col-span-6">
              <HeroPreview />
            </div>
          </div>
        </div>
      </section>

      {/* PROBLEMS */}
      <section
        id="problems"
        className="scroll-mt-16 border-b border-sand-border bg-warm-sand py-16 sm:py-24"
      >
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <ScrollReveal>
            <div className="max-w-2xl">
              <p className="text-xs font-semibold uppercase tracking-wider text-madder-coral">
                The Problems Varnam Solves
              </p>
              <h2 className="font-display mt-2 text-3xl font-semibold tracking-tight text-indigo sm:text-4xl">
                Six quiet leaks that drain boutique profit every week.
              </h2>
            </div>

            <div className="mt-10 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
              {PROBLEMS.map((item) => (
                <div
                  key={item.title}
                  className="flex flex-col rounded-2xl border border-sand-border bg-white p-5 shadow-sm"
                >
                  <h3 className="font-display text-lg font-semibold text-indigo">
                    {item.title}
                  </h3>

                  <div className="mt-4 rounded-xl border border-madder-coral/20 bg-coral-soft/60 p-3">
                    <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-madder-coral">
                      <XCircle className="h-3.5 w-3.5" />
                      Old Way
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                      {item.oldWay}
                    </p>
                  </div>

                  <div className="mt-2.5 flex-1 rounded-xl border border-silk-emerald/20 bg-emerald-soft/60 p-3">
                    <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-silk-emerald">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      With Varnam
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-ink">
                      {item.withVarnam}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </ScrollReveal>
        </div>
      </section>

      {/* 3-STEP WORKFLOW */}
      <section className="border-b border-sand-border bg-sand-surface/65 py-16 sm:py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <ScrollReveal>
            <div className="text-center">
              <p className="text-xs font-semibold uppercase tracking-wider text-saffron-gold">
                How It Works
              </p>
              <h2 className="font-display mt-2 text-3xl font-semibold tracking-tight text-indigo sm:text-4xl">
                From arrival box to settled bill in three clean steps.
              </h2>
            </div>

            <div className="mt-10 grid gap-6 md:grid-cols-3">
              {WORKFLOW_STEPS.map((s) => {
                const Icon = s.icon;
                return (
                  <div
                    key={s.step}
                    className="rounded-2xl border border-sand-border bg-white p-6"
                  >
                    <div className="flex items-center justify-between">
                      <span className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-indigo text-saffron-gold">
                        <Icon className="h-5 w-5" />
                      </span>
                      <span className="font-mono text-2xl font-bold text-sand-border tabular-nums">
                        {s.step}
                      </span>
                    </div>
                    <h3 className="font-display mt-5 text-xl font-semibold text-indigo">
                      {s.title}
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                      {s.desc}
                    </p>
                  </div>
                );
              })}
            </div>
          </ScrollReveal>
        </div>
      </section>

      {/* 4-ROLE SHOWCASE */}
      <section
        id="roles"
        className="scroll-mt-16 border-b border-sand-border bg-warm-sand py-16 sm:py-24"
      >
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <ScrollReveal>
            <div className="max-w-2xl">
              <p className="text-xs font-semibold uppercase tracking-wider text-saffron-gold">
                4-Role Workspace
              </p>
              <h2 className="font-display mt-2 text-3xl font-semibold tracking-tight text-indigo sm:text-4xl">
                Every team member sees exactly what they need—nothing more.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-ink-muted sm:text-base">
                Switch between roles below to inspect workspace capabilities and
                server-enforced security boundaries.
              </p>
            </div>

            <div className="mt-9">
              <RoleExplorer />
            </div>
          </ScrollReveal>
        </div>
      </section>

      {/* BILLING & COUNTER ENGINE */}
      <section
        id="billing"
        className="scroll-mt-16 border-b border-sand-border bg-indigo-deep py-16 text-warm-sand sm:py-24"
      >
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <ScrollReveal>
            <div className="max-w-2xl">
              <p className="text-xs font-semibold uppercase tracking-wider text-saffron-gold">
                Billing &amp; Counter Engine
              </p>
              <h2 className="font-display mt-2 text-3xl font-semibold tracking-tight text-warm-sand sm:text-4xl">
                Built for rushed festive counters and real Indian payment habits.
              </h2>
            </div>

            <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {BILLING_FEATURES.map((f) => {
                const Icon = f.icon;
                return (
                  <div
                    key={f.title}
                    className="rounded-2xl border border-white/10 bg-white/5 p-6 backdrop-blur-sm"
                  >
                    <span className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-saffron-gold/15 text-saffron-gold">
                      <Icon className="h-5 w-5" />
                    </span>
                    <h3 className="font-display mt-4 text-lg font-semibold text-warm-sand">
                      {f.title}
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed text-warm-sand/70">
                      {f.desc}
                    </p>
                  </div>
                );
              })}
            </div>
          </ScrollReveal>
        </div>
      </section>

      {/* OWNER CONTROLS & WHY VARNAM */}
      <section
        id="owner-controls"
        className="scroll-mt-16 border-b border-sand-border bg-warm-sand py-16 sm:py-24"
      >
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <ScrollReveal>
            <div className="max-w-2xl">
              <p className="text-xs font-semibold uppercase tracking-wider text-silk-emerald">
                Why Boutiques Choose Varnam
              </p>
              <h2 className="font-display mt-2 text-3xl font-semibold tracking-tight text-indigo sm:text-4xl">
                Zero hardware lock-in. Edge-grade speed and security.
              </h2>
            </div>

            <div className="mt-10 grid gap-5 md:grid-cols-2">
              {DIFFERENTIATORS.map((d) => {
                const Icon = d.icon;
                return (
                  <div
                    key={d.title}
                    className="flex items-start gap-4 rounded-2xl border border-sand-border bg-white p-6"
                  >
                    <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-soft text-silk-emerald">
                      <Icon className="h-5 w-5" />
                    </span>
                    <div>
                      <h3 className="font-display text-lg font-semibold text-indigo">
                        {d.title}
                      </h3>
                      <p className="mt-1.5 text-sm leading-relaxed text-ink-muted">
                        {d.desc}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Private Document Vault Preview Card */}
            <div className="mt-8 overflow-hidden rounded-2xl border border-sand-border bg-white shadow-sm">
              <div className="grid gap-6 p-6 md:grid-cols-12 md:items-center md:p-8">
                <div className="md:col-span-5">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-saffron-soft px-3 py-1 text-[11px] font-semibold text-saffron-gold">
                    <FolderLock className="h-3.5 w-3.5" />
                    Private Document Vault
                  </span>
                  <h3 className="font-display mt-3 text-2xl font-semibold text-indigo">
                    Keep GST filings, vendor bills, and price sheets organized—never on WhatsApp chats.
                  </h3>
                  <p className="mt-2.5 text-sm leading-relaxed text-ink-muted">
                    Owners and Admins get nested folders inside{" "}
                    <span className="font-mono text-xs text-indigo">/admin/vault</span>. Lock sensitive folders as{" "}
                    <strong className="text-indigo">Owner-Only</strong> so Branch Admins cannot see them.
                  </p>
                  <p className="mt-3 text-xs font-medium text-silk-emerald">
                    Private Cloudflare R2 storage with 60-second signed downloads—never exposed on public links.
                  </p>
                </div>

                <div className="md:col-span-7">
                  <div className="rounded-xl border border-sand-border bg-warm-sand p-4">
                    <p className="mb-3 font-mono text-[11px] text-ink-muted">
                      Vault <span className="text-sand-border">/</span> Vendor Invoices <span className="text-sand-border">/</span>{" "}
                      <span className="font-semibold text-indigo">Silk Looms 2026</span>
                    </p>
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      {[
                        { name: "GST & Tax Filings", locked: true },
                        { name: "Supplier Rate Sheets", locked: true },
                        { name: "Staff Handbooks", locked: false },
                        { name: "Festival Price CSVs", locked: false },
                      ].map((folder) => (
                        <div
                          key={folder.name}
                          className="flex items-center justify-between gap-2 rounded-lg border border-sand-border bg-white px-3 py-2.5"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <FolderLock
                              className={`h-4 w-4 shrink-0 ${
                                folder.locked ? "text-saffron-gold" : "text-indigo"
                              }`}
                            />
                            <span className="truncate text-xs font-semibold text-indigo">
                              {folder.name}
                            </span>
                          </div>
                          {folder.locked && (
                            <span className="shrink-0 rounded bg-saffron-soft px-1.5 py-0.5 text-[10px] font-bold text-saffron-gold">
                              Owner Only
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </ScrollReveal>
        </div>
      </section>

      {/* PRICING */}
      <section
        id="pricing"
        className="scroll-mt-16 border-b border-sand-border bg-sand-surface/65 py-16 sm:py-24"
      >
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <ScrollReveal>
            <div className="mx-auto max-w-2xl text-center">
              <p className="text-xs font-semibold uppercase tracking-wider text-saffron-gold">
                Simple Indian Pricing
              </p>
              <h2 className="font-display mt-2 text-3xl font-semibold tracking-tight text-indigo sm:text-4xl">
                Plans that grow from your first boutique to a multi-city brand.
              </h2>
              <p className="mt-3 text-sm text-ink-muted sm:text-base">
                Start with a guided demo &amp; trial. No credit card required today.
              </p>
            </div>

            <div className="mt-10">
              <PricingSection />
            </div>

            <div className="mt-8 text-center">
              <Link
                href="/pricing"
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-indigo underline decoration-saffron-gold/60 underline-offset-4 hover:text-indigo-deep"
              >
                Compare all features in full matrix
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </ScrollReveal>
        </div>
      </section>

      {/* FAQ */}
      <section className="border-b border-sand-border bg-warm-sand py-16 sm:py-24">
        <div className="mx-auto max-w-3xl px-4 sm:px-6">
          <ScrollReveal>
            <div className="text-center">
              <p className="text-xs font-semibold uppercase tracking-wider text-saffron-gold">
                FAQ
              </p>
              <h2 className="font-display mt-2 text-3xl font-semibold tracking-tight text-indigo sm:text-4xl">
                Questions boutique owners ask us first.
              </h2>
            </div>

            <div className="mt-9">
              <FaqAccordion />
            </div>
          </ScrollReveal>
        </div>
      </section>

      {/* FINAL CTA */}
      <section className="bg-indigo py-16 text-warm-sand sm:py-20">
        <div className="mx-auto max-w-4xl px-4 text-center sm:px-6">
          <h2 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">
            Ready to close tonight&apos;s cash drawer to the last rupee?
          </h2>
          <p className="mx-auto mt-4 max-w-2xl text-sm leading-relaxed text-warm-sand/80 sm:text-base">
            Book a 10-minute walkthrough using your own saree categories, or
            message us directly on WhatsApp to set up your boutique trial.
          </p>
          <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
            <Link
              href="/register"
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-saffron-gold px-7 py-3.5 text-sm font-bold text-indigo-deep transition-opacity hover:opacity-95"
            >
              Register Your Shop
              <ArrowRight className="h-4 w-4" />
            </Link>
            <a
              href={buildWhatsAppUrl(DEFAULT_DEMO_WA_MESSAGE)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-warm-sand/25 bg-white/10 px-7 py-3.5 text-sm font-semibold text-warm-sand transition-colors hover:bg-white/15"
            >
              <MessageCircle className="h-4 w-4 text-saffron-gold" />
              Chat on WhatsApp
            </a>
          </div>
        </div>
      </section>
    </MarketingShell>
  );
}
