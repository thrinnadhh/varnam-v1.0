"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCcw, ScrollText, TrendingUp } from "lucide-react";
import { formatInr } from "@/lib/billing-math";

interface LeaderboardRow {
  user_id: string;
  full_name: string;
  staff_code: string | null;
  role: string;
  date_of_joining?: string | null;
  phone?: string | null;
  bills_count: number;
  items_sold_count: number;
  gross_sales: number;
  net_sales: number;
  returns_count: number;
  pictures_uploaded: number;
  items_tagged: number;
  pending_approvals_count: number;
}

export function SalespersonPerformancePanel({
  onViewLogs,
}: {
  onViewLogs?: (userId: string) => void;
}) {
  const [period, setPeriod] = useState<"weekly" | "monthly" | "quarterly" | "semi_annual" | "annually" | "custom">("monthly");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [rows, setRows] = useState<LeaderboardRow[]>([]);
  const [rangeLabel, setRangeLabel] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (period === "custom" && (!fromDate || !toDate)) return;
    setLoading(true);
    try {
      const sp = new URLSearchParams({ period });
      if (period === "custom") {
        sp.set("from", fromDate);
        sp.set("to", toDate);
      }
      const res = await fetch(`/api/admin/salespersons/performance?${sp.toString()}`, {
        cache: "no-store",
      });
      if (res.ok) {
        const json = (await res.json()) as {
          rows?: LeaderboardRow[];
          range?: { from: string; to: string };
        };
        setRows(json.rows ?? []);
        if (json.range) setRangeLabel(`${json.range.from} → ${json.range.to}`);
      }
    } finally {
      setLoading(false);
    }
  }, [period, fromDate, toDate]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#E6DDD0] bg-white p-3">
        <div className="inline-flex flex-wrap rounded-xl border border-[#E6DDD0] bg-[#FAF7F2] p-1">
          {(
            [
              ["weekly", "Weekly"],
              ["monthly", "Monthly"],
              ["quarterly", "Quarterly"],
              ["semi_annual", "Semi-Annual"],
              ["annually", "Annually"],
              ["custom", "Custom"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setPeriod(k)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                period === k ? "bg-[#1C1917] text-white" : "text-[#78716C]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {period === "custom" && (
            <>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="min-h-[36px] rounded-xl border border-[#E6DDD0] px-2 text-xs"
              />
              <span className="text-xs text-[#78716C]">→</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="min-h-[36px] rounded-xl border border-[#E6DDD0] px-2 text-xs"
              />
            </>
          )}
          <span className="font-mono text-[10px] text-[#78716C]">{rangeLabel}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[#E6DDD0] bg-[#FAF7F2]"
          >
            <RefreshCcw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-[#E6DDD0] bg-white">
        {loading && rows.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#78716C]">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading leaderboard...
          </div>
        ) : rows.length === 0 ? (
          <div className="py-12 text-center text-xs text-[#78716C]">
            <TrendingUp className="mx-auto mb-2 h-6 w-6 opacity-40" />
            No active salesperson accounts found in this shop yet.
          </div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E6DDD0] bg-[#FAF7F2] text-[11px] uppercase text-[#78716C]">
              <tr>
                <th className="px-4 py-3">Salesperson</th>
                <th className="px-4 py-3 text-right">Net Sales</th>
                <th className="px-4 py-3 text-right">Bills</th>
                <th className="px-4 py-3 text-right">Items Sold</th>
                <th className="px-4 py-3 text-right">Returns</th>
                <th className="px-4 py-3 text-right">Photos</th>
                <th className="px-4 py-3 text-right">Tagged</th>
                <th className="px-4 py-3 text-right">Pending Appr.</th>
                <th className="px-4 py-3 text-right">Logs</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6DDD0] tabular-nums">
              {rows.map((r) => (
                <tr key={r.user_id}>
                  <td className="px-4 py-3">
                    <p className="font-semibold text-[#1C1917]">{r.full_name}</p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                      {r.staff_code && (
                        <span className="rounded bg-[#F3EDE4] px-1.5 py-0.5 font-mono text-[10px]">
                          {r.staff_code}
                        </span>
                      )}
                      {r.date_of_joining && (
                        <span className="font-mono text-[10px] text-[#78716C]">
                          DOJ: {r.date_of_joining}
                        </span>
                      )}
                      {r.phone && (
                        <span className="font-mono text-[10px] text-[#78716C]">
                          · {r.phone}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-right font-bold text-[#1C1917]">
                    {formatInr(Number(r.net_sales ?? 0))}
                  </td>
                  <td className="px-4 py-3 text-right">{r.bills_count}</td>
                  <td className="px-4 py-3 text-right">{r.items_sold_count}</td>
                  <td className="px-4 py-3 text-right text-rose-700">{r.returns_count}</td>
                  <td className="px-4 py-3 text-right">{r.pictures_uploaded}</td>
                  <td className="px-4 py-3 text-right">{r.items_tagged}</td>
                  <td className="px-4 py-3 text-right">
                    {Number(r.pending_approvals_count) > 0 ? (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 font-bold text-amber-900">
                        {r.pending_approvals_count}
                      </span>
                    ) : (
                      "0"
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => onViewLogs?.(r.user_id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E6DDD0] px-2.5 py-1 text-[11px] font-semibold hover:bg-[#FAF7F2]"
                    >
                      <ScrollText className="h-3 w-3" /> Logs
                    </button>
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
