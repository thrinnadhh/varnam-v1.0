"use client";

import { Plus, Trash2 } from "lucide-react";
import { formatINR } from "@/lib/utils";
import type { PaymentMethod } from "@/types/database";

export interface SplitPaymentRow {
  id: string;
  method: PaymentMethod;
  amount: number;
  reference_note: string;
}

interface SplitPaymentFormProps {
  grandTotal: number;
  rows: SplitPaymentRow[];
  onChange: (rows: SplitPaymentRow[]) => void;
}

export function SplitPaymentForm({ grandTotal, rows, onChange }: SplitPaymentFormProps) {
  const paidSum = rows.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
  const remaining = Math.round((grandTotal - paidSum) * 100) / 100;

  function addRow() {
    onChange([
      ...rows,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        method: "upi",
        amount: Math.max(0, remaining),
        reference_note: "",
      },
    ]);
  }

  return (
    <div className="rounded-2xl border border-[var(--line)] bg-white p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-bold text-[var(--ink)]">Split Payments</h2>
        <button
          type="button"
          onClick={addRow}
          className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] px-2.5 py-1 text-xs font-semibold text-[var(--accent)]"
        >
          <Plus className="h-3.5 w-3.5" />
          Add Mode
        </button>
      </div>

      <div className="space-y-2">
        {rows.map((r) => (
          <div key={r.id} className="flex items-center gap-2">
            <select
              value={r.method}
              onChange={(e) =>
                onChange(
                  rows.map((x) =>
                    x.id === r.id ? { ...x, method: e.target.value as PaymentMethod } : x
                  )
                )
              }
              className="rounded-xl border border-[var(--line)] px-2.5 py-2 text-xs font-medium"
            >
              <option value="cash">Cash</option>
              <option value="upi">UPI</option>
              <option value="card">Card</option>
              <option value="store_credit">Store Credit</option>
            </select>
            <input
              type="number"
              min={0}
              step="0.01"
              value={r.amount}
              onChange={(e) =>
                onChange(
                  rows.map((x) => (x.id === r.id ? { ...x, amount: Number(e.target.value) } : x))
                )
              }
              className="w-28 rounded-xl border border-[var(--line)] px-2.5 py-2 text-xs tabular-nums"
            />
            <input
              type="text"
              placeholder="Ref note (optional)"
              value={r.reference_note}
              onChange={(e) =>
                onChange(
                  rows.map((x) => (x.id === r.id ? { ...x, reference_note: e.target.value } : x))
                )
              }
              className="min-w-0 flex-1 rounded-xl border border-[var(--line)] px-2.5 py-2 text-xs"
            />
            {rows.length > 1 && (
              <button
                type="button"
                onClick={() => onChange(rows.filter((x) => x.id !== r.id))}
                className="text-[var(--muted)] hover:text-red-600"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
        ))}
      </div>

      <div
        className={`flex items-center justify-between rounded-xl px-3 py-2 text-xs font-semibold ${
          Math.abs(remaining) <= 0.01
            ? "bg-emerald-50 text-emerald-800"
            : "bg-amber-50 text-amber-800"
        }`}
      >
        <span>Remaining Balance</span>
        <span className="tabular-nums">{formatINR(remaining)}</span>
      </div>
    </div>
  );
}
