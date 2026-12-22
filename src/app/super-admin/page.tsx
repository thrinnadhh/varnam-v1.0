"use client";

import { useCallback, useEffect, useState } from "react";
import { ShieldAlert, Loader2, Server, Plus, Power, Lock, Unlock, X } from "lucide-react";
import { formatInr } from "@/lib/billing-math";

interface TenantRow {
  id: string;
  shop_code: string;
  name: string;
  is_suspended: boolean;
  active_item_count: number;
  qr_tag_count: number;
  bills_30d: number;
  plan_code: string;
  plan_name: string;
  subscription_status: string;
  expires_at: string | null;
  days_remaining: number | null;
  lock_reason: string | null;
  effective_max_active_dresses: number;
}

interface PlanRow {
  code: string;
  name: string;
  price_inr_monthly: number;
  max_active_dresses: number;
  max_photos_per_dress: number;
  max_branches: number;
  max_staff: number;
}

interface SubEvent {
  id: string;
  event_type: string;
  from_plan: string | null;
  to_plan: string | null;
  payment_reference: string | null;
  notes: string | null;
  created_at: string;
}

interface HealthData {
  redis: { status: string; latency_ms: number | null };
  cron_flush_scans: { status: string; flushed: number; ran_at: string | null };
  r2: { bucket: string; status: string; media_base_url: string | null };
}

