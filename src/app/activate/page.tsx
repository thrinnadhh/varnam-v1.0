"use client";

import { useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  CheckCircle2,
  CreditCard,
  Loader2,
  Sparkles,
  Tag,
  AlertCircle,
  ShieldCheck,
} from "lucide-react";
import {
  ACTIVATION_PLANS,
  normalizePlanCode,
  type ActivationCycle,
  type ActivationPlanCode,
} from "@/lib/platform-billing";
import { extractApiError } from "@/lib/api/client";
import { useToast } from "@/components/layout/ToastProvider";

interface CouponPreview {
  code: string;
  description: string | null;
  discount_type: "percent" | "flat" | "free_trial";
  base_amount: number;
  discount_amount: number;
  final_amount: number;
  instant_free_activation: boolean;
  days: number;
}

function ActivateInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { pushToast } = useToast();

  const [planCode, setPlanCode] = useState<ActivationPlanCode>(
    normalizePlanCode(searchParams.get("plan"))
  );
  const [cycle, setCycle] = useState<ActivationCycle>(
    searchParams.get("billing") === "yearly" ? "yearly" : "monthly"
  );
  const [couponInput, setCouponInput] = useState("");
  const [applied, setApplied] = useState<CouponPreview | null>(null);
  const [couponErr, setCouponErr] = useState<string | null>(null);
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activated, setActivated] = useState(false);

  const plan = ACTIVATION_PLANS[planCode];
  const baseAmount = cycle === "yearly" ? plan.yearly : plan.monthly;
  const discountAmount = applied ? applied.discount_amount : 0;
  const finalAmount = applied ? applied.final_amount : baseAmount;
  const isFree = Boolean(applied?.instant_free_activation) || finalAmount <= 0;

  async function handleValidateCoupon(codeOverride?: string) {
    const code = (codeOverride ?? couponInput).trim().toUpperCase();
    if (!code) return;
    setCouponErr(null);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/billing/activate/coupon", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, plan_code: planCode, billing_cycle: cycle }),
      });
      const json = (await res.json().catch(() => null)) as
        | (CouponPreview & { valid?: boolean; reason?: string })
        | null;
      if (!res.ok || !json?.valid) {
        setApplied(null);
        setCouponErr(json?.reason || "Invalid coupon code.");
        return;
      }
      setApplied(json);
      setCouponInput(json.code);
      pushToast(`Coupon ${json.code} applied!`);
    } catch {
      setCouponErr("Could not validate coupon right now.");
    }
  }

  async function handleActivateOrPay() {
    setBusy(true);
    setErrorMsg(null);
    try {
      if (isFree && applied) {
        const res = await fetch("/api/billing/activate/redeem", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            code: applied.code,
            plan_code: planCode,
            billing_cycle: cycle,
          }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok) {
          setErrorMsg(extractApiError(json, "Activation failed.").message);
          return;
        }
        setActivated(true);
        pushToast("Shop activated! Opening your dashboard...");
        setTimeout(() => {
          router.replace("/admin");
          router.refresh();
        }, 700);
        return;
      }

      const res = await fetch("/api/billing/activate/cashfree-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          plan_code: planCode,
          billing_cycle: cycle,
          coupon_code: applied?.code ?? null,
          customer_phone: phone.trim() || null,
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        payment_session_id?: string;
        env?: string;
        error?: unknown;
      } | null;
      if (!res.ok || !json?.payment_session_id) {
        setErrorMsg(extractApiError(json, "Could not start Cashfree checkout.").message);
        return;
      }

      // Open Cashfree hosted checkout page
      const checkoutUrl =
        json.env === "production"
          ? `https://payments.cashfree.com/order/#${json.payment_session_id}`
          : `https://sandbox.cashfree.com/order/#${json.payment_session_id}`;
      window.location.href = checkoutUrl;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Activation error.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#FAF6F0] px-4 py-10 text-[#1A1715]">
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="text-center space-y-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F6EAD2] px-3 py-1 text-xs font-semibold text-[#C8922A]">
            <ShieldCheck className="h-3.5 w-3.5" />
            Step 2 of 2 · Activate Your Shop
          </span>
          <h1 className="font-serif text-3xl font-bold text-[#1B2A4A]">
            Choose a plan or enter a coupon code
          </h1>
          <p className="text-xs text-[#5C554E]">
            Unlock Owner, Admin, Salesperson, Cash Manager, QR codes, Intake, Billing, Vault &amp; Departments.
          </p>
        </div>

        {activated ? (
          <div className="rounded-3xl border border-emerald-200 bg-emerald-50 p-10 text-center space-y-3">
            <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-600" />
            <h2 className="font-serif text-2xl font-semibold text-emerald-900">
              Your boutique is live!
            </h2>
            <p className="text-xs text-emerald-800">
              Redirecting you to your Owner Console...
            </p>
          </div>
        ) : (
          <div className="rounded-3xl border border-[#E4D7C5] bg-white p-6 shadow-sm space-y-6">
            {/* Cycle toggle */}
            <div className="flex items-center justify-between flex-wrap gap-3">
              <p className="text-xs font-bold uppercase tracking-wider text-[#5C554E]">
                Select Plan
              </p>
              <div className="inline-flex rounded-xl border border-[#E4D7C5] bg-[#F3ECE1] p-1 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => {
                    setCycle("monthly");
                    setApplied(null);
                  }}
                  className={`rounded-lg px-3 py-1.5 ${cycle === "monthly" ? "bg-[#1B2A4A] text-white" : "text-[#5C554E]"}`}
                >
                  Monthly
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCycle("yearly");
                    setApplied(null);
                  }}
                  className={`rounded-lg px-3 py-1.5 ${cycle === "yearly" ? "bg-[#1B2A4A] text-white" : "text-[#5C554E]"}`}
                >
                  Yearly (Save 2 mo)
                </button>
              </div>
            </div>

            {/* Plans grid */}
            <div className="grid gap-3 md:grid-cols-3">
              {(Object.values(ACTIVATION_PLANS)).map((p) => {
                const active = p.code === planCode;
                const price = cycle === "yearly" ? p.yearly : p.monthly;
                return (
                  <button
                    key={p.code}
                    type="button"
                    onClick={() => {
                      setPlanCode(p.code);
                      setApplied(null);
                    }}
                    className={`rounded-2xl border p-4 text-left transition ${
                      active
                        ? "border-[#1B2A4A] bg-[#FAF6F0] ring-2 ring-[#1B2A4A]/15"
                        : "border-[#E4D7C5] bg-white hover:border-[#C8922A]"
                    }`}
                  >
                    <p className="text-sm font-bold text-[#1B2A4A]">{p.name}</p>
                    <p className="mt-1 font-mono text-xl font-bold text-[#1B2A4A]">
                      ₹{price.toLocaleString("en-IN")}
                      <span className="text-[11px] font-normal text-[#5C554E]">
                        /{cycle === "yearly" ? "yr" : "mo"}
                      </span>
                    </p>
                    <p className="mt-1.5 text-[11px] leading-snug text-[#5C554E]">
                      {p.tagline}
                    </p>
                  </button>
                );
              })}
            </div>

            {/* Coupon Code */}
            <div className="rounded-2xl border border-[#E4D7C5] bg-[#FAF6F0] p-4 space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#1B2A4A]">
                <Tag className="h-3.5 w-3.5 text-[#C8922A]" />
                Have a coupon or free-trial code?
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={couponInput}
                  onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                  placeholder="Enter code (e.g. FREE14 or LAUNCH50)"
                  className="min-h-[42px] flex-1 rounded-xl border border-[#E4D7C5] bg-white px-3 font-mono text-xs uppercase outline-none focus:border-[#1B2A4A]"
                />
                <button
                  type="button"
                  onClick={() => void handleValidateCoupon()}
                  className="min-h-[42px] rounded-xl bg-[#1B2A4A] px-4 text-xs font-semibold text-white hover:opacity-95"
                >
                  Apply
                </button>
              </div>
              {couponErr && <p className="text-[11px] text-rose-700">{couponErr}</p>}
              {applied && (
                <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800">
                  <span>
                    <Sparkles className="mr-1 inline h-3.5 w-3.5" />
                    {applied.code} applied ({applied.description || `${applied.days} days`})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setApplied(null);
                      setCouponInput("");
                    }}
                    className="text-[11px] underline"
                  >
                    Remove
                  </button>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[10px] text-[#5C554E]">
                <span>Quick test codes:</span>
                {["FREE14", "LAUNCH50", "VARNAM100"].map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => {
                      setCouponInput(c);
                      void handleValidateCoupon(c);
                    }}
                    className="rounded-md border border-[#E4D7C5] bg-white px-2 py-0.5 font-mono font-bold text-[#1B2A4A] hover:border-[#C8922A]"
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>

            {!isFree && (
              <label className="block text-xs">
                <span className="font-semibold text-[#1B2A4A]">
                  Mobile Number for Payment Receipt (optional)
                </span>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="10-digit mobile number"
                  className="mt-1 min-h-[42px] w-full rounded-xl border border-[#E4D7C5] px-3 text-xs outline-none focus:border-[#1B2A4A]"
                />
              </label>
            )}

            {/* Summary */}
            <div className="space-y-1.5 border-t border-dashed border-[#E4D7C5] pt-4 text-xs tabular-nums">
              <div className="flex justify-between text-[#5C554E]">
                <span>
                  {plan.name} ({cycle})
                </span>
                <span>₹{baseAmount.toLocaleString("en-IN")}</span>
              </div>
              {discountAmount > 0 && (
                <div className="flex justify-between font-semibold text-emerald-700">
                  <span>Coupon Discount ({applied?.code})</span>
                  <span>− ₹{discountAmount.toLocaleString("en-IN")}</span>
                </div>
              )}
              <div className="flex items-baseline justify-between pt-2 text-sm font-bold text-[#1B2A4A]">
                <span>Total Due Today</span>
                <span className="font-mono text-2xl">
                  ₹{finalAmount.toLocaleString("en-IN")}
                </span>
              </div>
            </div>

            {errorMsg && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-700">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={() => void handleActivateOrPay()}
              className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-[#1B2A4A] text-sm font-bold text-white hover:bg-[#111B31] disabled:opacity-60"
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : isFree ? (
                <Sparkles className="h-4 w-4 text-[#C8922A]" />
              ) : (
                <CreditCard className="h-4 w-4 text-[#C8922A]" />
              )}
              {busy
                ? "Processing..."
                : isFree
                ? `Activate ${applied?.days ?? 14}-Day Access Now`
                : `Pay ₹${finalAmount.toLocaleString("en-IN")} with Cashfree`}
            </button>

            <p className="text-center text-[11px] text-[#5C554E]">
              <Link href="/" className="underline hover:text-[#1B2A4A]">
                Back to Varnam Website
              </Link>
            </p>
          </div>
        )}
      </div>
    </main>
  );
}

export default function ActivatePage() {
  return (
    <Suspense fallback={<main className="min-h-screen bg-[#FAF6F0]" />}>
      <ActivateInner />
    </Suspense>
  );
}
