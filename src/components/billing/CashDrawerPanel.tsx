"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Loader2,
  AlertCircle,
  Download,
  Wallet,
  ArrowDownLeft,
  ArrowUpRight,
  ShieldAlert,
  X,
} from "lucide-react";
import { formatInr } from "@/lib/billing-math";
import { extractApiError } from "@/lib/api/client";
import { useToast } from "@/components/layout/ToastProvider";

type DrawerEntryType = "opening_float" | "cash_in" | "cash_out" | "owner_drop";

interface DrawerSummary {
  openingFloat: number;
  cashCollected: number;
  cashIn: number;
  cashRefunds: number;
  cashOut: number;
  ownerDrops: number;
  expectedCashInHand: number;
}

interface DayBookEntry {
  id: string;
  source: string;
  entry_type: string;
  category: string;
  amount: number;
  note: string;
  direction: "in" | "out";
  recorded_by_name?: string | null;
  recorded_at: string;
}

interface CashDrawerPanelProps {
  maxCashOutWithoutPin?: number;
  onCashInHandChange?: (amount: number) => void;
}

function todayIst(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function formatIstTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(d);
}

const ENTRY_LABELS: Record<DrawerEntryType, string> = {
  opening_float: "Set Opening Float",
  cash_in: "Cash-In",
  cash_out: "Cash-Out (Petty Expense)",
  owner_drop: "Owner Cash Drop",
};

const ENTRY_CATEGORIES: Record<DrawerEntryType, string[]> = {
  opening_float: ["Opening Cash"],
  cash_in: ["Change Added", "Misc Income", "Refund Recovery"],
  cash_out: ["Tea / Refreshments", "Courier / Transport", "Packaging", "Alteration Vendor", "Utilities", "Other"],
  owner_drop: ["Owner Handover", "Bank Deposit"],
};

