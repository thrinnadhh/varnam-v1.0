"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Crown, Sparkles, X } from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import { formatInr } from "@/lib/billing-math";

interface PlanRow {
  code: string;
  name: string;
  price_inr_monthly: number;
  max_active_dresses: number;
  max_photos_per_dress: number;
  max_branches: number;
  max_staff: number;
}

interface SubStatus {
  plan_code: string;
  plan_name: string;
  price_inr_monthly: number;
  status: "trial" | "active" | "grace_period" | "expired" | "locked";
  expires_at: string;
  days_remaining: number;
  lock_reason: string | null;
  max_active_dresses: number;
  max_photos_per_dress: number;
  max_branches: number;
  max_staff: number;
  active_dresses_count: number;
  branches_count: number;
  active_staff_count: number;
}

export function SubscriptionUsageCard() {
  const [sub, setSub] = useState<SubStatus | null>(null);
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    apiFetch<{ subscription: SubStatus | null; plans: PlanRow[] }>("/api/admin/subscription")
      .then((d) => {
        setSub(d.subscription);
        setPlans(d.plans ?? []);
      })
      .catch(() => {});
  }, []);

  if (!sub) return null;

  const pct = Math.min(100, Math.round((sub.active_dresses_count / Math.max(1, sub.max_active_dresses)) * 100));
  const isDanger = pct >= 100 || ["grace_period", "expired", "locked"].includes(sub.status);
  const isWarn = !isDanger && (pct >= 80 || sub.days_remaining <= 7);

  return (
    <>
      <div
        className={`rounded-2xl border p-5 space-y-3 ${
          isDanger
            ? "border-rose-300 bg-rose-50/70"
            : isWarn
            ? "border-amber-300 bg-amber-50/70"
            : "border-[#B45309]/25 bg-white"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Crown className="h-4 w-4 text-[#B45309]" />
            <span className="text-sm font-bold text-[#1C1917]">
              {sub.plan_name} · {formatInr(sub.price_inr_monthly)}/mo
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                sub.status === "active" || sub.status === "trial"
                  ? "bg-emerald-100 text-emerald-800"
                  : sub.status === "grace_period"
                  ? "bg-amber-200 text-amber-900"
                  : "bg-rose-200 text-rose-900"
              }`}
            >
              {sub.status.replace("_", " ")}
            </span>
          </div>
          <Link
            href="/admin/subscription"
            className="inline-flex items-center gap-1 rounded-xl bg-[#1C1917] px-3 py-1.5 text-[11px] font-semibold text-white hover:opacity-90"
          >
            <Sparkles className="h-3 w-3 text-amber-300" />
            Upgrade / Renew
          </Link>
        </div>

        {(isDanger || isWarn) && (
          <p className="flex items-center gap-1.5 text-xs font-medium text-rose-800">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            {sub.status === "locked"
              ? sub.lock_reason || "Subscription is locked."
              : sub.status === "expired"
              ? "Subscription expired — renew to resume writes."
              : `Using ${pct}% of active dress quota (${sub.days_remaining}d remaining).`}
          </p>
        )}

        <div>
          <div className="mb-1 flex justify-between text-xs tabular-nums">
            <span className="font-semibold text-[#1C1917]">Active Dresses</span>
            <span>
              {sub.active_dresses_count} / {sub.max_active_dresses} ({pct}%)
            </span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
            <div
              className={`h-full transition-all ${
                pct >= 100 ? "bg-rose-600" : pct >= 80 ? "bg-amber-500" : "bg-emerald-600"
              }`}
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 pt-1 text-[11px] sm:grid-cols-4 tabular-nums">
          <div>
            <span className="text-[var(--muted)]">Photos / Dress</span>
            <p className="font-bold">Up to {sub.max_photos_per_dress}</p>
          </div>
          <div>
            <span className="text-[var(--muted)]">Dresses</span>
            <p className="whitespace-nowrap font-bold tabular-nums">
              {sub.active_dresses_count.toLocaleString("en-IN")} / {sub.max_active_dresses.toLocaleString("en-IN")}
            </p>
          </div>
          <div>
            <span className="text-[var(--muted)]">Staff Seats</span>
            <p className="font-bold">
              {sub.active_staff_count} / {sub.max_staff}
            </p>
          </div>
          <div>
            <span className="text-[var(--muted)]">Renewal</span>
            <p className="font-bold">{sub.days_remaining}d left</p>
          </div>
        </div>
      </div>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-2xl rounded-3xl bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-serif text-xl font-bold">Plans &amp; Renewal</h2>
              <button type="button" onClick={() => setOpen(false)} className="rounded-full p-1.5 hover:bg-neutral-100">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              {plans.map((p) => (
                <div
                  key={p.code}
                  className={`rounded-2xl border p-4 space-y-2 ${
                    p.code === sub.plan_code ? "border-[#B45309] bg-[#FEF3C7]/35" : "border-[var(--line)]"
                  }`}
                >
                  <p className="text-xs font-bold uppercase text-[#B45309]">{p.name}</p>
                  <p className="text-2xl font-bold tabular-nums">
                    {formatInr(p.price_inr_monthly)}
                    <span className="text-xs font-normal text-[var(--muted)]">/mo</span>
                  </p>
                  <ul className="space-y-1 text-[11px] text-[var(--muted)]">
                    <li>• {p.max_active_dresses.toLocaleString("en-IN")} active dresses</li>
                    <li>• {p.max_photos_per_dress} photos / dress</li>
                    <li>• {p.max_branches} branch(es)</li>
                    <li>• {p.max_staff} staff seats</li>
                  </ul>
                  {p.code === sub.plan_code && (
                    <span className="inline-block rounded-full bg-[#1C1917] px-2.5 py-0.5 text-[10px] font-bold text-white">
                      Current Plan
                    </span>
                  )}
                </div>
              ))}
            </div>
            <a
              href={`https://wa.me/?text=${encodeURIComponent(
                `Hi Varnam Support, I'd like to renew/upgrade our boutique plan (currently ${sub.plan_name}).`
              )}`}
              target="_blank"
              rel="noreferrer"
              className="flex min-h-[46px] w-full items-center justify-center rounded-xl bg-emerald-600 text-xs font-bold text-white"
            >
              Request Renewal / Upgrade on WhatsApp
            </a>
          </div>
        </div>
      )}
    </>
  );
}
