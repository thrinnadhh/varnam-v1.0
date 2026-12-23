"use client";

import { useCallback, useEffect, useState } from "react";
import { extractApiError } from "@/lib/api/client";
import { Loader2, Save, CheckCircle2, Package } from "lucide-react";

interface PlanRow {
  code: string;
  name: string;
  description: string | null;
  price_inr_monthly: number;
  annual_price_inr: number | null;
  max_active_dresses: number;
  max_images: number;
  max_photos_per_dress: number;
  max_branches: number;
  max_staff: number;
  is_active: boolean;
}

export default function SuperAdminPlansPage() {
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingCode, setSavingCode] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch("/api/super-admin/plans", { cache: "no-store" });
      if (!r.ok) {
        const body = await r.json().catch(() => null);
        setMsg(extractApiError(body, "Failed to load subscription plans").message);
        return;
      }
      const j = (await r.json()) as { plans?: PlanRow[] };
      setPlans(j.plans ?? []);
    } catch {
      setMsg("Network error while loading subscription plans");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function updateField(code: string, key: keyof PlanRow, val: number | boolean | string) {
    setPlans((prev) => prev.map((p) => (p.code === code ? { ...p, [key]: val } : p)));
    setMsg(null);
  }

  async function savePlan(plan: PlanRow) {
    setSavingCode(plan.code);
    setMsg(null);
    try {
      const r = await fetch(`/api/super-admin/plans/${encodeURIComponent(plan.code)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: plan.name,
          description: plan.description,
          price_inr_monthly: Number(plan.price_inr_monthly),
          annual_price_inr: plan.annual_price_inr != null ? Number(plan.annual_price_inr) : null,
          max_active_dresses: Number(plan.max_active_dresses),
          max_images: Number(plan.max_images),
          max_photos_per_dress: Number(plan.max_photos_per_dress),
          max_branches: Number(plan.max_branches),
          max_staff: Number(plan.max_staff),
          is_active: plan.is_active,
        }),
      });
      if (r.ok) {
        setMsg(`Saved "${plan.name}" package limits & pricing.`);
      } else {
        const body = await r.json().catch(() => null);
        setMsg(extractApiError(body, `Failed to save "${plan.name}"`).message);
      }
    } catch {
      setMsg(`Network error while saving "${plan.name}"`);
    } finally {
      setSavingCode(null);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-20 text-xs text-[#78716C]">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading subscription packages...
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-serif text-3xl font-semibold text-[#0B1B3D]">Packages &amp; Quotas</h1>
        <p className="text-xs text-[#78716C]">
          Configure total image upload quotas, max images per dress, dress caps, staff seats, and INR pricing.
        </p>
      </div>

      {msg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
          <CheckCircle2 className="h-4 w-4" /> {msg}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        {plans.map((p) => (
          <div key={p.code} className="rounded-2xl border border-[#E6DDD0] bg-white p-5 space-y-3 text-xs shadow-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Package className="h-4 w-4 text-[#D97706]" />
                <span className="font-serif text-xl font-bold text-[#0B1B3D]">{p.name}</span>
              </div>
              <span className="rounded-full bg-[#FAF8F5] px-2 py-0.5 font-mono text-[10px] font-bold uppercase">
                {p.code}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span className="font-semibold text-[#78716C]">Monthly (₹)</span>
                <input
                  type="number"
                  value={p.price_inr_monthly}
                  onChange={(e) => updateField(p.code, "price_inr_monthly", Number(e.target.value))}
                  className="min-h-[38px] w-full rounded-xl border border-[#E6DDD0] px-2.5 font-mono font-bold"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-[#78716C]">Annual (₹)</span>
                <input
                  type="number"
                  value={p.annual_price_inr ?? 0}
                  onChange={(e) => updateField(p.code, "annual_price_inr", Number(e.target.value))}
                  className="min-h-[38px] w-full rounded-xl border border-[#E6DDD0] px-2.5 font-mono font-bold"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-[#78716C]">Max Dresses</span>
                <input
                  type="number"
                  value={p.max_active_dresses}
                  onChange={(e) => updateField(p.code, "max_active_dresses", Number(e.target.value))}
                  className="min-h-[38px] w-full rounded-xl border border-[#E6DDD0] px-2.5 font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-[#78716C]">Max Total Images</span>
                <input
                  type="number"
                  value={p.max_images ?? 2400}
                  onChange={(e) => updateField(p.code, "max_images", Number(e.target.value))}
                  className="min-h-[38px] w-full rounded-xl border border-[#E6DDD0] px-2.5 font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-[#78716C]">Images / Dress</span>
                <input
                  type="number"
                  value={p.max_photos_per_dress}
                  onChange={(e) => updateField(p.code, "max_photos_per_dress", Number(e.target.value))}
                  className="min-h-[38px] w-full rounded-xl border border-[#E6DDD0] px-2.5 font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold text-[#78716C]">Max Staff Seats</span>
                <input
                  type="number"
                  value={p.max_staff}
                  onChange={(e) => updateField(p.code, "max_staff", Number(e.target.value))}
                  className="min-h-[38px] w-full rounded-xl border border-[#E6DDD0] px-2.5 font-mono"
                />
              </label>
            </div>

            <button
              type="button"
              disabled={savingCode === p.code}
              onClick={() => void savePlan(p)}
              className="mt-2 inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-[#D97706] text-xs font-bold text-white hover:bg-[#B45309] disabled:opacity-60"
            >
              {savingCode === p.code ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              Save {p.name}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