export function CashDrawerPanel({
  maxCashOutWithoutPin = 1000,
  onCashInHandChange,
}: CashDrawerPanelProps) {
  const { pushToast } = useToast();
  const [date, setDate] = useState(todayIst);
  const [summary, setSummary] = useState<DrawerSummary>({
    openingFloat: 0,
    cashCollected: 0,
    cashIn: 0,
    cashRefunds: 0,
    cashOut: 0,
    ownerDrops: 0,
    expectedCashInHand: 0,
  });
  const [entries, setEntries] = useState<DayBookEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Entry modal
  const [modalType, setModalType] = useState<DrawerEntryType | null>(null);
  const [category, setCategory] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [ownerPin, setOwnerPin] = useState("");
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/billing/drawer?date=${encodeURIComponent(date)}`, {
        cache: "no-store",
      });
      const json = (await res.json().catch(() => null)) as {
        summary?: DrawerSummary;
        dayBookEntries?: DayBookEntry[];
        error?: unknown;
      } | null;
      if (!res.ok) {
        throw new Error(extractApiError(json, "Failed to load cash drawer").message);
      }
      if (json?.summary) {
        setSummary(json.summary);
        if (date === todayIst()) {
          onCashInHandChange?.(Number(json.summary.expectedCashInHand ?? 0));
        }
      }
      setEntries(json?.dayBookEntries ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load cash drawer");
    } finally {
      setLoading(false);
    }
  }, [date, onCashInHandChange]);

  useEffect(() => {
    void load();
  }, [load]);

  function openEntryModal(type: DrawerEntryType) {
    setModalType(type);
    setCategory(ENTRY_CATEGORIES[type][0]);
    setAmount("");
    setNote("");
    setOwnerPin("");
    setFormErr(null);
  }

  const numericAmt = Number(amount || 0);
  const needsOwnerPin =
    modalType === "cash_out" && Number.isFinite(numericAmt) && numericAmt > maxCashOutWithoutPin;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!modalType) return;
    setFormErr(null);

    if (!Number.isFinite(numericAmt) || numericAmt <= 0) {
      setFormErr("Enter a valid amount greater than ₹0.");
      return;
    }
    if (!note.trim()) {
      setFormErr("Please add a short note for audit tracking.");
      return;
    }
    if (needsOwnerPin && !/^\d{4}$/.test(ownerPin)) {
      setFormErr(`Owner 4-digit PIN is required for cash-out above ${formatInr(maxCashOutWithoutPin)}.`);
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/billing/drawer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entry_type: modalType,
          category: category || ENTRY_CATEGORIES[modalType][0],
          amount: numericAmt,
          note: note.trim(),
          ...(needsOwnerPin ? { owner_pin: ownerPin } : {}),
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(extractApiError(json, "Failed to save drawer entry").message);
      }
      pushToast(`Recorded ${ENTRY_LABELS[modalType]} (${formatInr(numericAmt)})`);
      setModalType(null);
      void load();
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : "Failed to save entry");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Date & Actions Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E6DDD0] bg-white p-3.5">
        <div className="flex items-center gap-2">
          <label className="text-xs font-semibold text-[#78716C]">Date (IST)</label>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="min-h-[38px] rounded-xl border border-[#E6DDD0] bg-[#FAF7F2] px-3 font-mono text-xs"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={`/api/billing/drawer?date=${encodeURIComponent(date)}&format=csv`}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#E6DDD0] bg-[#FAF7F2] px-3 text-xs font-semibold text-[#1C1917]"
          >
            <Download className="h-3.5 w-3.5" /> Download Day Book CSV
          </a>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 md:grid-cols-3 lg:grid-cols-5">
        <div className="rounded-2xl border border-[#E6DDD0] bg-white p-3.5 sm:p-4">
          <p className="text-[11px] font-bold uppercase tracking-wide text-[#78716C]">Opening Float</p>
          <p className="mt-1 whitespace-nowrap font-mono text-base font-bold tabular-nums text-[#1C1917] sm:text-lg">
            {formatInr(summary.openingFloat)}
          </p>
        </div>
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5 sm:p-4">
          <p className="text-[11px] font-bold uppercase tracking-wide text-emerald-800">
            Cash Sales &amp; Dues
          </p>
          <p className="mt-1 whitespace-nowrap font-mono text-base font-bold tabular-nums text-emerald-950 sm:text-lg">
            {formatInr(summary.cashCollected + summary.cashIn)}
          </p>
        </div>
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3.5 sm:p-4">
          <p className="text-[11px] font-bold uppercase tracking-wide text-rose-800">Cash-Out &amp; Refunds</p>
          <p className="mt-1 whitespace-nowrap font-mono text-base font-bold tabular-nums text-rose-900 sm:text-lg">
            {formatInr(summary.cashOut + summary.cashRefunds)}
          </p>
        </div>
        <div className="rounded-2xl border border-amber-200 bg-[#FFFBEB] p-3.5 sm:p-4">
          <p className="text-[11px] font-bold uppercase tracking-wide text-amber-800">Owner Drops</p>
          <p className="mt-1 whitespace-nowrap font-mono text-base font-bold tabular-nums text-amber-950 sm:text-lg">
            {formatInr(summary.ownerDrops)}
          </p>
        </div>
        <div className="col-span-2 rounded-2xl border-2 border-[#1C1917] bg-[#1C1917] p-4 text-white md:col-span-2 lg:col-span-1">
          <p className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide text-amber-300">
            <Wallet className="h-3.5 w-3.5 shrink-0" /> Expected Cash-in-Hand
          </p>
          <p className="mt-1 whitespace-nowrap font-mono text-xl font-bold tabular-nums">
            {formatInr(summary.expectedCashInHand)}
          </p>
        </div>
      </div>

      {/* Action Buttons */}
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        {(
          [
            ["opening_float", "Set Opening Float", "bg-white border-[#E6DDD0] text-[#1C1917]"],
            ["cash_in", "+ Cash-In", "bg-emerald-600 border-emerald-600 text-white"],
            ["cash_out", "− Cash-Out", "bg-rose-600 border-rose-600 text-white"],
            ["owner_drop", "Owner Cash Drop", "bg-[#B45309] border-[#B45309] text-white"],
          ] as const
        ).map(([type, label, cls]) => (
          <button
            key={type}
            type="button"
            onClick={() => openEntryModal(type)}
            className={`inline-flex min-h-[44px] items-center justify-center rounded-xl border px-3.5 text-xs font-bold shadow-xs ${cls}`}
          >
            {label}
          </button>
        ))}
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
          <AlertCircle className="h-4 w-4 shrink-0" /> {error}
        </div>
      )}

      {/* Chronological Day Book */}
      <div className="rounded-2xl border border-[#E6DDD0] bg-white overflow-hidden">
        <div className="border-b border-[#E6DDD0] px-4 py-3">
          <h3 className="text-xs font-bold uppercase tracking-wide text-[#78716C]">
            Day Book ({entries.length} entries)
          </h3>
        </div>
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#78716C]">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading day book...
          </div>
        ) : entries.length === 0 ? (
          <p className="py-10 text-center text-xs text-[#78716C]">
            No cash movements recorded for {date}.
          </p>
        ) : (
          <>
            {/* Mobile card list */}
            <div className="divide-y divide-[#F3EDE4] md:hidden">
              {entries.map((entry) => {
                const isIn = entry.direction === "in";
                return (
                  <div key={entry.id} className="flex items-start justify-between gap-3 px-4 py-3 text-xs">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5 font-semibold text-[#1C1917]">
                        {isIn ? (
                          <ArrowDownLeft className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                        ) : (
                          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-rose-600" />
                        )}
                        <span className="truncate capitalize">{entry.entry_type.replace(/_/g, " ")}</span>
                      </div>
                      <p className="text-[11px] text-[#78716C]">
                        {entry.category} · {formatIstTime(entry.recorded_at)}
                      </p>
                      {entry.note && <p className="text-xs text-[#57534E]">{entry.note}</p>}
                      <p className="text-[11px] text-[#78716C]">By {entry.recorded_by_name || "—"}</p>
                    </div>
                    <p
                      className={`shrink-0 whitespace-nowrap font-mono text-sm font-bold tabular-nums ${
                        isIn ? "text-emerald-700" : "text-rose-700"
                      }`}
                    >
                      {isIn ? "+" : "−"}
                      {formatInr(entry.amount)}
                    </p>
                  </div>
                );
              })}
            </div>

            {/* Tablet / desktop table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-xs">
                <thead className="bg-[#FAF7F2] text-left text-[10px] font-bold uppercase tracking-wide text-[#78716C]">
                  <tr>
                    <th className="px-4 py-2.5">Time</th>
                    <th className="px-4 py-2.5">Type / Category</th>
                    <th className="px-4 py-2.5">Note</th>
                    <th className="px-4 py-2.5">By</th>
                    <th className="px-4 py-2.5 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F3EDE4]">
                  {entries.map((entry) => {
                    const isIn = entry.direction === "in";
                    return (
                      <tr key={entry.id}>
                        <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] text-[#78716C]">
                          {formatIstTime(entry.recorded_at)}
                        </td>
                        <td className="px-4 py-2.5">
                          <span className="inline-flex items-center gap-1 font-semibold text-[#1C1917]">
                            {isIn ? (
                              <ArrowDownLeft className="h-3.5 w-3.5 text-emerald-600" />
                            ) : (
                              <ArrowUpRight className="h-3.5 w-3.5 text-rose-600" />
                            )}
                            {entry.entry_type.replace(/_/g, " ")}
                          </span>
                          <p className="text-[11px] text-[#78716C]">{entry.category}</p>
                        </td>
                        <td className="px-4 py-2.5 text-[#57534E]">{entry.note}</td>
                        <td className="px-4 py-2.5 text-[11px] text-[#78716C]">
                          {entry.recorded_by_name || "—"}
                        </td>
                        <td
                          className={`whitespace-nowrap px-4 py-2.5 text-right font-mono font-bold tabular-nums ${
                            isIn ? "text-emerald-700" : "text-rose-700"
                          }`}
                        >
                          {isIn ? "+" : "−"}
                          {formatInr(entry.amount)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Entry Modal */}
      {modalType && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3 sm:p-4 backdrop-blur-xs">
          <form
            onSubmit={handleSubmit}
            className="flex max-h-[90dvh] w-full max-w-sm flex-col rounded-3xl border border-[#E6DDD0] bg-white text-xs shadow-2xl overflow-hidden"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-[#F3EDE4] px-5 py-3.5">
              <h3 className="font-serif text-lg font-bold text-[#1C1917]">
                {ENTRY_LABELS[modalType]}
              </h3>
              <button
                type="button"
                onClick={() => setModalType(null)}
                aria-label="Close cash drawer modal"
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-[#78716C] hover:bg-[#FAF7F2]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-3.5 px-5 py-4">

            {formErr && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700">
                {formErr}
              </div>
            )}

            <div>
              <label className="font-semibold">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="mt-1 min-h-[40px] w-full rounded-xl border border-[#E6DDD0] bg-[#FAF7F2] px-3"
              >
                {ENTRY_CATEGORIES[modalType].map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="font-semibold">Amount (₹)</label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                className="mt-1 min-h-[42px] w-full rounded-xl border border-[#E6DDD0] px-3 font-mono text-sm font-bold"
              />
            </div>

            <div>
              <label className="font-semibold">Note / Reason *</label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Brief reason for audit trail"
                className="mt-1 min-h-[40px] w-full rounded-xl border border-[#E6DDD0] px-3"
              />
            </div>

            {needsOwnerPin && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 space-y-1.5">
                <p className="inline-flex items-center gap-1.5 font-bold text-amber-950">
                  <ShieldAlert className="h-4 w-4 text-amber-700" />
                  Owner PIN Required (&gt; {formatInr(maxCashOutWithoutPin)})
                </p>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  value={ownerPin}
                  onChange={(e) => setOwnerPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  placeholder="4-digit Owner PIN"
                  className="min-h-[40px] w-full rounded-xl border border-amber-300 bg-white px-3 text-center font-mono text-sm tracking-widest"
                />
              </div>
            )}

            </div>
            <div className="safe-pb shrink-0 border-t border-[#F3EDE4] px-5 py-3">
              <button
                type="submit"
                disabled={saving}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#1C1917] font-bold text-white disabled:opacity-50"
              >
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                Save Entry
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
