"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowUpRight, Loader2, PackageOpen } from "lucide-react";
import { extractApiError } from "@/lib/api/client";

interface LowStockVariant {
  id?: string;
  variant_id?: string;
  group_code?: string;
  group_title?: string;
  color_label?: string;
  available_count?: number;
  low_stock_threshold?: number;
}

interface LowStockResponse {
  low_stock?: LowStockVariant[];
  variants?: LowStockVariant[];
  dead_stock_count?: number;
  dead_stock_days?: number;
}

export function LowStockPanel({ compact = false }: { compact?: boolean }) {
  const [variants, setVariants] = useState<LowStockVariant[]>([]);
  const [deadStockCount, setDeadStockCount] = useState(0);
  const [deadStockDays, setDeadStockDays] = useState(60);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/inventory/low-stock", { cache: "no-store" });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(extractApiError(body, "Failed to load low-stock alerts").message);
        return;
      }
      const d = (await res.json()) as LowStockResponse;
      setVariants(d.low_stock ?? d.variants ?? []);
      setDeadStockCount(Number(d.dead_stock_count ?? 0));
      setDeadStockDays(Number(d.dead_stock_days ?? 60));
    } catch {
      setError("Network error while loading low-stock alerts");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const shown = compact ? variants.slice(0, 6) : variants;

  return (
    <div className="rounded-2xl border border-[var(--line)] bg-white p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <PackageOpen className="h-4 w-4 text-amber-600" />
          <h2 className="text-xs font-bold uppercase tracking-wide text-[var(--ink)]">
            Low-Stock Alerts ({variants.length})
          </h2>
          {deadStockCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[10px] font-bold text-rose-700 tabular-nums">
              <AlertTriangle className="h-3 w-3" />
              {deadStockCount} Dead Stock (&gt;{deadStockDays}d)
            </span>
          )}
        </div>
        <Link
          href="/admin/inventory"
          className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#B45309] hover:underline"
        >
          Manage Inventory <ArrowUpRight className="h-3 w-3" />
        </Link>
      </div>

      {error && (
        <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          {error}
        </p>
      )}

      {loading ? (
        <div className="flex items-center gap-2 py-4 text-xs text-[var(--muted)]">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Checking stock levels...
        </div>
      ) : variants.length === 0 ? (
        <p className="text-xs text-[var(--muted)]">
          All approved variants are above their low-stock threshold.
          {deadStockCount === 0 ? ` No dead stock older than ${deadStockDays} days.` : ""}
        </p>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((v, idx) => {
            const avail = Number(v.available_count ?? 0);
            const thresh = Number(v.low_stock_threshold ?? 0);
            const outOfStock = avail === 0;
            return (
              <div
                key={v.variant_id ?? v.id ?? idx}
                className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                  outOfStock
                    ? "border-rose-200 bg-rose-50/70"
                    : "border-amber-200 bg-amber-50/60"
                }`}
              >
                <div className="min-w-0">
                  <p className="truncate font-semibold text-[var(--ink)]">
                    {v.group_title || v.color_label || "Variant"}
                  </p>
                  <p className="truncate font-mono text-[10px] text-[var(--muted)]">
                    {[v.group_code, v.color_label].filter(Boolean).join(" · ") || "—"}
                  </p>
                </div>
                <div className="shrink-0 text-right tabular-nums">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                      outOfStock ? "bg-rose-600 text-white" : "bg-amber-600 text-white"
                    }`}
                  >
                    {avail} left
                  </span>
                  <p className="mt-0.5 text-[9px] text-[var(--muted)]">min {thresh}</p>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
