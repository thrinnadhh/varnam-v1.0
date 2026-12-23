"use client";

import { useState } from "react";
import { Calculator, Loader2, RotateCcw, Check, AlertTriangle, Download } from "lucide-react";
import type { PriceMathOperator, PriceRoundingMode } from "@/lib/pricing/bulk-math";

export interface BulkPriceBarProps {
  selectedCount: number;
  unitLabel: string; // e.g. "CSV rows" or "products"
  mode: "csv" | "table";
  operator: PriceMathOperator;
  operand: string;
  rounding: PriceRoundingMode;
  invalidCount: number;
  error?: string | null;
  busy?: boolean;
  onOperatorChange: (op: PriceMathOperator) => void;
  onOperandChange: (val: string) => void;
  onRoundingChange: (mode: PriceRoundingMode) => void;
  onSelectAll?: () => void;
  onClearSelection?: () => void;
  onReset?: () => void;
  onDownloadCsv?: () => void;
  onApply: () => void;
}

const OPERATORS: Array<{ op: PriceMathOperator; label: string; title: string }> = [
  { op: "+", label: "+", title: "Add ₹" },
  { op: "-", label: "−", title: "Subtract ₹" },
  { op: "*", label: "×", title: "Multiply" },
  { op: "/", label: "÷", title: "Divide" },
];

export function BulkPriceMathBar({
  selectedCount,
  unitLabel,
  mode,
  operator,
  operand,
  rounding,
  invalidCount,
  error,
  busy = false,
  onOperatorChange,
  onOperandChange,
  onRoundingChange,
  onSelectAll,
  onClearSelection,
  onReset,
  onDownloadCsv,
  onApply,
}: BulkPriceBarProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);

  if (selectedCount <= 0) return null;

  const operandNum = Number(operand);
  const canSubmit =
    operand.trim() !== "" &&
    Number.isFinite(operandNum) &&
    invalidCount === 0 &&
    !(operator === "/" && operandNum <= 0) &&
    !(operator === "*" && operandNum <= 0) &&
    !((operator === "+" || operator === "-") && operandNum < 0);

  return (
    <>
      <div className="sticky bottom-3 z-30 rounded-2xl border border-[#1B2A4A]/20 bg-[#1B2A4A] p-3.5 text-[#FAF6F0] shadow-2xl shadow-[#1B2A4A]/25">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Left: Count + Target Badge */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#C8922A] text-[#111B31]">
              <Calculator className="h-4 w-4" />
            </span>
            <div>
              <p className="text-xs font-bold tabular-nums">
                {selectedCount} {unitLabel} selected
              </p>
              <div className="flex items-center gap-2 text-[10px] text-[#FAF6F0]/75">
                <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono font-semibold text-[#F6EAD2]">
                  MRP / Selling Price
                </span>
                {onSelectAll && (
                  <button type="button" onClick={onSelectAll} className="underline hover:text-white">
                    Select All
                  </button>
                )}
                {onClearSelection && (
                  <button type="button" onClick={onClearSelection} className="underline hover:text-white">
                    Clear
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Middle: Operators + Operand + Rounding */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg bg-white/10 p-0.5" role="group" aria-label="Price math operator">
              {OPERATORS.map(({ op, label, title }) => (
                <button
                  key={op}
                  type="button"
                  title={title}
                  onClick={() => onOperatorChange(op)}
                  className={`h-8 w-8 rounded-md font-mono text-sm font-bold transition ${
                    operator === op
                      ? "bg-[#C8922A] text-[#111B31]"
                      : "text-[#FAF6F0]/80 hover:bg-white/10 hover:text-white"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <input
              type="number"
              step="any"
              value={operand}
              onChange={(e) => onOperandChange(e.target.value)}
              placeholder={operator === "*" || operator === "/" ? "e.g. 1.15" : "e.g. 200"}
              aria-label="Price math operand"
              className="h-9 w-28 rounded-lg border border-white/20 bg-white/10 px-2.5 font-mono text-xs text-white placeholder:text-white/45 focus:border-[#C8922A] focus:outline-none tabular-nums"
            />

            <select
              value={rounding}
              onChange={(e) => onRoundingChange(e.target.value as PriceRoundingMode)}
              aria-label="Rounding rule"
              className="h-9 rounded-lg border border-white/20 bg-[#111B31] px-2 text-xs text-[#FAF6F0] focus:border-[#C8922A] focus:outline-none"
            >
              <option value="nearest_1">Nearest ₹1</option>
              <option value="ceil_10">Up to ₹10</option>
              <option value="ceil_50">Up to ₹50</option>
              <option value="exact_2">Exact (2 dec)</option>
            </select>
          </div>

          {/* Right: Actions */}
          <div className="flex flex-wrap items-center gap-2">
            {onReset && (
              <button
                type="button"
                onClick={onReset}
                className="inline-flex h-9 items-center gap-1 rounded-lg border border-white/20 px-2.5 text-xs font-semibold text-[#FAF6F0]/85 hover:bg-white/10"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Reset
              </button>
            )}
            {onDownloadCsv && (
              <button
                type="button"
                onClick={onDownloadCsv}
                className="inline-flex h-9 items-center gap-1 rounded-lg border border-white/20 px-2.5 text-xs font-semibold text-[#FAF6F0]/85 hover:bg-white/10"
              >
                <Download className="h-3.5 w-3.5" /> CSV
              </button>
            )}
            <button
              type="button"
              disabled={!canSubmit || busy}
              onClick={() => {
                if (mode === "table") setConfirmOpen(true);
                else onApply();
              }}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#1F6E58] px-3.5 text-xs font-bold text-white hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              {mode === "csv" ? "Apply to Entire File" : "Finalize Price Update"}
            </button>
          </div>
        </div>

        {(invalidCount > 0 || error) && (
          <div
            role="alert"
            className="mt-2.5 flex items-center gap-2 rounded-lg bg-[#C84B31]/25 px-3 py-1.5 text-[11px] font-medium text-[#FBEAE6]"
          >
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>
              {error || `${invalidCount} row(s) would result in an invalid price (≤ ₹0). Fix operand before applying.`}
            </span>
          </div>
        )}
      </div>

      {confirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
          <div className="w-full max-w-md rounded-2xl border border-[#E4D7C5] bg-[#FAF6F0] p-6 text-[#1A1715] shadow-xl">
            <h3 className="font-serif text-lg font-semibold text-[#1B2A4A]">
              Confirm Bulk Price Update
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-[#5C554E]">
              Updating <strong className="text-[#1B2A4A]">{selectedCount} {unitLabel}</strong>:{" "}
              <span className="font-mono font-semibold text-[#1B2A4A]">
                MRP {operator} {operand}
              </span>{" "}
              ({rounding.replace("_", " ")}) →{" "}
              <span className="font-semibold text-[#1F6E58]">{selectedCount - invalidCount} valid</span>,{" "}
              <span className="font-semibold text-[#C84B31]">{invalidCount} invalid</span>.
            </p>
            <p className="mt-2 text-[11px] text-[#5C554E]">
              New prices are computed authoritatively on the server. Salespersons &amp; admins without
              price-approval permission route updates to Pending Approval.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="rounded-lg border border-[#E4D7C5] bg-white px-4 py-2 text-xs font-semibold text-[#1B2A4A]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setConfirmOpen(false);
                  onApply();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B2A4A] px-4 py-2 text-xs font-semibold text-[#FAF6F0] disabled:opacity-50"
              >
                Confirm Update
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
