"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Plus, TicketPercent, Trash2 } from "lucide-react";

interface CouponRow {
  id: string;
  code: string;
  description: string | null;
  discount_type: "percent" | "flat" | "free_trial";
  discount_value: number;
  trial_days: number;
  max_uses: number | null;
  usage_count: number;
  is_active: boolean;
}

export default function SuperAdminCouponsPage() {
  const [coupons, setCoupons] = useState<CouponRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [code, setCode] = useState("");
  const [description, setDescription] = useState("");
  const [type, setType] = useState<"percent" | "flat" | "free_trial">("free_trial");
  const [value, setValue] = useState("50");
  const [days, setDays] = useState("14");
  const [maxUses, setMaxUses] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch("/api/super-admin/coupons", { cache: "no-store" });
      const j = (await r.json()) as { coupons?: CouponRow[] };
      setCoupons(j.coupons ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      const r = await fetch("/api/super-admin/coupons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: code.trim().toUpperCase(),
          description: description.trim() || null,
          discount_type: type,
          discount_value: type === "free_trial" ? 0 : Number(value || 0),
          trial_days: Number(days || 14),
          max_uses: maxUses ? Number(maxUses) : null,
        }),
      });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) {
        setErr(j.error || "Failed to create coupon.");
        return;
      }
      setCode("");
      setDescription("");
      setMaxUses("");
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(c: CouponRow) {
    await fetch(`/api/super-admin/coupons/${c.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_active: !c.is_active }),
    });
    await load();
  }

  async function removeCoupon(id: string) {
    await fetch(`/api/super-admin/coupons/${id}`, { method: "DELETE" });
    await load();
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-serif text-3xl font-semibold text-[#0B1B3D]">
          Platform Coupons &amp; Trial Codes
        </h1>
        <p className="text-xs text-[#78716C]">
          Create promo codes for new boutiques registering on /activate (discounts or free trials).
        </p>
      </div>

      <form
        onSubmit={handleCreate}
        className="grid gap-3 rounded-2xl border border-[#E6DDD0] bg-white p-4 text-xs md:grid-cols-6"
      >
        <input
          required
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder="CODE (e.g. DIWALI30)"
          className="min-h-[40px] rounded-xl border border-[#E6DDD0] px-3 font-mono uppercase"
        />
        <select
          value={type}
          onChange={(e) => setType(e.target.value as "percent" | "flat" | "free_trial")}
          className="min-h-[40px] rounded-xl border border-[#E6DDD0] bg-white px-3"
        >
          <option value="free_trial">Free Trial</option>
          <option value="percent">% Discount</option>
          <option value="flat">Flat ₹ Off</option>
        </select>
        <input
          type="number"
          disabled={type === "free_trial"}
          value={type === "free_trial" ? "0" : value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Value"
          className="min-h-[40px] rounded-xl border border-[#E6DDD0] px-3 font-mono disabled:opacity-40"
        />
        <input
          type="number"
          value={days}
          onChange={(e) => setDays(e.target.value)}
          placeholder="Days (14)"
          className="min-h-[40px] rounded-xl border border-[#E6DDD0] px-3 font-mono"
        />
        <input
          type="number"
          value={maxUses}
          onChange={(e) => setMaxUses(e.target.value)}
          placeholder="Max uses (opt)"
          className="min-h-[40px] rounded-xl border border-[#E6DDD0] px-3 font-mono"
        />
        <button
          type="submit"
          disabled={busy}
          className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-[#0B1B3D] px-4 font-bold text-white hover:bg-[#1E293B]"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
          Add Code
        </button>
        <input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Description (optional, e.g. 14-day founder trial)"
          className="min-h-[38px] rounded-xl border border-[#E6DDD0] px-3 md:col-span-6"
        />
        {err && <p className="text-rose-700 md:col-span-6">{err}</p>}
      </form>

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#78716C]">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading coupons...
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-[#E6DDD0] bg-white">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E6DDD0] bg-[#FAF8F5] text-[10px] uppercase tracking-wider text-[#78716C]">
              <tr>
                <th className="px-4 py-3">Code</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Offer</th>
                <th className="px-4 py-3">Usage</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6DDD0]/60">
              {coupons.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center gap-1.5 font-mono font-bold text-[#0B1B3D]">
                      <TicketPercent className="h-3.5 w-3.5 text-[#D97706]" />
                      {c.code}
                    </span>
                    {c.description && <p className="text-[10px] text-[#78716C]">{c.description}</p>}
                  </td>
                  <td className="px-4 py-3 uppercase font-semibold">{c.discount_type.replace("_", " ")}</td>
                  <td className="px-4 py-3 font-mono">
                    {c.discount_type === "free_trial"
                      ? `${c.trial_days}d free`
                      : c.discount_type === "percent"
                      ? `${c.discount_value}% off`
                      : `₹${c.discount_value} off`}
                  </td>
                  <td className="px-4 py-3 font-mono">
                    {c.usage_count}
                    {c.max_uses ? ` / ${c.max_uses}` : ""}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => void toggleActive(c)}
                      className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                        c.is_active
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                          : "border-slate-200 bg-slate-50 text-slate-500"
                      }`}
                    >
                      {c.is_active ? "Active" : "Paused"}
                    </button>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => void removeCoupon(c.id)}
                      className="rounded-lg p-1.5 text-[#78716C] hover:bg-rose-50 hover:text-rose-700"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
