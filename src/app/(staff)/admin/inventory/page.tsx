"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Plus, Sparkles, Archive } from "lucide-react";
import { RouteGuard } from "@/components/rbac/RouteGuard";
import { extractApiError } from "@/lib/api/client";
import { formatInr } from "@/lib/billing-math";
import { BulkPriceMathBar } from "@/components/intake/BulkPriceMathBar";
import {
  applyBulkPriceMath,
  validateBulkPriceSpec,
  type PriceMathOperator,
  type PriceRoundingMode,
} from "@/lib/pricing/bulk-math";

interface InventoryPayload {
  can_view_cost: boolean;
  analytics: {
    high_scans_low_sales?: Array<{
      variant_id: string;
      color_label: string;
      group_code: string;
      group_title: string;
      retail_price: number;
      scan_count: number;
      sold_count: number;
      available_count: number;
    }>;
    fast_movers?: Array<{
      variant_id: string;
      color_label: string;
      group_code: string;
      sold_count: number;
      available_count: number;
    }>;
    dead_stock?: Array<{
      item_id: string;
      color_label: string;
      group_code: string;
      size_code: string;
      age_days: number;
      bucket: string;
    }>;
  };
  variants: Array<{
    id: string;
    color_label: string;
    retail_price: number;
    cost_price?: number | null;
    is_archived?: boolean;
    dress_groups?: { group_code?: string; title?: string } | null;
    dress_items?: Array<{ id: string; status: string }>;
  }>;
  service_addons: Array<{ id: string; name: string; price: number; hsn_code: string; tax_rate: number }>;
}

