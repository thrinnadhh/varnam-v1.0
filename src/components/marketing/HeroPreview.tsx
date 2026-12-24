"use client";

import { useState } from "react";
import {
  Calculator,
  CheckCircle2,
  Clock,
  Lock,
  QrCode,
  ReceiptIndianRupee,
  ShieldCheck,
  Tag,
} from "lucide-react";

type PreviewTab = "qr" | "billing" | "bulk" | "owner";

const QR_MATRIX = [
  1, 1, 1, 0, 1, 1, 1,
  1, 0, 1, 1, 1, 0, 1,
  1, 1, 1, 0, 1, 1, 1,
  0, 1, 0, 1, 0, 1, 0,
  1, 1, 1, 1, 0, 1, 1,
  1, 0, 1, 0, 1, 0, 1,
  1, 1, 1, 0, 1, 1, 0,
];

export function HeroPreview() {
  const [tab, setTab] = useState<PreviewTab>("qr");
  const [approved, setApproved] = useState(true);
  const [approvePricesOn, setApprovePricesOn] = useState(true);
  const [pinRequired, setPinRequired] = useState(true);

  return (
    <div className="overflow-hidden rounded-2xl border border-sand-border bg-white shadow-xl shadow-indigo/10">
      {/* Window header */}
      <div className="flex items-center justify-between border-b border-sand-border bg-sand-surface/80 px-4 py-2.5">
        <div className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-madder-coral/70" />
          <span className="h-2.5 w-2.5 rounded-full bg-saffron-gold/80" />
          <span className="h-2.5 w-2.5 rounded-full bg-silk-emerald/80" />
        </div>
        <span className="font-mono text-[11px] text-ink-muted tabular-nums">
          varnam-app.preview
        </span>
      </div>

      {/* Tabs */}
      <div className="grid grid-cols-4 border-b border-sand-border bg-warm-sand p-1.5 text-[11px] font-semibold sm:text-xs">
        {[
          { id: "qr", label: "QR Tag", icon: QrCode },
          { id: "billing", label: "Billing", icon: ReceiptIndianRupee },
          { id: "bulk", label: "Bulk MRP", icon: Calculator },
          { id: "owner", label: "Owner", icon: ShieldCheck },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as PreviewTab)}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 transition-colors ${
                active
                  ? "bg-indigo text-warm-sand shadow-sm"
                  : "text-ink-muted hover:bg-sand-surface hover:text-indigo"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* Content */}
      <div className="min-h-[290px] bg-warm-sand/40 p-5">
        {tab === "qr" && (
          <div className="rounded-xl border border-sand-border bg-white p-4">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-saffron-gold">
                  Bridal Silk • Rack A1
                </p>
                <h4 className="font-display mt-1 text-lg font-semibold text-indigo">
                  Kanchipuram Zari Saree
                </h4>
                <p className="mt-0.5 text-xs text-ink-muted">
                  Deep Maroon • Pure Mulberry • Blouse Included
                </p>
              </div>
              <div className="shrink-0 rounded-lg border border-sand-border bg-warm-sand p-1.5">
                <div className="grid grid-cols-7 gap-0.5">
                  {QR_MATRIX.map((cell, i) => (
                    <span
                      key={i}
                      className={`h-1.5 w-1.5 rounded-[1px] ${
                        cell ? "bg-indigo-deep" : "bg-transparent"
                      }`}
                    />
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-sand-border/80 pt-3">
              <div>
                <p className="text-[11px] text-ink-muted">QR Token</p>
                <p className="font-mono text-sm font-bold tracking-wider text-indigo tabular-nums">
                  VQDJXK
                </p>
              </div>
              <div>
                <p className="text-[11px] text-ink-muted">Selling Price</p>
                <p className="font-mono text-base font-bold text-ink tabular-nums">
                  ₹12,400
                </p>
              </div>
              <button
                type="button"
                onClick={() => setApproved((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
                  approved
                    ? "bg-emerald-soft text-silk-emerald"
                    : "bg-saffron-soft text-saffron-gold"
                }`}
              >
                {approved ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Approved
                  </>
                ) : (
                  <>
                    <Clock className="h-3.5 w-3.5" />
                    Pending Approval
                  </>
                )}
              </button>
            </div>
            <p className="mt-3 text-[11px] text-ink-muted">
              Selling price (MRP) is visible to <strong className="text-indigo">customers &amp; salespersons</strong>.{" "}
              Cost price stays hidden; unapproved pieces wait for approval before billing.
            </p>
          </div>
        )}

        {tab === "billing" && (
          <div className="rounded-xl border border-sand-border bg-white p-4">
            <div className="flex items-center justify-between border-b border-sand-border pb-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-silk-emerald">
                  Counter Checkout • 5 sec
                </p>
                <p className="font-mono text-xs text-ink-muted tabular-nums">
                  INV-2026-0842 • Staff: Priya (SP-02)
                </p>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-soft px-2.5 py-1 text-[11px] font-semibold text-silk-emerald">
                <Lock className="h-3 w-3" />
                Idempotent
              </span>
            </div>

            <div className="mt-3 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-ink">1. Kanchipuram Zari Saree (VQDJXK)</span>
                <span className="font-mono font-semibold tabular-nums">₹12,400</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-ink">2. Tissue Organza Dupatta</span>
                <span className="font-mono font-semibold tabular-nums">₹2,000</span>
              </div>
              <div className="flex items-center justify-between text-silk-emerald">
                <span className="inline-flex items-center gap-1">
                  <Tag className="h-3 w-3" />
                  Coupon: FESTIVE10
                </span>
                <span className="font-mono font-semibold tabular-nums">-₹1,000</span>
              </div>
              <div className="flex items-center justify-between text-saffron-gold">
                <span>Store Credit Redeemed (Wallet)</span>
                <span className="font-mono font-semibold tabular-nums">-₹1,000</span>
              </div>
            </div>

            <div className="mt-3 border-t border-sand-border pt-3">
              <div className="flex items-center justify-between text-sm font-bold text-indigo">
                <span>Net Payable</span>
                <span className="font-mono tabular-nums">₹12,400</span>
              </div>
              <div className="mt-2.5 grid grid-cols-2 gap-2">
                <div className="rounded-lg border border-sand-border bg-warm-sand px-3 py-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-ink-muted">
                    UPI Paid
                  </p>
                  <p className="font-mono text-sm font-bold text-indigo tabular-nums">
                    ₹8,500
                  </p>
                </div>
                <div className="rounded-lg border border-sand-border bg-warm-sand px-3 py-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-ink-muted">
                    Cash Paid
                  </p>
                  <p className="font-mono text-sm font-bold text-silk-emerald tabular-nums">
                    ₹3,900
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}

        {tab === "bulk" && (
          <div className="rounded-xl border border-sand-border bg-white p-4">
            <div className="flex items-center justify-between border-b border-sand-border pb-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-saffron-gold">
                  CSV &amp; Multi-Row Math Bar
                </p>
                <p className="text-xs text-ink-muted">
                  42 rows selected • Round up to ₹10
                </p>
              </div>
              <span className="rounded-full bg-indigo px-2.5 py-1 font-mono text-[11px] font-bold text-warm-sand">
                + − × ÷
              </span>
            </div>

            <div className="mt-3 space-y-2 rounded-lg bg-sand-surface/60 p-3 font-mono text-xs tabular-nums">
              <div className="flex items-center justify-between">
                <span className="font-sans text-ink">Kanchipuram Silk</span>
                <span className="text-silk-emerald font-semibold">₹1,450 → ₹1,750</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="font-sans text-ink">Banarasi Bridal</span>
                <span className="text-silk-emerald font-semibold">₹4,200 → ₹4,500</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="font-sans text-ink">Cotton Festive Set</span>
                <span className="text-silk-emerald font-semibold">₹1,180 → ₹1,480</span>
              </div>
            </div>

            <p className="mt-3 text-[11px] text-ink-muted">
              Example: <span className="font-mono font-semibold text-indigo">MRP + 300</span>.
              Updates by salespersons route automatically to <strong className="text-indigo">Pending Approval</strong>.
            </p>
          </div>
        )}

        {tab === "owner" && (
          <div className="rounded-xl border border-sand-border bg-white p-4">
            <div className="flex items-center justify-between border-b border-sand-border pb-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-indigo">
                  Owner Guardrail Panel
                </p>
                <p className="text-xs text-ink-muted">
                  T. Nagar Flagship &amp; Jubilee Hills
                </p>
              </div>
              <span className="rounded-full bg-saffron-soft px-2.5 py-1 text-[11px] font-semibold text-saffron-gold">
                Owner Only
              </span>
            </div>

            <div className="mt-3 space-y-2.5">
              <div className="flex items-center justify-between rounded-lg bg-sand-surface/70 px-3 py-2.5">
                <div>
                  <p className="text-xs font-semibold text-indigo">Max Discount Cap</p>
                  <p className="text-[11px] text-ink-muted">Above cap locks checkout</p>
                </div>
                <span className="font-mono text-sm font-bold text-indigo tabular-nums">
                  10%
                </span>
              </div>

              <button
                type="button"
                onClick={() => setPinRequired((v) => !v)}
                className="flex w-full items-center justify-between rounded-lg bg-sand-surface/70 px-3 py-2.5 text-left transition-colors hover:bg-sand-surface"
              >
                <div>
                  <p className="text-xs font-semibold text-indigo">Owner PIN Required</p>
                  <p className="text-[11px] text-ink-muted">For high discounts &amp; overrides</p>
                </div>
                <span
                  className={`inline-flex h-6 w-11 items-center rounded-full p-0.5 transition-colors ${
                    pinRequired ? "bg-silk-emerald justify-end" : "bg-sand-border justify-start"
                  }`}
                >
                  <span className="h-5 w-5 rounded-full bg-white shadow-sm" />
                </span>
              </button>

              <button
                type="button"
                onClick={() => setApprovePricesOn((v) => !v)}
                className="flex w-full items-center justify-between rounded-lg bg-sand-surface/70 px-3 py-2 text-left transition-colors hover:bg-sand-surface"
              >
                <div>
                  <p className="text-xs font-semibold text-indigo">Approve Prices (Admin)</p>
                  <p className="text-[10px] font-mono text-ink-muted">can_approve_prices</p>
                </div>
                <span
                  className={`inline-flex h-5 w-10 items-center rounded-full p-0.5 transition-colors ${
                    approvePricesOn ? "bg-silk-emerald justify-end" : "bg-sand-border justify-start"
                  }`}
                >
                  <span className="h-4 w-4 rounded-full bg-white shadow-sm" />
                </span>
              </button>

              <div className="grid grid-cols-2 gap-2 pt-1 text-[11px]">
                <div className="rounded-lg border border-sand-border px-2.5 py-2">
                  <span className="block font-semibold text-ink">can_update_bills</span>
                  <span className="font-mono text-madder-coral">OFF (Branch 2)</span>
                </div>
                <div className="rounded-lg border border-sand-border px-2.5 py-2">
                  <span className="block font-semibold text-ink">cost_price</span>
                  <span className="font-mono text-silk-emerald">Hidden on floor</span>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
