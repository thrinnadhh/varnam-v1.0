"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  KeyRound,
  TrendingUp,
  ReceiptIndianRupee,
  RefreshCcw,
  Loader2,
  ShieldAlert,
  ArrowUpRight,
} from "lucide-react";
import { RouteGuard } from "@/components/rbac/RouteGuard";
import { extractApiError } from "@/lib/api/client";
import { SubscriptionUsageCard } from "@/components/admin/SubscriptionUsageCard";
import { LowStockPanel } from "@/components/admin/LowStockPanel";
import { formatInr } from "@/lib/billing-math";

interface OverviewResponse {
  shop_code: string;
  shop_name: string;
  role: string;
  can_view_cost: boolean;
  range: string;
  kpis: {
    net_sales?: number;
    gst_collected?: number;
    returns_voids_total?: number;
    bill_count?: number;
    avg_bill_value?: number;
    payment_split?: { cash: number; upi: number; card: number; store_credit: number };
    gross_margin?: number;
    margin_pct?: number;
  };
  pool_health: {
    active_on_floor?: number;
    pending_unclip?: number;
    free_reusable?: number;
    lost_or_damaged?: number;
  };
  alerts: {
    pending_unclip: Array<{
      item_id: string;
      qr_tag_id: string;
      tag_code: string;
      color_label: string;
      group_code: string;
      size_code: string;
      age_hours: number;
      severity: "red" | "amber" | "info";
    }>;
    pin_lockouts: Array<{
      user_id: string;
      role: string;
      attempts: number;
      retry_after_sec: number;
    }>;
    recent_high_risk: Array<{
      id: string;
      actor_role: string;
      action: string;
      entity_type: string;
      reason: string | null;
      created_at: string;
    }>;
  };
}