function InventoryScansInner() {
  const [tab, setTab] = useState<"stock" | "scans" | "addons">("stock");
  const [data, setData] = useState<InventoryPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [addonName, setAddonName] = useState("");
  const [addonPrice, setAddonPrice] = useState("");

  // Bulk Price Math Bar state
  const [selectedVariantIds, setSelectedVariantIds] = useState<string[]>([]);
  const [mathOp, setMathOp] = useState<PriceMathOperator>("*");
  const [mathOperand, setMathOperand] = useState("");
  const [mathRounding, setMathRounding] = useState<PriceRoundingMode>("nearest_1");
  const [bulkBusy, setBulkBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/inventory/analytics", { cache: "no-store" });
      if (res.ok) {
        setData((await res.json()) as InventoryPayload);
      } else {
        const body = await res.json().catch(() => null);
        setError(extractApiError(body, "Failed to load inventory analytics").message);
      }
    } catch {
      setError("Network error while loading inventory analytics");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function updatePrice(variantId: string, retail_price: number) {
    setError(null);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/inventory/bulk-price", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updates: [{ variant_id: variantId, retail_price }] }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(extractApiError(body, "Failed to update price").message);
        return;
      }
      setMsg("Price updated & logged to Audit Log.");
      await load();
    } catch {
      setError("Network error while updating price");
    }
  }

  async function archiveVariant(variantId: string) {
    setError(null);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/inventory/bulk-price", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updates: [{ variant_id: variantId, is_archived: true }] }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(extractApiError(body, "Failed to archive variant").message);
        return;
      }
      setMsg("Variant archived.");
      await load();
    } catch {
      setError("Network error while archiving variant");
    }
  }

  async function addAddon(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/inventory/bulk-price", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: addonName.trim(), price: Number(addonPrice || 0) }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(extractApiError(body, "Failed to save service add-on").message);
        return;
      }
      setAddonName("");
      setAddonPrice("");
      setMsg("Service add-on saved.");
      await load();
    } catch {
      setError("Network error while saving service add-on");
    }
  }

  async function applyBulkPriceUpdate() {
    const variants = data?.variants ?? [];
    const selectedItemIds = variants
      .filter((v) => selectedVariantIds.includes(v.id))
      .flatMap((v) => (v.dress_items ?? []).map((it) => it.id));

    if (selectedItemIds.length === 0) {
      setError("Selected variants have no dress items to update.");
      return;
    }

    setBulkBusy(true);
    setError(null);
    setMsg(null);
    try {
      const res = await fetch("/api/intake/products-table/bulk-price", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          itemIds: selectedItemIds.slice(0, 500),
          operator: mathOp,
          operand: Number(mathOperand),
          rounding: mathRounding,
          targetField: "selling_price",
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        updated_count?: number;
        approval_status?: string;
        error?: unknown;
      } | null;
      if (!res.ok) {
        setError(extractApiError(body, "Bulk price update failed").message);
        return;
      }
      setMsg(
        `Updated ${body?.updated_count ?? 0} variant(s) (${body?.approval_status === "pending_approval" ? "sent to Approvals" : "Approved"}).`
      );
      setSelectedVariantIds([]);
      setMathOperand("");
      await load();
    } catch {
      setError("Network error during bulk price update.");
    } finally {
      setBulkBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-serif text-2xl font-semibold text-[var(--ink)]">Inventory &amp; Scans</h1>
        <p className="text-xs text-[var(--muted)]">
          Bulk pricing, Scan-to-Sale intelligence, dead stock aging &amp; non-QR service add-ons.
        </p>
      </div>
      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700">
          {error}
        </div>
      )}

      <div className="inline-flex rounded-xl border border-[var(--line)] bg-white p-1">
        {(
          [
            ["stock", "All Stock & Pricing"],
            ["scans", "Scan-to-Sale Intelligence"],
            ["addons", "Service Add-ons"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              tab === key ? "bg-[var(--ink)] text-white" : "text-[var(--muted)]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {msg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
          {msg}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-xs text-[var(--muted)]">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading inventory analytics...
        </div>
      ) : tab === "stock" ? (
        <div className="space-y-3">
          <div className="overflow-x-auto rounded-2xl border border-[var(--line)] bg-white">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--bg)] text-[11px] uppercase text-[var(--muted)]">
                <tr>
                  <th className="w-10 px-3 py-2.5">
                    <input
                      type="checkbox"
                      aria-label="Select all variants"
                      checked={
                        (data?.variants ?? []).length > 0 &&
                        selectedVariantIds.length === (data?.variants ?? []).length
                      }
                      onChange={(e) =>
                        setSelectedVariantIds(
                          e.target.checked ? (data?.variants ?? []).map((v) => v.id) : []
                        )
                      }
                      className="h-4 w-4 accent-[#1B2A4A]"
                    />
                  </th>
                  <th className="px-4 py-2.5">Variant</th>
                  <th className="px-4 py-2.5">Stock</th>
                  <th className="px-4 py-2.5">Sale Price</th>
                  {data?.can_view_cost && <th className="px-4 py-2.5">Cost Price</th>}
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {(data?.variants ?? []).map((v) => {
                  const avail = (v.dress_items ?? []).filter((i) => i.status === "available").length;
                  const checked = selectedVariantIds.includes(v.id);
                  const operandNum = Number(mathOperand);
                  const showPreview =
                    checked &&
                    mathOperand.trim() !== "" &&
                    validateBulkPriceSpec({ operator: mathOp, operand: operandNum, rounding: mathRounding }) === null;
                  const preview = showPreview
                    ? applyBulkPriceMath(Number(v.retail_price), {
                        operator: mathOp,
                        operand: operandNum,
                        rounding: mathRounding,
                      })
                    : null;
                  return (
                    <tr key={v.id} className={v.is_archived ? "opacity-50" : undefined}>
                      <td className="px-3 py-2.5">
                        <input
                          type="checkbox"
                          aria-label={`Select ${v.color_label}`}
                          checked={checked}
                          onChange={() =>
                            setSelectedVariantIds((prev) =>
                              prev.includes(v.id) ? prev.filter((x) => x !== v.id) : [...prev, v.id]
                            )
                          }
                          className="h-4 w-4 accent-[#1B2A4A]"
                        />
                      </td>
                      <td className="px-4 py-2.5">
                        <p className="font-semibold">{v.color_label}</p>
                        <p className="font-mono text-[10px] text-[var(--muted)]">{v.dress_groups?.group_code}</p>
                      </td>
                      <td className="px-4 py-2.5 tabular-nums">{avail} avail</td>
                      <td className="px-4 py-2.5 tabular-nums font-semibold">
                        <button
                          type="button"
                          onClick={() => {
                            const next = prompt(`New sale price for ${v.color_label}:`, String(v.retail_price));
                            if (next && Number(next) >= 0) void updatePrice(v.id, Number(next));
                          }}
                          className="underline decoration-dotted hover:text-[var(--accent)]"
                        >
                          {formatInr(v.retail_price)}
                        </button>
                        {preview && (
                          <span
                            className={`ml-2 font-mono text-[11px] ${
                              preview.ok ? "text-[#1F6E58]" : "text-[#C84B31]"
                            }`}
                          >
                            → {preview.ok && preview.value !== null ? formatInr(preview.value) : "Invalid"}
                          </span>
                        )}
                      </td>
                      {data?.can_view_cost && (
                        <td className="px-4 py-2.5 tabular-nums text-[var(--muted)]">
                          {v.cost_price != null ? formatInr(v.cost_price) : "—"}
                        </td>
                      )}
                      <td className="px-4 py-2.5 text-right">
                        {!v.is_archived && (
                          <button
                            type="button"
                            onClick={() => void archiveVariant(v.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] px-2 py-1 text-[11px] text-[var(--muted)] hover:text-rose-700"
                          >
                            <Archive className="h-3 w-3" /> Archive
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <BulkPriceMathBar
            selectedCount={selectedVariantIds.length}
            unitLabel="products"
            mode="table"
            operator={mathOp}
            operand={mathOperand}
            rounding={mathRounding}
            busy={bulkBusy}
            invalidCount={
              mathOperand.trim() !== ""
                ? (data?.variants ?? [])
                    .filter((v) => selectedVariantIds.includes(v.id))
                    .filter(
                      (v) =>
                        !applyBulkPriceMath(Number(v.retail_price), {
                          operator: mathOp,
                          operand: Number(mathOperand),
                          rounding: mathRounding,
                        }).ok
                    ).length
                : 0
            }
            error={
              mathOperand.trim() !== ""
                ? validateBulkPriceSpec({
                    operator: mathOp,
                    operand: Number(mathOperand),
                    rounding: mathRounding,
                  })
                : null
            }
            onOperatorChange={setMathOp}
            onOperandChange={setMathOperand}
            onRoundingChange={setMathRounding}
            onSelectAll={() => setSelectedVariantIds((data?.variants ?? []).map((v) => v.id))}
            onClearSelection={() => setSelectedVariantIds([])}
            onReset={() => setMathOperand("")}
            onApply={() => void applyBulkPriceUpdate()}
          />
        </div>
      ) : tab === "scans" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-2xl border border-[var(--line)] bg-white p-4">
            <h2 className="flex items-center gap-1.5 text-xs font-bold uppercase">
              <Sparkles className="h-4 w-4 text-amber-500" />
              High Scans, Low Sales
            </h2>
            <div className="mt-3 space-y-2 text-xs">
              {(data?.analytics.high_scans_low_sales ?? []).length === 0 ? (
                <p className="text-[var(--muted)]">No scan data flushed yet.</p>
              ) : (
                data!.analytics.high_scans_low_sales!.map((x) => (
                  <div key={x.variant_id} className="flex items-center justify-between rounded-xl bg-[var(--bg)] p-2.5">
                    <div>
                      <p className="font-semibold">{x.color_label}</p>
                      <p className="font-mono text-[10px] text-[var(--muted)]">{x.group_code}</p>
                    </div>
                    <div className="text-right tabular-nums">
                      <p className="font-bold">{x.scan_count} scans</p>
                      <p className="text-[10px] text-[var(--muted)]">{x.sold_count} sold · {x.available_count} left</p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-[var(--line)] bg-white p-4">
            <h2 className="text-xs font-bold uppercase">Dead Stock Aging (30 / 60 / 90+ days)</h2>
            <div className="mt-3 space-y-2 text-xs">
              {(data?.analytics.dead_stock ?? []).length === 0 ? (
                <p className="text-[var(--muted)]">No aging unsold pieces.</p>
              ) : (
                data!.analytics.dead_stock!.slice(0, 15).map((d) => (
                  <div key={d.item_id} className="flex items-center justify-between rounded-xl bg-[var(--bg)] p-2.5">
                    <span>{d.group_code} · {d.color_label} ({d.size_code})</span>
                    <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-bold tabular-nums">
                      {d.age_days}d ({d.bucket})
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <form onSubmit={addAddon} className="flex flex-wrap gap-2 rounded-2xl border border-[var(--line)] bg-white p-4">
            <input
              type="text"
              required
              placeholder="Service name (e.g. Falls / Pico)"
              value={addonName}
              onChange={(e) => setAddonName(e.target.value)}
              className="min-h-[42px] flex-1 rounded-xl border border-[var(--line)] px-3 text-xs"
            />
            <input
              type="number"
              required
              min="0"
              placeholder="Price ₹"
              value={addonPrice}
              onChange={(e) => setAddonPrice(e.target.value)}
              className="min-h-[42px] w-32 rounded-xl border border-[var(--line)] px-3 text-xs"
            />
            <button type="submit" className="inline-flex min-h-[42px] items-center gap-1 rounded-xl bg-[var(--ink)] px-4 text-xs font-semibold text-white">
              <Plus className="h-4 w-4" /> Add Service
            </button>
          </form>

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {(data?.service_addons ?? []).map((a) => (
              <div key={a.id} className="flex items-center justify-between rounded-2xl border border-[var(--line)] bg-white p-3.5 text-xs">
                <div>
                  <p className="font-semibold">{a.name}</p>
                  <p className="font-mono text-[10px] text-[var(--muted)]">HSN {a.hsn_code}</p>
                </div>
                <span className="font-bold tabular-nums">{formatInr(a.price)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default function AdminInventoryPage() {
  return (
    <RouteGuard requiredPermission="reports:branch_kpi">
      <InventoryScansInner />
    </RouteGuard>
  );
}
