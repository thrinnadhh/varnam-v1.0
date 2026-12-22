"use client";

import { useCallback, useEffect, useState } from "react";
import { Camera, Loader2, QrCode, ShoppingBag, ShieldCheck } from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import { formatInr } from "@/lib/billing-math";

type Period = "week" | "month" | "3_months" | "semi_annual" | "year";

interface ProfileStats {
  full_name: string;
  email: string | null;
  staff_code: string | null;
  role: string;
  shop_code: string;
  shop_name: string;
  product_table_access: "off" | "read_only" | "read_write";
  period: Period;
  pictures_uploaded_count: number;
  pictures_uploaded_total: number;
  sales_count: number;
  sales_amount: number;
  items_tagged_count: number;
}

const PERIODS: Array<{ key: Period; label: string }> = [
  { key: "week", label: "Week" },
  { key: "month", label: "Month" },
  { key: "3_months", label: "3 Months" },
  { key: "semi_annual", label: "Semi-Annual" },
  { key: "year", label: "Year" },
];

export default function SalesProfilePage() {
  const [period, setPeriod] = useState<Period>("month");
  const [data, setData] = useState<ProfileStats | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await apiFetch<ProfileStats>(`/api/sales/profile?period=${period}`);
      setData(d);
    } finally {
      setLoading(false);
    }
  }, [period]);

  useEffect(() => {
    void load();
  }, [load]);

  const accessLabel =
    data?.product_table_access === "read_write"
      ? "Read & Write"
      : data?.product_table_access === "off"
      ? "Disabled"
      : "Read Only";

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {/* Header Card */}
      <div className="rounded-3xl border border-[#E6DDD0] bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="font-mono text-xs font-bold uppercase tracking-wider text-[#B45309]">
              {data?.staff_code || "VRN-SP-—"} · {data?.shop_code || "VRN"}
            </p>
            <h1 className="mt-1 font-serif text-3xl font-semibold text-[#1C1917]">
              {data?.full_name || "Loading..."}
            </h1>
            <p className="text-xs text-[#78716C]">{data?.email || ""}</p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E6DDD0] bg-[#FAF7F2] px-3 py-1 text-xs font-semibold text-[#1C1917]">
            <ShieldCheck className="h-3.5 w-3.5 text-[#B45309]" />
            Table: {accessLabel}
          </span>
        </div>
      </div>

      {/* Period Filter Bar */}
      <div className="flex flex-wrap gap-1.5 rounded-2xl border border-[#E6DDD0] bg-white p-1.5">
        {PERIODS.map((p) => (
          <button
            key={p.key}
            type="button"
            onClick={() => setPeriod(p.key)}
            className={`min-h-[40px] flex-1 rounded-xl px-3 text-xs font-semibold transition ${
              period === p.key ? "bg-[#1C1917] text-white" : "text-[#78716C] hover:text-[#1C1917]"
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* 3 KPI Cards */}
      {loading && !data ? (
        <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#78716C]">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading performance...
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-3xl border border-[#E6DDD0] bg-white p-5">
            <ShoppingBag className="h-5 w-5 text-emerald-600" />
            <p className="mt-3 text-xs font-semibold uppercase text-[#78716C]">Sales Done</p>
            <p className="mt-1 text-3xl font-bold tabular-nums text-[#1C1917]">
              {data?.sales_count ?? 0}
            </p>
            <p className="mt-1 text-xs font-semibold tabular-nums text-emerald-700">
              {formatInr(data?.sales_amount ?? 0)}
            </p>
          </div>

          <div className="rounded-3xl border border-[#E6DDD0] bg-white p-5">
            <Camera className="h-5 w-5 text-[#B45309]" />
            <p className="mt-3 text-xs font-semibold uppercase text-[#78716C]">Pictures Uploaded</p>
            <p className="mt-1 text-3xl font-bold tabular-nums text-[#1C1917]">
              {data?.pictures_uploaded_count ?? 0}
            </p>
            <p className="mt-1 text-xs text-[#78716C] tabular-nums">
              {data?.pictures_uploaded_total ?? 0} all-time
            </p>
          </div>

          <div className="rounded-3xl border border-[#E6DDD0] bg-white p-5">
            <QrCode className="h-5 w-5 text-sky-600" />
            <p className="mt-3 text-xs font-semibold uppercase text-[#78716C]">Items Tagged</p>
            <p className="mt-1 text-3xl font-bold tabular-nums text-[#1C1917]">
              {data?.items_tagged_count ?? 0}
            </p>
            <p className="mt-1 text-xs text-[#78716C]">QR tags bound in period</p>
          </div>
        </div>
      )}
    </div>
  );
}
