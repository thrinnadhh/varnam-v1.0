"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, Crown, Loader2, ShieldAlert, Sparkles } from "lucide-react";
import { RouteGuard } from "@/components/rbac/RouteGuard";
import { extractApiError } from "@/lib/api/client";
import { formatInr } from "@/lib/billing-math";
import { SAAS_PLANS, type SaasBillingCycle, type SaasPlanCode } from "@/lib/payments/plans";

declare global {
  interface Window {
    Cashfree?: (opts: { mode: "sandbox" | "production" }) => {
      checkout: (opts: { paymentSessionId: string; redirectTarget: "_self" | "_blank" }) => Promise<unknown>;
    };
  }
}

interface SubscriptionSnapshot {
  plan_code: string;
  plan_name: string;
  status: string;
  expires_at: string;
  days_remaining: number;
  price_inr_monthly: number;
}

interface OrderRow {
  id: string;
  cf_order_id: string;
  plan_code: string;
  billing_cycle: string;
  amount_inr: number;
  currency: string;
  status: string;
  period_start: string | null;
  period_end: string | null;
  paid_at: string | null;
  created_at: string;
}

function loadCashfreeSdk(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (window.Cashfree) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector('script[src="https://sdk.cashfree.com/js/v3/cashfree.js"]');
    if (existing) {
      existing.addEventListener("load", () => resolve());
      existing.addEventListener("error", () => reject(new Error("Failed to load Cashfree SDK")));
      return;
    }
    const script = document.createElement("script");
    script.src = "https://sdk.cashfree.com/js/v3/cashfree.js";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Failed to load Cashfree SDK"));
    document.head.appendChild(script);
  });
}