function AdminOverviewInner() {
  const [range, setRange] = useState<"today" | "7d" | "30d">("today");
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/overview?range=${range}`, { cache: "no-store" });
      if (res.ok) {
        setData((await res.json()) as OverviewResponse);
      } else {
        const body = await res.json().catch(() => null);
        setError(extractApiError(body, "Failed to load overview").message);
      }
    } catch {
      setError("Network error while loading overview");
    } finally {
      setLoading(false);
    }
  }, [range]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleForceUnclip(tagId: string, tagCode: string) {
    if (!confirm(`Force-unclip and free tag ${tagCode}? Ensure the sticker is physically removed.`)) {
      return;
    }
    setError(null);
    setActionMsg(null);
    try {
      const res = await fetch("/api/admin/alerts/force-unclip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ qr_tag_ids: [tagId], reason: "Force unclip from Overview" }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(extractApiError(body, `Failed to unclip tag ${tagCode}`).message);
        return;
      }
      setActionMsg(`Tag ${tagCode} freed & logged to Audit Log.`);
      await load();
    } catch {
      setError(`Network error while unclipping tag ${tagCode}`);
    }
  }

  async function handleUnlockPin(userId: string) {
    setError(null);
    setActionMsg(null);
    try {
      const res = await fetch("/api/admin/alerts/unlock-pin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: userId, reason: "Unlocked from Overview" }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(extractApiError(body, "Failed to unlock PIN").message);
        return;
      }
      setActionMsg("PIN lockout cleared & logged to Audit Log.");
      await load();
    } catch {
      setError("Network error while unlocking PIN");
    }
  }

  const split = data?.kpis.payment_split ?? { cash: 0, upi: 0, card: 0, store_credit: 0 };
  const totalPay = Math.max(1, split.cash + split.upi + split.card + split.store_credit);

  return (
    <div className="space-y-6">
      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700">
          {error}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-[var(--ink)]">
            Owner Command Overview
          </h1>
          <p className="text-xs text-[var(--muted)]">
            {data?.shop_name || "Varnam Boutique"} · Live sales, margin pulse &amp; floor alerts
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-xl border border-[var(--line)] bg-white p-1">
            {(["today", "7d", "30d"] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRange(r)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold uppercase transition ${
                  range === r ? "bg-[var(--ink)] text-white" : "text-[var(--muted)]"
                }`}
              >
                {r}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--line)] bg-white text-[var(--muted)] hover:text-[var(--ink)]"
          >
            <RefreshCcw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {actionMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
          {actionMsg}
        </div>
      )}

      {loading && !data ? (
        <div className="flex items-center justify-center gap-2 py-16 text-xs text-[var(--muted)]">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading executive overview...
        </div>
      ) : (
        <>
          {/* Subscription Usage Meter */}
          <SubscriptionUsageCard />

          {/* KPI Grid */}
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
            <div className="rounded-2xl border border-[var(--line)] bg-white p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                Net Sales
              </p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-[var(--ink)]">
                {formatInr(data?.kpis.net_sales ?? 0)}
              </p>
              <p className="mt-1 text-[11px] text-[var(--muted)] tabular-nums">
                {data?.kpis.bill_count ?? 0} bill(s)
              </p>
            </div>

            <div className="rounded-2xl border border-[var(--line)] bg-white p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                Output GST Collected (Net)
              </p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-[var(--ink)]">
                {formatInr(data?.kpis.gst_collected ?? 0)}
              </p>
              <p className="mt-1 text-[10px] leading-snug text-[var(--muted)]">
                Net of returns · Payable ≈ Output GST − Wholesaler ITC (GSTR-2B)
              </p>
            </div>

            <div className="rounded-2xl border border-[var(--line)] bg-white p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                Avg Bill Value
              </p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-[var(--ink)]">
                {formatInr(data?.kpis.avg_bill_value ?? 0)}
              </p>
              <p className="mt-1 text-[11px] text-[var(--muted)] tabular-nums">
                Returns/Voids: {formatInr(data?.kpis.returns_voids_total ?? 0)}
              </p>
            </div>

            <div className="rounded-2xl border border-amber-200 bg-[#FFFBEB] p-4">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-900">
                  Pending Unclip
                </p>
                {(data?.pool_health.pending_unclip ?? 0) > 0 && (
                  <span className="h-2.5 w-2.5 rounded-full bg-amber-500 animate-pulse" />
                )}
              </div>
              <p className="mt-1 text-2xl font-bold tabular-nums text-amber-950">
                {data?.pool_health.pending_unclip ?? 0}
              </p>
              <Link
                href="/admin/qr-studio"
                className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 hover:underline"
              >
                {data?.pool_health.free_reusable ?? 0} free tags <ArrowUpRight className="h-3 w-3" />
              </Link>
            </div>
          </div>

          {/* Payment Split + Margin Pulse */}
          <div className="grid gap-4 lg:grid-cols-12">
            <div className={`rounded-2xl border border-[var(--line)] bg-white p-5 ${data?.can_view_cost ? "lg:col-span-7" : "lg:col-span-12"}`}>
              <div className="flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
                <ReceiptIndianRupee className="h-4 w-4 text-[var(--accent)]" />
                Payment Split
              </div>
              <div className="mt-4 flex h-3 w-full overflow-hidden rounded-full bg-slate-100">
                <div style={{ width: `${(split.upi / totalPay) * 100}%` }} className="bg-emerald-500" title="UPI" />
                <div style={{ width: `${(split.cash / totalPay) * 100}%` }} className="bg-amber-500" title="Cash" />
                <div style={{ width: `${(split.card / totalPay) * 100}%` }} className="bg-sky-500" title="Card" />
                <div style={{ width: `${(split.store_credit / totalPay) * 100}%` }} className="bg-violet-500" title="Store Credit" />
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
                <div><span className="text-[var(--muted)]">UPI</span><p className="font-bold tabular-nums">{formatInr(split.upi)}</p></div>
                <div><span className="text-[var(--muted)]">Cash</span><p className="font-bold tabular-nums">{formatInr(split.cash)}</p></div>
                <div><span className="text-[var(--muted)]">Card</span><p className="font-bold tabular-nums">{formatInr(split.card)}</p></div>
                <div><span className="text-[var(--muted)]">Store Credit</span><p className="font-bold tabular-nums">{formatInr(split.store_credit)}</p></div>
              </div>
            </div>

            {data?.can_view_cost && (
              <div className="lg:col-span-5 rounded-2xl border border-[#B45309]/30 bg-gradient-to-br from-[#FFFDF7] to-[#FEF3C7]/40 p-5">
                <div className="flex items-center gap-2 text-sm font-bold text-[#78350F]">
                  <TrendingUp className="h-4 w-4 text-[#B45309]" />
                  Margin Pulse (Owner)
                </div>
                <div className="mt-3 flex items-baseline gap-3">
                  <span className="text-3xl font-bold tabular-nums text-[#1C1917]">
                    {formatInr(data.kpis.gross_margin ?? 0)}
                  </span>
                  <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800 tabular-nums">
                    {(data.kpis.margin_pct ?? 0).toFixed(1)}%
                  </span>
                </div>
                <p className="mt-2 text-[11px] text-[#78716C]">
                  Computed from sold items with recorded cost price.
                </p>
              </div>
            )}
          </div>

          {/* Action-Required Alerts Rail */}
          <div className="grid gap-4 lg:grid-cols-3">
            {/* Pending Unclip */}
            <div className="rounded-2xl border border-[var(--line)] bg-white p-4">
              <h2 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[var(--ink)]">
                <AlertTriangle className="h-4 w-4 text-amber-500" />
                Pending Unclip ({data?.alerts.pending_unclip.length ?? 0})
              </h2>
              <div className="mt-3 space-y-2 max-h-60 overflow-y-auto">
                {(data?.alerts.pending_unclip ?? []).length === 0 ? (
                  <p className="text-xs text-[var(--muted)]">All sold tags are unclipped.</p>
                ) : (
                  data!.alerts.pending_unclip.map((u) => (
                    <div key={u.item_id} className="flex items-center justify-between rounded-xl border border-[var(--line)] bg-[var(--bg)] p-2.5 text-xs">
                      <div>
                        <span className="font-mono font-bold">{u.tag_code}</span>
                        <span className={`ml-2 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                          u.severity === "red"
                            ? "bg-rose-100 text-rose-700"
                            : "bg-amber-100 text-amber-800"
                        }`}>
                          {u.age_hours}h
                        </span>
                        <p className="text-[11px] text-[var(--muted)]">{u.group_code} · {u.color_label} ({u.size_code})</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleForceUnclip(u.qr_tag_id, u.tag_code)}
                        className="rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                      >
                        Force Unclip
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Active PIN Lockouts */}
            <div className="rounded-2xl border border-[var(--line)] bg-white p-4">
              <h2 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[var(--ink)]">
                <KeyRound className="h-4 w-4 text-rose-500" />
                PIN Lockouts ({data?.alerts.pin_lockouts.length ?? 0})
              </h2>
              <div className="mt-3 space-y-2">
                {(data?.alerts.pin_lockouts ?? []).length === 0 ? (
                  <p className="text-xs text-[var(--muted)]">No active PIN lockouts.</p>
                ) : (
                  data!.alerts.pin_lockouts.map((l) => (
                    <div key={l.user_id} className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs">
                      <div>
                        <p className="font-semibold capitalize">{l.role.replace("_", " ")}</p>
                        <p className="text-[11px] text-rose-700">{l.attempts} attempts · {Math.ceil(l.retry_after_sec / 60)}m left</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleUnlockPin(l.user_id)}
                        className="rounded-lg bg-[var(--ink)] px-2.5 py-1 text-[11px] font-semibold text-white"
                      >
                        Unlock PIN
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Recent High-Risk Audit */}
            <div className="rounded-2xl border border-[var(--line)] bg-white p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[var(--ink)]">
                  <ShieldAlert className="h-4 w-4 text-slate-500" />
                  High-Risk Activity
                </h2>
                <Link
                  href="/admin/staff?tab=audit-logs"
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#B45309] hover:underline"
                >
                  View All Logs →
                </Link>
              </div>
              <div className="mt-3 space-y-2 max-h-60 overflow-y-auto">
                {(data?.alerts.recent_high_risk ?? []).length === 0 ? (
                  <p className="text-xs text-[var(--muted)]">No recent high-risk events.</p>
                ) : (
                  data!.alerts.recent_high_risk.map((ev) => (
                    <div key={ev.id} className="rounded-xl border border-[var(--line)] bg-[var(--bg)] p-2.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-[11px] font-semibold text-[var(--ink)]">{ev.action}</span>
                        <span className="text-[10px] text-[var(--muted)]">{ev.actor_role}</span>
                      </div>
                      {ev.reason && <p className="mt-0.5 text-[11px] text-[var(--muted)]">{ev.reason}</p>}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          <LowStockPanel compact />
        </>
      )}
    </div>
  );
}

export default function AdminOverviewPage() {
  return (
    <RouteGuard requiredPermission="reports:branch_kpi">
      <AdminOverviewInner />
    </RouteGuard>
  );
}
