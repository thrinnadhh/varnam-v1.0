"use client";

import { useEffect, useState } from "react";
import { Calculator, X, Loader2, CheckCircle2, AlertCircle } from "lucide-react";

interface EodExpected {
  business_date: string;
  expected_cash_sales: number;
  expected_cash_refunds: number;
  existing_close: {
    id: string;
    opening_float: number;
    expected_drawer_cash: number;
    counted_physical_cash: number;
    variance: number;
    notes: string | null;
  } | null;
}

export function EodCashDrawerModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [data, setData] = useState<EodExpected | null>(null);
  const [openingFloat, setOpeningFloat] = useState("0");
  const [countedCash, setCountedCash] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setMsg(null);
    setErr(null);
    fetch("/api/billing/eod-close", { cache: "no-store" })
      .then(async (r) => {
        const j = (await r.json()) as EodExpected & { error?: string };
        if (!r.ok) throw new Error(j.error || "Failed to load cash summary");
        setData(j);
      })
      .catch((e) => setErr(e instanceof Error ? e.message : "Failed to load"));
  }, [open]);

  if (!open) return null;

  const floatNum = Number(openingFloat || 0);
  const sales = data?.expected_cash_sales ?? 0;
  const refunds = data?.expected_cash_refunds ?? 0;
  const expectedDrawer = Math.round((floatNum + sales - refunds) * 100) / 100;
  const countedNum = countedCash === "" ? null : Number(countedCash);
  const variance =
    countedNum === null ? null : Math.round((countedNum - expectedDrawer) * 100) / 100;

  async function handleClose(e: React.FormEvent) {
    e.preventDefault();
    if (countedNum === null || !Number.isFinite(countedNum) || countedNum < 0) {
      setErr("Enter physical cash counted.");
      return;
    }
    setSaving(true);
    setErr(null);
    setMsg(null);
    try {
      const r = await fetch("/api/billing/eod-close", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          business_date: data?.business_date,
          opening_float: floatNum,
          counted_physical_cash: countedNum,
          notes: notes || null,
        }),
      });
      const j = (await r.json()) as { error?: string };
      if (!r.ok) {
        setErr(j.error || "Failed to close drawer");
      } else {
        setMsg("Cash drawer closed & recorded for today.");
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-3xl border border-[#E6DDD0] bg-white p-6 shadow-2xl space-y-4 text-xs">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-2">
            <Calculator className="h-5 w-5 text-[#D97706]" />
            <div>
              <h2 className="font-serif text-xl font-bold text-[#0B1B3D]">
                Close Today&apos;s Cash Drawer
              </h2>
              <p className="font-mono text-[10px] text-[#78716C]">
                IST Date: {data?.business_date || "Loading..."}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1 hover:bg-neutral-100">
            <X className="h-4 w-4" />
          </button>
        </div>

        {err && (
          <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700">
            <AlertCircle className="h-4 w-4 shrink-0" /> {err}
          </div>
        )}
        {msg && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-800">
            <CheckCircle2 className="h-4 w-4 shrink-0" /> {msg}
          </div>
        )}

        {data?.existing_close ? (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 space-y-1.5 text-emerald-900">
            <p className="font-bold">Already Closed Today</p>
            <p className="font-mono">Expected: ₹{data.existing_close.expected_drawer_cash.toLocaleString("en-IN")}</p>
            <p className="font-mono">Counted: ₹{data.existing_close.counted_physical_cash.toLocaleString("en-IN")}</p>
            <p className="font-mono font-bold">Variance: ₹{data.existing_close.variance.toLocaleString("en-IN")}</p>
          </div>
        ) : (
          <form onSubmit={handleClose} className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5 rounded-2xl border border-[#E6DDD0] bg-[#FAF8F5] p-3">
              <div>
                <p className="text-[10px] text-[#78716C]">Expected Cash Sales</p>
                <p className="font-mono text-sm font-bold text-[#0B1B3D]">
                  ₹{sales.toLocaleString("en-IN")}
                </p>
              </div>
              <div>
                <p className="text-[10px] text-[#78716C]">Cash Refunds</p>
                <p className="font-mono text-sm font-bold text-[#C2410C]">
                  −₹{refunds.toLocaleString("en-IN")}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span className="font-semibold">Opening Float (₹)</span>
                <input
                  type="number"
                  min={0}
                  step="1"
                  value={openingFloat}
                  onChange={(e) => setOpeningFloat(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#E6DDD0] px-3 font-mono font-bold"
                />
              </label>
              <label className="space-y-1">
                <span className="font-semibold">Physical Cash Counted (₹)</span>
                <input
                  type="number"
                  min={0}
                  step="1"
                  required
                  value={countedCash}
                  onChange={(e) => setCountedCash(e.target.value)}
                  placeholder={String(expectedDrawer)}
                  className="min-h-[42px] w-full rounded-xl border border-[#E6DDD0] px-3 font-mono font-bold"
                />
              </label>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-[#E6DDD0] px-3.5 py-2.5">
              <span className="font-semibold text-[#78716C]">Expected in Drawer</span>
              <span className="font-mono font-bold text-[#0B1B3D]">
                ₹{expectedDrawer.toLocaleString("en-IN")}
              </span>
            </div>

            {variance !== null && (
              <div
                className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 font-mono font-bold ${
                  variance === 0
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                    : variance < 0
                    ? "border-rose-200 bg-rose-50 text-[#C2410C]"
                    : "border-amber-200 bg-amber-50 text-amber-800"
                }`}
              >
                <span>{variance === 0 ? "Balanced" : variance < 0 ? "Shortage" : "Excess"}</span>
                <span>{variance > 0 ? `+₹${variance}` : `₹${variance}`}</span>
              </div>
            )}

            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional note (e.g., ₹200 paid for tea/courier)"
              className="w-full rounded-xl border border-[#E6DDD0] p-2.5"
            />

            <button
              type="submit"
              disabled={saving}
              className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#D97706] font-bold text-white hover:bg-[#B45309] disabled:opacity-60"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Confirm &amp; Close Drawer
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