function SubscriptionInner() {
  const searchParams = useSearchParams();
  const returnOrderId = searchParams.get("order_id");
  const isSandbox = (process.env.NEXT_PUBLIC_CASHFREE_MODE || "sandbox").toLowerCase() !== "production";

  const [sub, setSub] = useState<SubscriptionSnapshot | null>(null);
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [cycle, setCycle] = useState<SaasBillingCycle>("annual");
  const [busyPlan, setBusyPlan] = useState<SaasPlanCode | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [subRes, ordRes] = await Promise.all([
        fetch("/api/admin/subscription", { cache: "no-store" }),
        fetch("/api/subscription/orders", { cache: "no-store" }),
      ]);
      if (subRes.ok) {
        const subJson = (await subRes.json()) as { subscription?: SubscriptionSnapshot | null };
        setSub(subJson.subscription ?? null);
      }
      if (ordRes.ok) {
        const ordJson = (await ordRes.json()) as { orders?: OrderRow[] };
        setOrders(ordJson.orders ?? []);
      }
    } catch {
      setNotice({ type: "err", text: "Unable to load subscription details." });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Auto-verify order on return redirect from Cashfree
  useEffect(() => {
    if (!returnOrderId) return;
    let cancelled = false;
    setVerifying(true);
    fetch(`/api/subscription/verify?order_id=${encodeURIComponent(returnOrderId)}`, {
      cache: "no-store",
    })
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        if (cancelled) return;
        if (!res.ok) {
          setNotice({ type: "err", text: extractApiError(body, "Could not verify payment.").message });
          return;
        }
        const status = (body as { status?: string })?.status;
        if (status === "paid") {
          setNotice({
            type: "ok",
            text: `Payment confirmed for order ${returnOrderId}. Your plan is active!`,
          });
          await loadData();
        } else {
          setNotice({
            type: "err",
            text: `Payment status for ${returnOrderId}: ${status || "pending"}. Please retry if needed.`,
          });
        }
      })
      .catch(() => {
        if (!cancelled) setNotice({ type: "err", text: "Network error while verifying payment." });
      })
      .finally(() => {
        if (!cancelled) setVerifying(false);
      });
    return () => {
      cancelled = true;
    };
  }, [returnOrderId, loadData]);

  async function handleCheckout(planCode: SaasPlanCode) {
    setBusyPlan(planCode);
    setNotice(null);
    try {
      const res = await fetch("/api/subscription/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan_code: planCode, billing_cycle: cycle }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        payment_session_id?: string;
        cashfree_mode?: "sandbox" | "production";
      };
      if (!res.ok || !body.payment_session_id) {
        setNotice({ type: "err", text: extractApiError(body, "Unable to initiate checkout.").message });
        return;
      }

      await loadCashfreeSdk();
      if (!window.Cashfree) {
        setNotice({ type: "err", text: "Cashfree SDK failed to initialize." });
        return;
      }
      const mode = body.cashfree_mode === "production" ? "production" : "sandbox";
      const cashfree = window.Cashfree({ mode });
      await cashfree.checkout({
        paymentSessionId: body.payment_session_id,
        redirectTarget: "_self",
      });
    } catch (e) {
      setNotice({ type: "err", text: e instanceof Error ? e.message : "Checkout failed." });
    } finally {
      setBusyPlan(null);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="font-serif text-2xl font-bold text-[var(--ink)]">
              Plan &amp; Subscription
            </h1>
            {isSandbox && (
              <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-900">
                Sandbox Mode
              </span>
            )}
          </div>
          <p className="text-xs text-[var(--muted)]">
            Upgrade or renew your Vastram OS plan via Cashfree. Early renewals stack onto your remaining days.
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-[var(--line)] bg-white p-1">
          <button
            type="button"
            onClick={() => setCycle("monthly")}
            className={`min-h-[36px] rounded-lg px-3.5 text-xs font-semibold ${
              cycle === "monthly" ? "bg-[var(--ink)] text-white" : "text-[var(--muted)]"
            }`}
          >
            Monthly
          </button>
          <button
            type="button"
            onClick={() => setCycle("annual")}
            className={`min-h-[36px] rounded-lg px-3.5 text-xs font-semibold ${
              cycle === "annual" ? "bg-[var(--ink)] text-white" : "text-[var(--muted)]"
            }`}
          >
            Annual (Save ~17%)
          </button>
        </div>
      </div>

      {verifying && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900">
          <Loader2 className="h-4 w-4 animate-spin" />
          Verifying your Cashfree payment…
        </div>
      )}

      {notice && (
        <div
          className={`flex items-start gap-2 rounded-xl border px-4 py-3 text-xs font-medium ${
            notice.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          {notice.type === "ok" ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {/* Current Plan Summary */}
      <div className="rounded-2xl border border-[var(--line)] bg-white p-5">
        {loading ? (
          <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading current plan…
          </div>
        ) : sub ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-[#B45309]">
                <Crown className="h-5 w-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <p className="text-base font-bold text-[var(--ink)]">{sub.plan_name}</p>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                      sub.status === "active" || sub.status === "trial"
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-amber-100 text-amber-900"
                    }`}
                  >
                    {sub.status.replace("_", " ")}
                  </span>
                </div>
                <p className="text-xs text-[var(--muted)] tabular-nums">
                  {sub.expires_at
                    ? `Expires ${new Date(sub.expires_at).toLocaleDateString("en-IN", {
                        day: "2-digit",
                        month: "short",
                        year: "numeric",
                      })} (${Math.max(0, sub.days_remaining)} days left)`
                    : "Active"}
                </p>
              </div>
            </div>
            <p className="text-sm font-bold text-[var(--ink)] tabular-nums">
              {formatInr(sub.price_inr_monthly)}/mo
            </p>
          </div>
        ) : (
          <p className="text-xs text-[var(--muted)]">No active subscription snapshot yet.</p>
        )}
      </div>

      {/* Plan Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {(Object.keys(SAAS_PLANS) as SaasPlanCode[]).map((code) => {
          const plan = SAAS_PLANS[code];
          const amount = cycle === "annual" ? plan.annualInr : plan.monthlyInr;
          const isCurrent = sub?.plan_code === code;
          return (
            <div
              key={code}
              className={`flex flex-col justify-between rounded-2xl border bg-white p-5 ${
                plan.popular ? "border-[#B45309] ring-1 ring-[#B45309]/30" : "border-[var(--line)]"
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-serif text-xl font-bold text-[var(--ink)]">{plan.name}</h2>
                  {plan.popular && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-900">
                      <Sparkles className="h-3 w-3" /> Popular
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-[var(--muted)]">{plan.tagline}</p>
                <p className="mt-4 text-3xl font-bold text-[var(--ink)] tabular-nums">
                  {formatInr(amount)}
                  <span className="text-xs font-normal text-[var(--muted)]">
                    /{cycle === "annual" ? "year" : "mo"}
                  </span>
                </p>
                <ul className="mt-4 space-y-1.5 text-xs text-[var(--ink)]">
                  {plan.features.map((f) => (
                    <li key={f} className="flex items-start gap-2">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <button
                type="button"
                disabled={busyPlan !== null}
                onClick={() => void handleCheckout(code)}
                className={`mt-5 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl text-xs font-bold transition ${
                  plan.popular
                    ? "bg-[#B45309] text-white hover:bg-[#92400E]"
                    : "bg-[var(--ink)] text-white hover:opacity-90"
                } disabled:opacity-50`}
              >
                {busyPlan === code && <Loader2 className="h-4 w-4 animate-spin" />}
                {isCurrent ? `Renew ${plan.name}` : `Upgrade to ${plan.name}`}
              </button>
            </div>
          );
        })}
      </div>

      {/* Past Payment Orders */}
      <div className="rounded-2xl border border-[var(--line)] bg-white p-5">
        <h3 className="text-sm font-bold text-[var(--ink)]">Past Payment Orders</h3>
        {orders.length === 0 ? (
          <p className="mt-2 text-xs text-[var(--muted)]">No subscription payment orders yet.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[540px] text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--line)] text-[10px] uppercase tracking-wide text-[var(--muted)]">
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Order ID</th>
                  <th className="py-2 pr-3">Plan</th>
                  <th className="py-2 pr-3 text-right">Amount</th>
                  <th className="py-2 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {orders.map((o) => (
                  <tr key={o.id}>
                    <td className="py-2.5 pr-3 tabular-nums">
                      {new Date(o.created_at).toLocaleDateString("en-IN")}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px]">{o.cf_order_id}</td>
                    <td className="py-2.5 pr-3 capitalize">
                      {o.plan_code} ({o.billing_cycle})
                    </td>
                    <td className="py-2.5 pr-3 text-right font-semibold tabular-nums">
                      {formatInr(Number(o.amount_inr))}
                    </td>
                    <td className="py-2.5 text-right">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          o.status === "paid"
                            ? "bg-emerald-100 text-emerald-800"
                            : o.status === "created"
                            ? "bg-amber-100 text-amber-900"
                            : "bg-rose-100 text-rose-800"
                        }`}
                      >
                        {o.status.replace("_", " ")}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export default function AdminSubscriptionPage() {
  return (
    <RouteGuard requiredPermission="settings:shop_edit">
      <Suspense
        fallback={
          <div className="flex items-center justify-center py-20 text-xs text-[var(--muted)]">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading subscription…
          </div>
        }
      >
        <SubscriptionInner />
      </Suspense>
    </RouteGuard>
  );
}
