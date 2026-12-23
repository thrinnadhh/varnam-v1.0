"use client";

import { useCallback, useEffect, useState } from "react";
import { extractApiError } from "@/lib/api/client";
import {
  Loader2,
  Search,
  Snowflake,
  PauseCircle,
  CheckCircle2,
  Clock,
  CreditCard,
  X,
} from "lucide-react";

interface TenantRow {
  shop_id: string;
  shop_code: string;
  name: string;
  city?: string | null;
  plan_code: string;
  plan_name: string;
  status: string;
  account_status?: string;
  payment_status?: string;
  expires_at: string;
  grace_until?: string | null;
  max_active_dresses: number;
  active_dresses_count: number;
  total_storage_bytes?: number;
  total_photos_count?: number;
  active_staff_count?: number;
}

const STATUS_BADGE: Record<string, string> = {
  active: "bg-emerald-50 text-emerald-700 border-emerald-200",
  trial: "bg-sky-50 text-sky-700 border-sky-200",
  grace_period: "bg-amber-50 text-amber-800 border-amber-200",
  on_hold: "bg-orange-50 text-orange-800 border-orange-200",
  frozen: "bg-rose-50 text-rose-700 border-rose-200",
  locked: "bg-rose-50 text-rose-700 border-rose-200",
  expired: "bg-rose-50 text-rose-700 border-rose-200",
};

