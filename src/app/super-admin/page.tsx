"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Store,
  IndianRupee,
  Clock,
  AlertTriangle,
  MessageSquarePlus,
  Loader2,
  ArrowRight,
  HardDrive,
} from "lucide-react";

interface OverviewData {
  active_shops: number;
  total_shops: number;
  expiring_soon_count: number;
  unpaid_count: number;
  frozen_or_hold_count: number;
  grace_period_count: number;
  mrr_inr: number;
  total_dresses: number;
  total_r2_bytes: number;
  open_feedback_count: number;
  upcoming_renewals: Array<{
    id: string;
    shop_code: string;
    name: string;
    city: string | null;
    account_status: string;
    payment_status: string;
    plan_code: string;
    expires_at: string | null;
    grace_until: string | null;
  }>;
  recent_platform_logs: Array<{
    id: string;
    action: string;
    metadata: Record<string, unknown>;
    created_at: string;
  }>;
}

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export default function SuperAdminOverviewPage() {
  const [data, setData] = useState<OverviewData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/super-admin/overview", { cache: "no-store" })
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error((j as { error?: string }).error || "Failed to load overview");
        setData(j as OverviewData);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Failed to load"));
  }, []);

  if (error) {
    return (
      <div className="rounded-2xl border border-[#C2410C]/30 bg-white p-6 text-sm text-[#C2410C]">
        {error}
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex items-center justify-center gap-2 py-20 text-xs text-[#78716C]">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading platform overview...
      </div>
    );
  }

  const kpis = [
    { label: "Active Boutiques", value: `${data.active_shops} / ${data.total_shops}`, icon: Store, tone: "text-[#0B1B3D]" },
    { label: "Monthly Recurring Revenue", value: `₹${data.mrr_inr.toLocaleString("en-IN")}`, icon: IndianRupee, tone: "text-[#059669]" },
    { label: "Expiring Soon (7d)", value: String(data.expiring_soon_count), icon: Clock, tone: data.expiring_soon_count > 0 ? "text-[#D97706]" : "text-[#0B1B3D]" },
    { label: "Unpaid / Overdue", value: String(data.unpaid_count), icon: AlertTriangle, tone: data.unpaid_count > 0 ? "text-[#C2410C]" : "text-[#0B1B3D]" },
    { label: "Open Feedback & Support", value: String(data.open_feedback_count), icon: MessageSquarePlus, tone: "text-[#0B1B3D]" },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-serif text-3xl font-semibold text-[#0B1B3D]">Platform Overview</h1>
          <p className="text-xs text-[#78716C]">
            Real-time MRR, renewals, grace periods, and infrastructure pulse across all boutiques.
          </p>
        </div>
        <Link
          href="/super-admin/tenants"
          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#D97706] px-4 text-xs font-bold text-white shadow-sm hover:bg-[#B45309]"
        >
          Manage Boutiques <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      {/* 5 KPI Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {kpis.map((k) => (
          <div key={k.label} className="rounded-2xl border border-[#E6DDD0] bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-[#78716C]">{k.label}</span>
              <k.icon className={`h-4 w-4 ${k.tone}`} />
            </div>
            <p className={`mt-2 text-2xl font-bold tabular-nums ${k.tone}`}>{k.value}</p>
          </div>
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        {/* Upcoming Renewals Radar */}
        <div className="rounded-2xl border border-[#E6DDD0] bg-white p-5 lg:col-span-8">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-serif text-xl font-semibold">Upcoming Renewals &amp; Grace Radar</h2>
            <Link href="/super-admin/tenants" className="text-xs font-semibold text-[#D97706]">
              View All →
            </Link>
          </div>
          {data.upcoming_renewals.length === 0 ? (
            <p className="rounded-xl bg-[#FAF8F5] px-4 py-6 text-center text-xs text-[#78716C]">
              No boutiques expiring within the next 7 days.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E6DDD0] text-[10px] uppercase tracking-wider text-[#78716C]">
                  <tr>
                    <th className="py-2 pr-3">Boutique</th>
                    <th className="py-2 pr-3">City</th>
                    <th className="py-2 pr-3">Plan</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2">Expiry</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6DDD0]/60">
                  {data.upcoming_renewals.map((s) => (
                    <tr key={s.id}>
                      <td className="py-2.5 pr-3">
                        <p className="font-semibold">{s.name}</p>
                        <p className="font-mono text-[10px] text-[#78716C]">{s.shop_code}</p>
                      </td>
                      <td className="py-2.5 pr-3 text-[#78716C]">{s.city || "—"}</td>
                      <td className="py-2.5 pr-3 font-mono uppercase">{s.plan_code}</td>
                      <td className="py-2.5 pr-3">
                        <span className="rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-bold uppercase text-[#B45309]">
                          {s.account_status}
                        </span>
                      </td>
                      <td className="py-2.5 font-mono">
                        {s.expires_at ? s.expires_at.slice(0, 10) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* System Pulse */}
        <div className="space-y-4 lg:col-span-4">
          <div className="rounded-2xl border border-[#E6DDD0] bg-white p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-serif text-xl font-semibold">System Pulse</h2>
              <HardDrive className="h-4 w-4 text-[#D97706]" />
            </div>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-[#78716C]">Total Dresses Tracked</span>
                <span className="font-mono font-bold">{data.total_dresses.toLocaleString("en-IN")}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#78716C]">Cloudflare R2 Used</span>
                <span className="font-mono font-bold">{formatBytes(data.total_r2_bytes)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#78716C]">Grace Period Shops</span>
                <span className="font-mono font-bold text-[#D97706]">{data.grace_period_count}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#78716C]">Frozen / On Hold</span>
                <span className="font-mono font-bold text-[#C2410C]">{data.frozen_or_hold_count}</span>
              </div>
            </div>
            <Link
              href="/super-admin/health"
              className="mt-2 inline-flex w-full items-center justify-center rounded-xl border border-[#E6DDD0] bg-[#FAF8F5] py-2 text-xs font-semibold hover:bg-[#F3EDE4]"
            >
              Open Infrastructure Health →
            </Link>
          </div>

          <div className="rounded-2xl border border-[#E6DDD0] bg-white p-5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#78716C]">
              Recent Platform Audit
            </h3>
            <div className="mt-3 space-y-2">
              {data.recent_platform_logs.length === 0 ? (
                <p className="text-xs text-[#78716C]">No platform events recorded yet.</p>
              ) : (
                data.recent_platform_logs.slice(0, 6).map((l) => (
                  <div key={l.id} className="flex items-center justify-between text-[11px]">
                    <span className="font-mono font-semibold text-[#0B1B3D]">{l.action}</span>
                    <span className="text-[#78716C]">{l.created_at.slice(0, 10)}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
