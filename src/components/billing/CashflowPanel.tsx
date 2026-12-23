"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Download, Loader2, RefreshCcw, ArrowUpRight, Calculator } from "lucide-react";
import { formatInr } from "@/lib/billing-math";
import { EodCashDrawerModal } from "@/components/billing/EodCashDrawerModal";

interface CashflowResponse {
  range: { period: string; from: string; to: string; bucket_by: string };
  summary: {
    gross_total: number;
    gross_cash: number;
    gross_upi: number;
    refunds_total: number;
    refunds_cash: number;
    refunds_upi: number;
    refunds_store_credit: number;
    net_cash_flow: number;
    net_cash: number;
    net_upi: number;
    total_transactions: number;
    returns_count: number;
    total_discounts_given: number;
  };
  periods: Array<{
    period: string;
    bills: number;
    cash_in: number;
    upi_in: number;
    refunds: number;
    net_flow: number;
  }>;
  ledger: Array<{
    id: string;
    type: "sale" | "return";
    transaction_id: string;
    public_token: string | null;
    timestamp: string;
    customer: string;
    items_count: number;
    payment_mode: string;
    cash_amount: number;
    upi_amount: number;
    discount_amount: number;
    net_total: number;
    status: string;
  }>;
}

const MODE_LABELS: Record<string, string> = {
  upi: "UPI",
  cash: "Cash",
  upi_cash: "UPI + Cash",
  card: "Card",
  store_credit: "Store Credit",
  mixed: "Mixed",
};

