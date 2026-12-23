"use client";

import { useCallback, useEffect, useState } from "react";
import { extractApiError } from "@/lib/api/client";
import { TicketPercent, Plus, Loader2, Trash2, CheckCircle2, AlertCircle, Power } from "lucide-react";
import { RouteGuard } from "@/components/rbac/RouteGuard";
import { formatInr } from "@/lib/billing-math";

interface CouponRow {
  id: string;
  code: string;
  description: string | null;
  discount_type: "flat" | "percent";
  discount_value: number;
  max_discount_cap: number | null;
  min_order_amount: number;
  valid_until: string | null;
  max_uses: number | null;
  usage_count: number;
  allow_stacking: boolean;
  is_active: boolean;
}

function CouponsInner() {
  const [coupons, setCoupons] = useState<CouponRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const [code, setCode] = useState("");
  const [description, setDescription] = useState("");
  const [discountType, setDiscountType] = useState<"flat" | "percent">("percent");
  const [discountValue, setDiscountValue] = useState("10");
  const [maxCap, setMaxCap] = useState("");
  const [minOrder, setMinOrder] = useState("0");
  const [validUntil, setValidUntil] = useState("");
  const [maxUses, setMaxUses] = useState("");
  const [allowStacking, setAllowStacking] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/coupons", { cache: "no-store" });
      const json = (await res.json()) as { coupons?: CouponRow[]; error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to load coupons");
      setCoupons(json.coupons ?? []);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to load coupons");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/coupons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: code.trim().toUpperCase(),
          description: description.trim() || null,
          discount_type: discountType,
          discount_value: Number(discountValue),
          max_discount_cap: maxCap ? Number(maxCap) : null,
          min_order_amount: Number(minOrder || 0),
          valid_until: validUntil ? `${validUntil}T23:59:59+05:30` : null,
          max_uses: maxUses ? Number(maxUses) : null,
          allow_stacking: allowStacking,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to create coupon");
      setCode("");
      setDescription("");
      setMaxCap("");
      setValidUntil("");
      setMaxUses("");
      setMsg("Coupon created and ready to use at Counter Billing!");
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to create coupon");
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(c: CouponRow) {
    setErr(null);
    try {
      const res = await fetch(`/api/admin/coupons/${c.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_active: !c.is_active }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setErr(extractApiError(body, "Failed to update coupon status").message);
        return;
      }
      await load();
    } catch {
      setErr("Network error while updating coupon");
    }
  }

  async function removeCoupon(c: CouponRow) {
    setErr(null);
    try {
      const res = await fetch(`/api/admin/coupons/${c.id}`, { method: "DELETE" });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setErr(extractApiError(body, "Failed to delete coupon").message);
        return;
      }
      await load();
    } catch {
      setErr("Network error while deleting coupon");
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-serif text-2xl font-semibold text-[#1C1917] flex items-center gap-2">
          <TicketPercent className="h-6 w-6 text-[#B45309]" />
          Coupon Codes
        </h1>
        <p className="text-xs text-[#78716C]">
          Create promo codes validated atomically at Counter Billing with exact post-coupon refund math.
        </p>
      </div>

      {err && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700">
          <AlertCircle className="h-4 w-4 shrink-0" /> {err}
        </div>
      )}
      {msg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" /> {msg}
        </div>
      )}

      <form onSubmit={handleCreate} className="rounded-2xl border border-[#E6DDD0] bg-white p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-bold text-[#1C1917]">
          <Plus className="h-4 w-4 text-[#B45309]" /> Create New Coupon
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
          <input
            type="text"
            required
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="Code (e.g. FESTIVE10)"
            className="min-h-[42px] rounded-xl border border-[#E6DDD0] px-3 font-mono font-bold uppercase"
          />
          <select
            value={discountType}
            onChange={(e) => setDiscountType(e.target.value as "flat" | "percent")}
            className="min-h-[42px] rounded-xl border border-[#E6DDD0] bg-white px-3"
          >
            <option value="percent">Percent (%)</option>
            <option value="flat">Flat (₹)</option>
          </select>
          <input
            type="number"
            required
            min="1"
            value={discountValue}
            onChange={(e) => setDiscountValue(e.target.value)}
            placeholder={discountType === "percent" ? "Discount %" : "Discount ₹"}
            className="min-h-[42px] rounded-xl border border-[#E6DDD0] px-3"
          />
          <input
            type="number"
            min="1"
            value={maxCap}
            onChange={(e) => setMaxCap(e.target.value)}
            placeholder="Max Cap ₹ (optional)"
            className="min-h-[42px] rounded-xl border border-[#E6DDD0] px-3"
          />
          <input
            type="number"
            min="0"
            value={minOrder}
            onChange={(e) => setMinOrder(e.target.value)}
            placeholder="Min Bill ₹"
            className="min-h-[42px] rounded-xl border border-[#E6DDD0] px-3"
          />
          <input
            type="date"
            value={validUntil}
            onChange={(e) => setValidUntil(e.target.value)}
            className="min-h-[42px] rounded-xl border border-[#E6DDD0] px-3"
          />
          <input
            type="number"
            min="1"
            value={maxUses}
            onChange={(e) => setMaxUses(e.target.value)}
            placeholder="Max Uses (optional)"
            className="min-h-[42px] rounded-xl border border-[#E6DDD0] px-3"
          />
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Description (optional)"
            className="min-h-[42px] rounded-xl border border-[#E6DDD0] px-3"
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2 text-xs text-[#1C1917]">
            <input
              type="checkbox"
              checked={allowStacking}
              onChange={(e) => setAllowStacking(e.target.checked)}
              className="h-4 w-4 accent-[#B45309]"
            />
            Allow stacking with manual counter discount
          </label>
          <button
            type="submit"
            disabled={busy}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#1C1917] px-5 text-xs font-semibold text-white disabled:opacity-60"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            Create Coupon
          </button>
        </div>
      </form>

      <div className="overflow-x-auto rounded-2xl border border-[#E6DDD0] bg-white">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#78716C]">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading coupons...
          </div>
        ) : coupons.length === 0 ? (
          <p className="py-12 text-center text-xs text-[#78716C]">No coupon codes created yet.</p>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E6DDD0] bg-[#FAF7F2] text-[11px] uppercase text-[#78716C]">
              <tr>
                <th className="px-4 py-3">Code</th>
                <th className="px-4 py-3">Discount</th>
                <th className="px-4 py-3">Min Bill</th>
                <th className="px-4 py-3">Usage</th>
                <th className="px-4 py-3">Expires</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6DDD0] tabular-nums">
              {coupons.map((c) => (
                <tr key={c.id} className={!c.is_active ? "opacity-60" : undefined}>
                  <td className="px-4 py-3">
                    <span className="rounded bg-amber-50 border border-amber-200 px-2 py-0.5 font-mono font-bold text-amber-950">
                      {c.code}
                    </span>
                    {c.description && <p className="mt-0.5 text-[10px] text-[#78716C]">{c.description}</p>}
                  </td>
                  <td className="px-4 py-3 font-semibold">
                    {c.discount_type === "percent"
                      ? `${c.discount_value}%${c.max_discount_cap ? ` (cap ${formatInr(c.max_discount_cap)})` : ""}`
                      : formatInr(c.discount_value)}
                  </td>
                  <td className="px-4 py-3">{formatInr(c.min_order_amount)}</td>
                  <td className="px-4 py-3 font-mono">
                    {c.usage_count} / {c.max_uses ?? "∞"}
                  </td>
                  <td className="px-4 py-3 font-mono text-[10px]">
                    {c.valid_until ? new Date(c.valid_until).toLocaleDateString("en-IN") : "Never"}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                        c.is_active ? "bg-emerald-50 text-emerald-800 border border-emerald-200" : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {c.is_active ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void toggleActive(c)}
                        className="rounded-lg border border-[#E6DDD0] p-1.5 hover:bg-[#FAF7F2]"
                        title={c.is_active ? "Deactivate" : "Activate"}
                      >
                        <Power className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void removeCoupon(c)}
                        className="rounded-lg border border-rose-200 p-1.5 text-rose-700 hover:bg-rose-50"
                        title="Delete / Deactivate"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export default function AdminCouponsPage() {
  return (
    <RouteGuard requiredPermission={["staff:manage_branch", "staff:manage_admins"]}>
      <CouponsInner />
    </RouteGuard>
  );
}