export default function SuperAdminTenantsPage() {
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [cityFilter, setCityFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<TenantRow | null>(null);
  const [reason, setReason] = useState("");
  const [graceDays, setGraceDays] = useState(7);
  const [extendMonths, setExtendMonths] = useState(1);
  const [overrideImages, setOverrideImages] = useState("");
  const [overrideDresses, setOverrideDresses] = useState("");
  const [overrideCity, setOverrideCity] = useState("");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch("/api/super-admin/tenants", { cache: "no-store" });
      if (!r.ok) {
        const body = await r.json().catch(() => null);
        setFeedback(extractApiError(body, "Failed to load boutiques").message);
        return;
      }
      const j = (await r.json()) as { tenants?: TenantRow[] };
      setTenants(j.tenants ?? []);
    } catch {
      setFeedback("Network error while loading boutiques");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const cities = Array.from(
    new Set(tenants.map((t) => t.city).filter((c): c is string => Boolean(c)))
  ).sort();

  const filtered = tenants.filter((t) => {
    const effective = t.account_status || t.status;
    if (statusFilter === "expiring_soon") {
      const diff = (new Date(t.expires_at).getTime() - Date.now()) / 86400000;
      if (diff > 7) return false;
    } else if (statusFilter === "unpaid") {
      if (t.payment_status !== "unpaid" && t.payment_status !== "overdue") return false;
    } else if (statusFilter !== "all" && effective !== statusFilter) {
      return false;
    }
    if (cityFilter !== "all" && (t.city || "") !== cityFilter) return false;
    if (q.trim()) {
      const needle = q.trim().toLowerCase();
      if (
        !t.name.toLowerCase().includes(needle) &&
        !t.shop_code.toLowerCase().includes(needle) &&
        !(t.city || "").toLowerCase().includes(needle)
      ) {
        return false;
      }
    }
    return true;
  });

  async function runAction(action: string, extra?: Record<string, unknown>) {
    if (!selected) return;
    setBusy(true);
    setFeedback(null);
    try {
      const r = await fetch(`/api/super-admin/tenants/${selected.shop_id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, reason: reason || undefined, ...extra }),
      });
      const j = (await r.json()) as { error?: string };
      if (!r.ok) {
        setFeedback(j.error || "Action failed");
      } else {
        setFeedback(`Applied "${action}" cleanly & evicted Redis cache.`);
        setReason("");
        await load();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-serif text-3xl font-semibold text-[#0B1B3D]">Boutiques Directory</h1>
        <p className="text-xs text-[#78716C]">
          Filter by city, plan, expiry, or payment status. Manage grace periods, holds, freezes &amp; quotas.
        </p>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#E6DDD0] bg-white p-3 text-xs">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#78716C]" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search boutique name, code, or city..."
            className="min-h-[38px] w-full rounded-xl border border-[#E6DDD0] pl-9 pr-3"
          />
        </div>
        <select value={cityFilter} onChange={(e) => setCityFilter(e.target.value)} className="min-h-[38px] rounded-xl border border-[#E6DDD0] bg-white px-3">
          <option value="all">All Cities</option>
          {cities.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="min-h-[38px] rounded-xl border border-[#E6DDD0] bg-white px-3">
          <option value="all">All Statuses</option>
          <option value="active">Active</option>
          <option value="expiring_soon">Expiring Soon (7d)</option>
          <option value="unpaid">Unpaid / Overdue</option>
          <option value="grace_period">Grace Period</option>
          <option value="on_hold">On Hold</option>
          <option value="frozen">Frozen</option>
          <option value="expired">Expired</option>
        </select>
      </div>

      {/* Table */}
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-xs text-[#78716C]">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading boutiques...
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-[#E6DDD0] bg-white">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E6DDD0] bg-[#FAF8F5] text-[10px] uppercase tracking-wider text-[#78716C]">
              <tr>
                <th className="px-4 py-3">Boutique</th>
                <th className="px-4 py-3">City</th>
                <th className="px-4 py-3">Plan</th>
                <th className="px-4 py-3">Dresses</th>
                <th className="px-4 py-3">Expiry</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6DDD0]/60">
              {filtered.map((t) => {
                const effective = t.account_status || t.status;
                const pct = Math.min(100, Math.round((t.active_dresses_count / Math.max(1, t.max_active_dresses)) * 100));
                return (
                  <tr key={t.shop_id} className="hover:bg-[#FAF8F5]/60">
                    <td className="px-4 py-3">
                      <p className="font-bold text-[#0B1B3D]">{t.name}</p>
                      <p className="font-mono text-[10px] text-[#78716C]">{t.shop_code}</p>
                    </td>
                    <td className="px-4 py-3 text-[#78716C]">{t.city || "—"}</td>
                    <td className="px-4 py-3 font-semibold uppercase">{t.plan_name || t.plan_code}</td>
                    <td className="px-4 py-3">
                      <div className="w-28">
                        <div className="flex justify-between font-mono text-[10px]">
                          <span>{t.active_dresses_count}</span>
                          <span className="text-[#78716C]">{t.max_active_dresses}</span>
                        </div>
                        <div className="mt-1 h-1.5 rounded-full bg-[#E6DDD0]">
                          <div
                            className={`h-1.5 rounded-full ${pct > 85 ? "bg-[#C2410C]" : "bg-[#D97706]"}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono">{t.expires_at?.slice(0, 10) || "—"}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${STATUS_BADGE[effective] || STATUS_BADGE.active}`}>
                        {effective.replace("_", " ")}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setSelected(t);
                          setOverrideCity(t.city || "");
                          setOverrideImages("");
                          setOverrideDresses("");
                          setFeedback(null);
                        }}
                        className="rounded-xl bg-[#0B1B3D] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#1E293B]"
                      >
                        Manage
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Tenant Control Drawer */}
      {selected && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-xs">
          <div className="h-full w-full max-w-md overflow-y-auto bg-white p-6 shadow-2xl space-y-5 text-xs">
            <div className="flex items-start justify-between">
              <div>
                <p className="font-mono text-[10px] uppercase text-[#D97706] font-bold">{selected.shop_code}</p>
                <h2 className="font-serif text-2xl font-bold text-[#0B1B3D]">{selected.name}</h2>
              </div>
              <button type="button" onClick={() => setSelected(null)} className="rounded-lg p-1.5 hover:bg-neutral-100">
                <X className="h-5 w-5" />
              </button>
            </div>

            {feedback && (
              <div className="rounded-xl border border-[#D97706]/40 bg-[#FEF3C7] px-3 py-2 font-medium text-[#92400E]">
                {feedback}
              </div>
            )}

            <div>
              <label className="font-semibold text-[#78716C]">Reason / Admin Note</label>
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g., Pending renewal invoice #402"
                className="mt-1 min-h-[40px] w-full rounded-xl border border-[#E6DDD0] px-3"
              />
            </div>

            {/* 1-Click Lifecycle Controls */}
            <div className="grid grid-cols-3 gap-2">
              <button disabled={busy} onClick={() => void runAction("activate")} className="flex flex-col items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 p-3 font-bold text-emerald-800">
                <CheckCircle2 className="h-4 w-4" /> Activate
              </button>
              <button disabled={busy} onClick={() => void runAction("hold")} className="flex flex-col items-center gap-1 rounded-xl border border-orange-200 bg-orange-50 p-3 font-bold text-orange-800">
                <PauseCircle className="h-4 w-4" /> On Hold
              </button>
              <button disabled={busy} onClick={() => void runAction("freeze")} className="flex flex-col items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 p-3 font-bold text-rose-800">
                <Snowflake className="h-4 w-4" /> Freeze
              </button>
            </div>

            {/* Grace Period Extension */}
            <div className="rounded-2xl border border-[#E6DDD0] bg-[#FAF8F5] p-3.5 space-y-2">
              <p className="font-bold flex items-center gap-1.5 text-[#0B1B3D]">
                <Clock className="h-4 w-4 text-[#D97706]" /> Extend Grace Period
              </p>
              <div className="flex items-center gap-2">
                {[3, 7, 14].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setGraceDays(d)}
                    className={`rounded-lg px-2.5 py-1.5 font-mono font-bold ${
                      graceDays === d ? "bg-[#D97706] text-white" : "bg-white border border-[#E6DDD0]"
                    }`}
                  >
                    +{d}d
                  </button>
                ))}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runAction("extend_grace", { grace_days: graceDays })}
                  className="ml-auto rounded-xl bg-[#0B1B3D] px-3 py-1.5 font-bold text-white"
                >
                  Apply Grace
                </button>
              </div>
            </div>

            {/* Mark Paid & Renew */}
            <div className="rounded-2xl border border-[#E6DDD0] bg-[#FAF8F5] p-3.5 space-y-2">
              <p className="font-bold flex items-center gap-1.5 text-[#0B1B3D]">
                <CreditCard className="h-4 w-4 text-emerald-700" /> Mark Paid &amp; Renew
              </p>
              <div className="flex items-center gap-2">
                <select value={extendMonths} onChange={(e) => setExtendMonths(Number(e.target.value))} className="min-h-[36px] rounded-xl border border-[#E6DDD0] bg-white px-2.5">
                  <option value={1}>+1 Month</option>
                  <option value={3}>+3 Months</option>
                  <option value={6}>+6 Months</option>
                  <option value={12}>+12 Months</option>
                </select>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runAction("mark_paid", { extend_months: extendMonths })}
                  className="ml-auto rounded-xl bg-emerald-700 px-3 py-1.5 font-bold text-white"
                >
                  Mark Paid
                </button>
              </div>
            </div>

            {/* Quota & City Overrides */}
            <div className="rounded-2xl border border-[#E6DDD0] p-3.5 space-y-2.5">
              <p className="font-bold text-[#0B1B3D]">City &amp; Custom Quota Overrides</p>
              <input value={overrideCity} onChange={(e) => setOverrideCity(e.target.value)} placeholder="City (e.g. Hyderabad)" className="min-h-[38px] w-full rounded-xl border border-[#E6DDD0] px-3" />
              <div className="grid grid-cols-2 gap-2">
                <input type="number" value={overrideDresses} onChange={(e) => setOverrideDresses(e.target.value)} placeholder="Max Dresses" className="min-h-[38px] rounded-xl border border-[#E6DDD0] px-3 font-mono" />
                <input type="number" value={overrideImages} onChange={(e) => setOverrideImages(e.target.value)} placeholder="Max Images" className="min-h-[38px] rounded-xl border border-[#E6DDD0] px-3 font-mono" />
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runAction("update_overrides", {
                    city: overrideCity || undefined,
                    ...(overrideDresses ? { custom_max_active_dresses: Number(overrideDresses) } : {}),
                    ...(overrideImages ? { custom_max_images: Number(overrideImages) } : {}),
                  })
                }
                className="w-full rounded-xl bg-[#D97706] py-2 font-bold text-white"
              >
                Save Overrides
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