export default function SuperAdminPage() {
  const [tab, setTab] = useState<"tenants" | "plans">("tenants");
  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [health, setHealth] = useState<HealthData | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);

  const [managed, setManaged] = useState<TenantRow | null>(null);
  const [events, setEvents] = useState<SubEvent[]>([]);
  const [planCode, setPlanCode] = useState("starter");
  const [payRef, setPayRef] = useState("");
  const [lockReason, setLockReason] = useState("");

  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [ownerPass, setOwnerPass] = useState("");
  const [starterTags, setStarterTags] = useState("50");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [tRes, hRes, pRes] = await Promise.all([
        fetch("/api/super-admin/tenants", { cache: "no-store" }),
        fetch("/api/super-admin/health", { cache: "no-store" }),
        fetch("/api/super-admin/plans", { cache: "no-store" }),
      ]);
      if (tRes.status === 401 || tRes.status === 403) {
        setForbidden(true);
        return;
      }
      if (tRes.ok) setTenants(((await tRes.json()) as { tenants?: TenantRow[] }).tenants ?? []);
      if (hRes.ok) setHealth((await hRes.json()) as HealthData);
      if (pRes.ok) setPlans(((await pRes.json()) as { plans?: PlanRow[] }).plans ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function openManage(t: TenantRow) {
    setManaged(t);
    setPlanCode(t.plan_code);
    setLockReason(t.lock_reason || "");
    setPayRef("");
    const res = await fetch(`/api/super-admin/tenants/${t.id}/subscription-history`, { cache: "no-store" });
    if (res.ok) setEvents(((await res.json()) as { events?: SubEvent[] }).events ?? []);
  }

  async function patchSub(shopId: string, body: Record<string, unknown>, label: string) {
    const res = await fetch(`/api/super-admin/tenants/${shopId}/subscription`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const d = (await res.json()) as { error?: string };
    if (!res.ok) {
      setMsg(d.error || "Update failed");
      return;
    }
    setMsg(label);
    await load();
    if (managed && managed.id === shopId) {
      const hRes = await fetch(`/api/super-admin/tenants/${shopId}/subscription-history`, { cache: "no-store" });
      if (hRes.ok) setEvents(((await hRes.json()) as { events?: SubEvent[] }).events ?? []);
    }
  }

  async function toggleSuspend(t: TenantRow) {
    const res = await fetch(`/api/super-admin/tenants/${t.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_suspended: !t.is_suspended }),
    });
    if (res.ok) {
      setMsg(`${t.shop_code} ${!t.is_suspended ? "suspended" : "re-activated"}.`);
      await load();
    }
  }

  async function updatePlanPrice(p: PlanRow) {
    const next = prompt(`New monthly INR price for ${p.name}:`, String(p.price_inr_monthly));
    if (!next || Number.isNaN(Number(next))) return;
    const res = await fetch(`/api/super-admin/plans/${p.code}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ price_inr_monthly: Math.round(Number(next)) }),
    });
    if (res.ok) {
      setMsg(`Updated ${p.name} pricing.`);
      await load();
    }
  }

  async function provision(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/super-admin/tenants", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        shop_code: code.toUpperCase(),
        name,
        owner_email: ownerEmail,
        owner_password: ownerPass || undefined,
        starter_tag_count: Number(starterTags || 0),
      }),
    });
    const d = (await res.json()) as { error?: string };
    if (!res.ok) {
      setMsg(d.error || "Provision failed");
      return;
    }
    setCode("");
    setName("");
    setOwnerEmail("");
    setOwnerPass("");
    setMsg("New boutique provisioned with Starter trial!");
    await load();
  }

  if (forbidden) {
    return (
      <div className="mx-auto mt-16 max-w-md rounded-3xl border border-rose-200 bg-white p-8 text-center">
        <ShieldAlert className="mx-auto h-10 w-10 text-rose-600" />
        <h1 className="mt-3 text-lg font-bold">Platform Super Admin Only</h1>
        <p className="mt-1 text-xs text-neutral-600">
          Your account is not listed in <code>platform_admins</code>.
        </p>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-20 text-xs text-neutral-600">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading platform console...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {msg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
          {msg}
        </div>
      )}

      {/* Health */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-[#E6DDD0] bg-white p-4">
          <div className="flex items-center gap-2 text-xs font-bold uppercase text-neutral-500">
            <Server className="h-4 w-4 text-emerald-600" /> Upstash Redis
          </div>
          <p className="mt-1 text-lg font-bold capitalize">{health?.redis.status ?? "unknown"}</p>
          <p className="text-[11px] text-neutral-500">
            Latency: {health?.redis.latency_ms != null ? `${health.redis.latency_ms} ms` : "—"}
          </p>
        </div>
        <div className="rounded-2xl border border-[#E6DDD0] bg-white p-4">
          <p className="text-xs font-bold uppercase text-neutral-500">Last Cron Scan Flush</p>
          <p className="mt-1 text-lg font-bold capitalize">{health?.cron_flush_scans.status ?? "—"}</p>
          <p className="text-[11px] text-neutral-500">{health?.cron_flush_scans.ran_at || "No run recorded yet"}</p>
        </div>
        <div className="rounded-2xl border border-[#E6DDD0] bg-white p-4">
          <p className="text-xs font-bold uppercase text-neutral-500">Cloudflare R2</p>
          <p className="mt-1 text-lg font-bold">{health?.r2.bucket}</p>
          <p className="text-[11px] capitalize text-neutral-500">{health?.r2.status}</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="inline-flex rounded-xl border border-[#E6DDD0] bg-white p-1">
        {(["tenants", "plans"] as const).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`rounded-lg px-4 py-1.5 text-xs font-semibold capitalize ${
              tab === k ? "bg-[#1C1917] text-white" : "text-neutral-600"
            }`}
          >
            {k === "tenants" ? "Tenants & Subscriptions" : "Plans Catalog"}
          </button>
        ))}
      </div>

      {tab === "plans" ? (
        <div className="overflow-x-auto rounded-2xl border border-[#E6DDD0] bg-white">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F3EDE4] text-[11px] uppercase text-neutral-600">
              <tr>
                <th className="px-4 py-3">Plan</th>
                <th className="px-4 py-3">Price / Mo</th>
                <th className="px-4 py-3">Active Dresses</th>
                <th className="px-4 py-3">Photos / Dress</th>
                <th className="px-4 py-3">Branches</th>
                <th className="px-4 py-3">Staff Seats</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6DDD0]">
              {plans.map((p) => (
                <tr key={p.code}>
                  <td className="px-4 py-3 font-bold">{p.name} <span className="font-mono text-[10px] text-neutral-500">({p.code})</span></td>
                  <td className="px-4 py-3 tabular-nums">
                    <button type="button" onClick={() => void updatePlanPrice(p)} className="font-bold underline decoration-dotted hover:text-amber-700">
                      {formatInr(p.price_inr_monthly)}
                    </button>
                  </td>
                  <td className="px-4 py-3 tabular-nums">{p.max_active_dresses.toLocaleString("en-IN")}</td>
                  <td className="px-4 py-3 tabular-nums">{p.max_photos_per_dress}</td>
                  <td className="px-4 py-3 tabular-nums">{p.max_branches}</td>
                  <td className="px-4 py-3 tabular-nums">{p.max_staff}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          <form onSubmit={provision} className="rounded-2xl border border-[#E6DDD0] bg-white p-5 space-y-3">
            <h2 className="flex items-center gap-1.5 text-sm font-bold">
              <Plus className="h-4 w-4 text-amber-700" /> Provision New Boutique
            </h2>
            <div className="grid gap-3 sm:grid-cols-5">
              <input type="text" required placeholder="Code (3-5)" value={code} onChange={(e) => setCode(e.target.value)} className="rounded-xl border border-[#E6DDD0] px-3 py-2 text-xs uppercase" />
              <input type="text" required placeholder="Boutique Name" value={name} onChange={(e) => setName(e.target.value)} className="rounded-xl border border-[#E6DDD0] px-3 py-2 text-xs" />
              <input type="email" required placeholder="Owner Email" value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} className="rounded-xl border border-[#E6DDD0] px-3 py-2 text-xs" />
              <input type="password" placeholder="Owner Password" value={ownerPass} onChange={(e) => setOwnerPass(e.target.value)} className="rounded-xl border border-[#E6DDD0] px-3 py-2 text-xs" />
              <input type="number" min="0" max="200" placeholder="Starter Tags" value={starterTags} onChange={(e) => setStarterTags(e.target.value)} className="rounded-xl border border-[#E6DDD0] px-3 py-2 text-xs" />
            </div>
            <button type="submit" className="rounded-xl bg-[#1C1917] px-5 py-2 text-xs font-semibold text-white">
              Provision Shop
            </button>
          </form>

          <div className="overflow-x-auto rounded-2xl border border-[#E6DDD0] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F3EDE4] text-[11px] uppercase text-neutral-600">
                <tr>
                  <th className="px-4 py-2.5">Shop</th>
                  <th className="px-4 py-2.5">Plan</th>
                  <th className="px-4 py-2.5">Dress Quota</th>
                  <th className="px-4 py-2.5">Days Left</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6DDD0]">
                {tenants.map((t) => (
                  <tr key={t.id}>
                    <td className="px-4 py-3">
                      <p className="font-bold">{t.name}</p>
                      <p className="font-mono text-[10px] text-neutral-500">{t.shop_code}</p>
                    </td>
                    <td className="px-4 py-3 font-semibold uppercase text-[11px]">{t.plan_name}</td>
                    <td className="px-4 py-3 tabular-nums">{t.active_item_count} / {t.effective_max_active_dresses}</td>
                    <td className="px-4 py-3 tabular-nums">{t.days_remaining != null ? `${t.days_remaining}d` : "—"}</td>
                    <td className="px-4 py-3">
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                        t.subscription_status === "locked" || t.subscription_status === "expired"
                          ? "bg-rose-100 text-rose-700"
                          : "bg-emerald-100 text-emerald-700"
                      }`}>
                        {t.subscription_status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right space-x-2">
                      <button type="button" onClick={() => void openManage(t)} className="rounded-lg bg-[#1C1917] px-2.5 py-1 text-[11px] font-semibold text-white">
                        Manage Plan
                      </button>
                      <button type="button" onClick={() => void toggleSuspend(t)} className="inline-flex items-center gap-1 rounded-lg border border-[#E6DDD0] px-2.5 py-1 text-[11px] font-semibold hover:bg-neutral-50">
                        <Power className="h-3 w-3" /> {t.is_suspended ? "Resume" : "Suspend"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Manage Subscription Drawer */}
      {managed && (
        <div className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-[#E6DDD0] bg-white p-6 shadow-2xl overflow-y-auto space-y-4">
          <div className="flex items-start justify-between">
            <div>
              <p className="font-mono text-xs font-bold text-amber-700">{managed.shop_code}</p>
              <h2 className="text-lg font-bold">{managed.name}</h2>
            </div>
            <button type="button" onClick={() => setManaged(null)} className="rounded-full p-1.5 hover:bg-neutral-100">
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="space-y-2 rounded-2xl bg-[#FAF7F2] p-4 text-xs">
            <label className="font-semibold">Plan Tier</label>
            <select value={planCode} onChange={(e) => setPlanCode(e.target.value)} className="w-full rounded-xl border border-[#E6DDD0] bg-white px-3 py-2">
              {plans.map((p) => (
                <option key={p.code} value={p.code}>{p.name} — {formatInr(p.price_inr_monthly)}/mo ({p.max_active_dresses} dresses)</option>
              ))}
            </select>
            <input type="text" value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder="Payment Ref / UPI UTR (optional)" className="w-full rounded-xl border border-[#E6DDD0] bg-white px-3 py-2" />
            <button
              type="button"
              onClick={() => void patchSub(managed.id, { plan_code: planCode, status: "active", payment_reference: payRef || undefined }, `Updated ${managed.shop_code} to ${planCode}`)}
              className="w-full rounded-xl bg-[#1C1917] py-2 font-semibold text-white"
            >
              Apply Plan
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2 text-xs">
            {[30, 90, 365].map((days) => (
              <button
                key={days}
                type="button"
                onClick={() => void patchSub(managed.id, { extend_days: days, status: "active", payment_reference: payRef || undefined }, `Extended ${managed.shop_code} by +${days}d`)}
                className="rounded-xl border border-emerald-300 bg-emerald-50 py-2 font-bold text-emerald-800"
              >
                +{days === 365 ? "1 Yr" : `${days}d`}
              </button>
            ))}
          </div>

          <div className="space-y-2 rounded-2xl border border-rose-200 bg-rose-50/60 p-4 text-xs">
            <label className="font-semibold text-rose-900">Lock / Unlock Shop</label>
            <input type="text" value={lockReason} onChange={(e) => setLockReason(e.target.value)} placeholder="Reason for locking..." className="w-full rounded-xl border border-rose-200 bg-white px-3 py-2" />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void patchSub(managed.id, { status: "locked", lock_reason: lockReason || "Locked by Super Admin" }, `Locked ${managed.shop_code} & evicted Redis cache`)}
                className="flex flex-1 items-center justify-center gap-1 rounded-xl bg-rose-600 py-2 font-bold text-white"
              >
                <Lock className="h-3.5 w-3.5" /> Lock
              </button>
              <button
                type="button"
                onClick={() => void patchSub(managed.id, { status: "active" }, `Unlocked ${managed.shop_code} & evicted Redis cache`)}
                className="flex flex-1 items-center justify-center gap-1 rounded-xl bg-emerald-600 py-2 font-bold text-white"
              >
                <Unlock className="h-3.5 w-3.5" /> Unlock
              </button>
            </div>
          </div>

          <div>
            <p className="mb-2 text-[10px] font-bold uppercase text-neutral-500">Subscription Events</p>
            <div className="space-y-1.5 text-[11px]">
              {events.map((ev) => (
                <div key={ev.id} className="rounded-xl bg-[#FAF7F2] px-3 py-2">
                  <span className="font-mono font-bold">{ev.event_type}</span>
                  {ev.to_plan && <span className="ml-1.5 text-neutral-600">→ {ev.to_plan}</span>}
                  {ev.payment_reference && <p className="font-mono text-[10px] text-neutral-500">Ref: {ev.payment_reference}</p>}
                  {ev.notes && <p className="text-neutral-500">{ev.notes}</p>}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