export function CashflowPanel() {
  const [period, setPeriod] = useState<"weekly" | "monthly" | "quarterly" | "annually" | "custom">("weekly");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [paymentMode, setPaymentMode] = useState<"all" | "cash" | "upi" | "upi_cash">("all");
  const [tableView, setTableView] = useState<"ledger" | "periods">("ledger");
  const [showEodModal, setShowEodModal] = useState(false);

  const [data, setData] = useState<CashflowResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const buildQs = useCallback(() => {
    const sp = new URLSearchParams();
    sp.set("period", period);
    if (period === "custom" && fromDate && toDate) {
      sp.set("from", fromDate);
      sp.set("to", toDate);
    }
    if (paymentMode !== "all") sp.set("payment_mode", paymentMode);
    return sp.toString();
  }, [period, fromDate, toDate, paymentMode]);

  const load = useCallback(async () => {
    if (period === "custom" && (!fromDate || !toDate)) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/billing/cashflow?${buildQs()}`, { cache: "no-store" });
      const json = (await res.json()) as Partial<CashflowResponse> & { error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to load cash flow");
      setData(json as CashflowResponse);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load cash flow");
    } finally {
      setLoading(false);
    }
  }, [buildQs, period, fromDate, toDate]);

  useEffect(() => {
    void load();
  }, [load]);

  function handleExport() {
    window.open(`/api/billing/cashflow/export?${buildQs()}`, "_blank", "noopener");
  }

  return (
    <div className="space-y-4">
      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#E6DDD0] bg-white p-3">
        <div className="inline-flex flex-wrap rounded-xl bg-[#FAF7F2] p-1 border border-[#E6DDD0]">
          {(
            [
              ["weekly", "Weekly"],
              ["monthly", "Monthly"],
              ["quarterly", "Quarterly"],
              ["annually", "Annually"],
              ["custom", "Calendar"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setPeriod(key)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                period === key ? "bg-[#1C1917] text-white" : "text-[#78716C] hover:text-[#1C1917]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {period === "custom" && (
          <div className="flex items-center gap-1.5">
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="min-h-[36px] rounded-xl border border-[#E6DDD0] px-2.5 text-xs"
            />
            <span className="text-xs text-[#78716C]">→</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="min-h-[36px] rounded-xl border border-[#E6DDD0] px-2.5 text-xs"
            />
          </div>
        )}

        <select
          value={paymentMode}
          onChange={(e) => setPaymentMode(e.target.value as typeof paymentMode)}
          className="min-h-[36px] rounded-xl border border-[#E6DDD0] bg-white px-3 text-xs font-medium"
        >
          <option value="all">All Modes</option>
          <option value="upi">UPI Only</option>
          <option value="cash">Cash Only</option>
          <option value="upi_cash">UPI + Cash</option>
        </select>

        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowEodModal(true)}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[#0B1B3D] px-3 text-xs font-bold text-white hover:bg-[#1E293B]"
          >
            <Calculator className="h-3.5 w-3.5" />
            Close Cash Drawer
          </button>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[#E6DDD0] bg-[#FAF7F2]"
          >
            <RefreshCcw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[#1C1917] px-3.5 text-xs font-semibold text-white"
          >
            <Download className="h-3.5 w-3.5" /> Export CSV
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700">
          {error}
        </div>
      )}

      {/* 4 Summary KPIs */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-[#E6DDD0] bg-white p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#78716C]">
            Net Cash Flow
          </p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-[#1C1917]">
            {formatInr(data?.summary.net_cash_flow ?? 0)}
          </p>
          <p className="mt-1 text-[11px] text-[#78716C] tabular-nums">
            Gross {formatInr(data?.summary.gross_total ?? 0)} − Refunds {formatInr(data?.summary.refunds_total ?? 0)}
          </p>
        </div>

        <div className="rounded-2xl border border-amber-200 bg-[#FFFBEB] p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-900">
            Cash Inflow (Net)
          </p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-amber-950">
            {formatInr(data?.summary.net_cash ?? 0)}
          </p>
          <p className="mt-1 text-[11px] text-amber-800 tabular-nums">
            Refunded: {formatInr(data?.summary.refunds_cash ?? 0)}
          </p>
        </div>

        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-900">
            UPI Inflow (Net)
          </p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-emerald-950">
            {formatInr(data?.summary.net_upi ?? 0)}
          </p>
          <p className="mt-1 text-[11px] text-emerald-800 tabular-nums">
            Refunded: {formatInr(data?.summary.refunds_upi ?? 0)}
          </p>
        </div>

        <div className="rounded-2xl border border-[#E6DDD0] bg-white p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#78716C]">
            Bills &amp; Returns
          </p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-[#1C1917]">
            {data?.summary.total_transactions ?? 0}{" "}
            <span className="text-sm font-semibold text-rose-700">
              / {data?.summary.returns_count ?? 0} ret
            </span>
          </p>
          <p className="mt-1 text-[11px] text-[#78716C] tabular-nums">
            Discounts: {formatInr(data?.summary.total_discounts_given ?? 0)}
          </p>
        </div>
      </div>

      {/* Table Toggle */}
      <div className="flex items-center justify-between">
        <div className="inline-flex rounded-xl border border-[#E6DDD0] bg-white p-1">
          <button
            type="button"
            onClick={() => setTableView("ledger")}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
              tableView === "ledger" ? "bg-[#1C1917] text-white" : "text-[#78716C]"
            }`}
          >
            Transaction Ledger ({data?.ledger.length ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setTableView("periods")}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
              tableView === "periods" ? "bg-[#1C1917] text-white" : "text-[#78716C]"
            }`}
          >
            Period Summary ({data?.periods.length ?? 0})
          </button>
        </div>
        {data && (
          <span className="font-mono text-[11px] text-[#78716C]">
            IST: {data.range.from} → {data.range.to}
          </span>
        )}
      </div>

      {/* Tables */}
      <div className="overflow-x-auto rounded-2xl border border-[#E6DDD0] bg-white">
        {loading && !data ? (
          <div className="flex items-center justify-center gap-2 py-14 text-xs text-[#78716C]">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading cash flow...
          </div>
        ) : tableView === "periods" ? (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E6DDD0] bg-[#FAF7F2] text-[11px] uppercase text-[#78716C]">
              <tr>
                <th className="px-4 py-3">Period</th>
                <th className="px-4 py-3 text-right">Bills</th>
                <th className="px-4 py-3 text-right">Cash In</th>
                <th className="px-4 py-3 text-right">UPI In</th>
                <th className="px-4 py-3 text-right">Refunds</th>
                <th className="px-4 py-3 text-right">Net Flow</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6DDD0] tabular-nums">
              {(data?.periods ?? []).length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-[#78716C]">
                    No transactions in this range.
                  </td>
                </tr>
              ) : (
                data!.periods.map((p) => (
                  <tr key={p.period}>
                    <td className="px-4 py-2.5 font-mono font-semibold">{p.period}</td>
                    <td className="px-4 py-2.5 text-right">{p.bills}</td>
                    <td className="px-4 py-2.5 text-right text-amber-900">{formatInr(p.cash_in)}</td>
                    <td className="px-4 py-2.5 text-right text-emerald-800">{formatInr(p.upi_in)}</td>
                    <td className="px-4 py-2.5 text-right text-rose-700">{formatInr(p.refunds)}</td>
                    <td className="px-4 py-2.5 text-right font-bold">{formatInr(p.net_flow)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E6DDD0] bg-[#FAF7F2] text-[11px] uppercase text-[#78716C]">
              <tr>
                <th className="px-4 py-3">Transaction ID</th>
                <th className="px-4 py-3">Time (IST)</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Mode</th>
                <th className="px-4 py-3 text-right">Cash ₹</th>
                <th className="px-4 py-3 text-right">UPI ₹</th>
                <th className="px-4 py-3 text-right">Total ₹</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6DDD0] tabular-nums">
              {(data?.ledger ?? []).length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-[#78716C]">
                    No transactions in this range.
                  </td>
                </tr>
              ) : (
                data!.ledger.map((row) => (
                  <tr key={`${row.type}-${row.id}`} className={row.type === "return" ? "bg-rose-50/30" : undefined}>
                    <td className="px-4 py-2.5 font-mono font-bold">
                      {row.public_token ? (
                        <Link
                          href={`/r/${row.public_token}`}
                          target="_blank"
                          className="inline-flex items-center gap-1 text-[#B45309] hover:underline"
                        >
                          {row.transaction_id} <ArrowUpRight className="h-3 w-3" />
                        </Link>
                      ) : (
                        row.transaction_id
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[10px] text-[#78716C]">
                      {new Date(row.timestamp).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}
                    </td>
                    <td className="px-4 py-2.5">{row.customer}</td>
                    <td className="px-4 py-2.5">
                      <span className="rounded-full border border-[#E6DDD0] bg-[#F3EDE4] px-2 py-0.5 text-[10px] font-semibold">
                        {MODE_LABELS[row.payment_mode] ?? row.payment_mode}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right">{row.cash_amount !== 0 ? formatInr(row.cash_amount) : "—"}</td>
                    <td className="px-4 py-2.5 text-right">{row.upi_amount !== 0 ? formatInr(row.upi_amount) : "—"}</td>
                    <td className={`px-4 py-2.5 text-right font-bold ${row.net_total < 0 ? "text-rose-700" : "text-[#1C1917]"}`}>
                      {formatInr(row.net_total)}
                    </td>
                    <td className="px-4 py-2.5 capitalize text-[11px]">{row.status.replace("_", " ")}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>
      <EodCashDrawerModal open={showEodModal} onClose={() => setShowEodModal(false)} />
    </div>
  );
}
