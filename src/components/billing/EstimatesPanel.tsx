"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Loader2,
  Search,
  AlertCircle,
  Printer,
  Share2,
  CheckCircle2,
  XCircle,
  ArrowRightLeft,
  Clock,
  Scissors,
  FileText,
  X,
} from "lucide-react";
import { formatInr, round2 } from "@/lib/billing-math";
import { extractApiError } from "@/lib/api/client";
import { buildWhatsAppBillUrl } from "@/lib/whatsapp";
import { useToast } from "@/components/layout/ToastProvider";
import {
  ThermalEstimateSlip,
  type EstimateSlipData,
} from "@/components/billing/ThermalEstimateSlip";

export interface EstimateRowDto {
  id: string;
  estimate_number: string;
  estimate_type: "estimate" | "alteration";
  status: "open" | "converted" | "cancelled" | "expired";
  customer_name: string | null;
  customer_phone: string | null;
  pickup_at: string | null;
  notes: string | null;
  subtotal: number;
  discount_amount: number;
  tax_amount: number;
  grand_total: number;
  converted_invoice_id: string | null;
  created_by_name: string | null;
  created_at: string;
  items?: Array<{
    id: string;
    item_name: string;
    size: string | null;
    qty: number;
    unit_price: number;
    line_total: number;
    alteration_note: string | null;
  }>;
}

interface EstimatesPanelProps {
  shopConfig?: {
    shop_name?: string;
    shop_address?: string | null;
    shop_phone?: string | null;
    receipt_paper_width?: "58mm" | "80mm" | "a4";
  };
  onCountChange?: (openCount: number) => void;
  onConverted?: (invoice: { transaction_id?: string; invoice_number?: string; receipt_url?: string }) => void;
}

function formatIst(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(d);
}

export function EstimatesPanel({ shopConfig, onCountChange, onConverted }: EstimatesPanelProps) {
  const { pushToast } = useToast();
  const [rows, setRows] = useState<EstimateRowDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<"all" | "estimate" | "alteration">("all");
  const [statusFilter, setStatusFilter] = useState<"open" | "all">("open");

  const [slipData, setSlipData] = useState<EstimateSlipData | null>(null);

  // Convert modal
  const [convertingRow, setConvertingRow] = useState<EstimateRowDto | null>(null);
  const [payMode, setPayMode] = useState<"upi" | "cash" | "upi_cash">("upi");
  const [upiAmt, setUpiAmt] = useState("");
  const [cashAmt, setCashAmt] = useState("");
  const [convertBusy, setConvertBusy] = useState(false);
  const [convertErr, setConvertErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/billing/estimates", { cache: "no-store" });
      const json = (await res.json().catch(() => null)) as {
        estimates?: EstimateRowDto[];
        error?: unknown;
      } | null;
      if (!res.ok) {
        throw new Error(extractApiError(json, "Failed to load estimates").message);
      }
      const list = json?.estimates ?? [];
      setRows(list);
      onCountChange?.(list.filter((r) => r.status === "open").length);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load estimates");
    } finally {
      setLoading(false);
    }
  }, [onCountChange]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (statusFilter === "open" && r.status !== "open") return false;
      if (typeFilter !== "all" && r.estimate_type !== typeFilter) return false;
      if (!q) return true;
      return (
        r.estimate_number.toLowerCase().includes(q) ||
        (r.customer_name || "").toLowerCase().includes(q) ||
        (r.customer_phone || "").toLowerCase().includes(q)
      );
    });
  }, [rows, query, typeFilter, statusFilter]);

  function openConvertModal(row: EstimateRowDto) {
    setConvertingRow(row);
    setConvertErr(null);
    setPayMode("upi");
    const half = round2(Number(row.grand_total) / 2);
    setUpiAmt(String(half));
    setCashAmt(String(round2(Number(row.grand_total) - half)));
  }

  async function handleConvert(e: React.FormEvent) {
    e.preventDefault();
    if (!convertingRow) return;
    setConvertErr(null);

    const total = round2(Number(convertingRow.grand_total));
    const payments: Array<{ method: "upi" | "cash"; amount: number }> = [];
    if (payMode === "upi") {
      payments.push({ method: "upi", amount: total });
    } else if (payMode === "cash") {
      payments.push({ method: "cash", amount: total });
    } else {
      const u = round2(Math.max(0, Number(upiAmt || 0)));
      const c = round2(Math.max(0, Number(cashAmt || 0)));
      if (u <= 0 || c <= 0 || Math.abs(total - (u + c)) > 0.01) {
        setConvertErr(`Split amounts must add up to ${formatInr(total)} (both > ₹0).`);
        return;
      }
      payments.push({ method: "upi", amount: u }, { method: "cash", amount: c });
    }

    setConvertBusy(true);
    try {
      const res = await fetch(
        `/api/billing/estimates/${encodeURIComponent(convertingRow.id)}/convert`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            payment_mode: payMode,
            payments,
            is_walk_in: !convertingRow.customer_phone,
            customer_name: convertingRow.customer_name,
            customer_phone: convertingRow.customer_phone,
          }),
        }
      );
      const json = (await res.json().catch(() => null)) as {
        error?: unknown;
        transaction_id?: string;
        invoice_number?: string;
        receipt_url?: string;
      } | null;
      if (!res.ok || !json) {
        throw new Error(extractApiError(json, "Failed to convert estimate").message);
      }
      pushToast(`Converted ${convertingRow.estimate_number} → ${json.transaction_id || json.invoice_number}!`);
      setConvertingRow(null);
      void load();
      onConverted?.(json);
    } catch (err) {
      setConvertErr(err instanceof Error ? err.message : "Conversion failed");
    } finally {
      setConvertBusy(false);
    }
  }

  async function handleCancel(row: EstimateRowDto) {
    try {
      const res = await fetch(`/api/billing/estimates/${encodeURIComponent(row.id)}/cancel`, {
        method: "PATCH",
      });
      if (!res.ok) {
        const json = await res.json().catch(() => null);
        throw new Error(extractApiError(json, "Failed to cancel slip").message);
      }
      pushToast(`Cancelled ${row.estimate_number}`);
      void load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to cancel slip");
    }
  }

  function toSlip(row: EstimateRowDto): EstimateSlipData {
    return {
      shopName: shopConfig?.shop_name || "Boutique",
      shopAddress: shopConfig?.shop_address ?? null,
      shopPhone: shopConfig?.shop_phone ?? null,
      estimateNumber: row.estimate_number,
      estimateType: row.estimate_type,
      createdAt: row.created_at,
      pickupAt: row.pickup_at,
      customerName: row.customer_name,
      customerPhone: row.customer_phone,
      notes: row.notes,
      items: (row.items ?? []).map((it) => ({
        item_name: it.item_name,
        size: it.size,
        qty: Number(it.qty ?? 1),
        unit_price: Number(it.unit_price ?? 0),
        line_total: Number(it.line_total ?? 0),
        alteration_note: it.alteration_note,
      })),
      subtotal: Number(row.subtotal ?? row.grand_total),
      discountAmount: Number(row.discount_amount ?? 0),
      taxAmount: Number(row.tax_amount ?? 0),
      grandTotal: Number(row.grand_total),
      createdByName: row.created_by_name,
    };
  }

  return (
    <div className="space-y-4">
      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#E6DDD0] bg-white p-3">
        <div className="flex min-w-[200px] flex-1 items-center gap-2 rounded-xl border border-[#E6DDD0] bg-[#FAF7F2] px-3 py-2">
          <Search className="h-4 w-4 text-[#78716C]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search slip #, customer name or phone"
            className="flex-1 bg-transparent text-xs outline-none"
          />
        </div>
        <div className="inline-flex rounded-xl border border-[#E6DDD0] bg-[#FAF7F2] p-0.5 text-[11px] font-semibold">
          {(
            [
              ["all", "All"],
              ["estimate", "Estimates"],
              ["alteration", "Alterations"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setTypeFilter(k)}
              className={`rounded-lg px-2.5 py-1.5 ${
                typeFilter === k ? "bg-[#1C1917] text-white" : "text-[#78716C]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="inline-flex rounded-xl border border-[#E6DDD0] bg-[#FAF7F2] p-0.5 text-[11px] font-semibold">
          {(
            [
              ["open", "Open"],
              ["all", "All Status"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setStatusFilter(k)}
              className={`rounded-lg px-2.5 py-1.5 ${
                statusFilter === k ? "bg-[#1C1917] text-white" : "text-[#78716C]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
          <AlertCircle className="h-4 w-4 shrink-0" /> {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-[#E6DDD0] bg-white py-12 text-xs text-[#78716C]">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading estimates &amp; alteration slips...
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-[#E6DDD0] bg-white py-12 text-center text-xs text-[#78716C]">
          No {statusFilter === "open" ? "open " : ""}estimates or alteration slips found.
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map((row) => {
            const isAlt = row.estimate_type === "alteration";
            const waPickup = row.customer_phone
              ? buildWhatsAppBillUrl({
                  phone: row.customer_phone,
                  shopName: shopConfig?.shop_name || "Boutique",
                  invoiceNumber: row.estimate_number,
                  estimateNumber: row.estimate_number,
                  itemCount: (row.items ?? []).reduce((s, i) => s + Number(i.qty || 1), 0),
                  grandTotal: Number(row.grand_total),
                  pickupAtIst: row.pickup_at ? formatIst(row.pickup_at) : null,
                  alterationNote: row.notes,
                  receiptUrl: typeof window !== "undefined" ? window.location.origin : "",
                  mode: "alteration_ready",
                })
              : null;

            return (
              <div
                key={row.id}
                className="rounded-2xl border border-[#E6DDD0] bg-white p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-bold text-[#1C1917]">
                        {row.estimate_number}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          isAlt
                            ? "border border-purple-200 bg-purple-50 text-purple-800"
                            : "border border-blue-200 bg-blue-50 text-blue-800"
                        }`}
                      >
                        {isAlt ? <Scissors className="h-2.5 w-2.5" /> : <FileText className="h-2.5 w-2.5" />}
                        {isAlt ? "Alteration" : "Estimate"}
                      </span>
                      {row.status === "converted" && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-800 border border-emerald-200">
                          <CheckCircle2 className="h-2.5 w-2.5" /> Converted
                        </span>
                      )}
                      {row.status === "cancelled" && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-neutral-100 px-2 py-0.5 text-[10px] font-bold uppercase text-neutral-600">
                          <XCircle className="h-2.5 w-2.5" /> Cancelled
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-semibold text-[#1C1917]">
                      {row.customer_name || "Customer"}{" "}
                      {row.customer_phone && (
                        <span className="font-mono font-normal text-[#78716C]">
                          · {row.customer_phone}
                        </span>
                      )}
                    </p>
                    <p className="text-[11px] text-[#78716C]">
                      {(row.items ?? []).length} item(s) · Created {formatIst(row.created_at)}
                      {row.pickup_at && (
                        <span className="ml-2 inline-flex items-center gap-1 font-semibold text-amber-900">
                          <Clock className="h-3 w-3" /> Pickup: {formatIst(row.pickup_at)}
                        </span>
                      )}
                    </p>
                    {row.notes && (
                      <p className="text-[11px] text-[#57534E]">Note: {row.notes}</p>
                    )}
                  </div>

                  <div className="text-right tabular-nums">
                    <p className="text-[10px] text-[#78716C]">Est. Total</p>
                    <p className="font-mono text-lg font-bold text-[#1C1917]">
                      {formatInr(row.grand_total)}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 border-t border-[#F3EDE4] pt-3 sm:flex sm:flex-wrap">
                  {row.status === "open" && (
                    <button
                      type="button"
                      onClick={() => openConvertModal(row)}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#B45309] px-3.5 text-xs font-bold text-white"
                    >
                      <ArrowRightLeft className="h-3.5 w-3.5 shrink-0" /> Convert to Bill
                    </button>
                  )}
                  {waPickup && (
                    <a
                      href={waPickup}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-bold text-white"
                    >
                      <Share2 className="h-3.5 w-3.5 shrink-0" /> WhatsApp Ready
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => setSlipData(toSlip(row))}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#E6DDD0] bg-[#FAF7F2] px-3.5 text-xs font-semibold text-[#1C1917]"
                  >
                    <Printer className="h-3.5 w-3.5 shrink-0" /> Print Slip
                  </button>
                  {row.status === "open" && (
                    <button
                      type="button"
                      onClick={() => void handleCancel(row)}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 text-xs font-semibold text-rose-700"
                    >
                      <XCircle className="h-3.5 w-3.5 shrink-0" /> Cancel
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Convert to Bill Modal */}
      {convertingRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3 sm:p-4 backdrop-blur-xs">
          <form
            onSubmit={handleConvert}
            className="flex max-h-[90dvh] w-full max-w-sm flex-col overflow-hidden rounded-3xl border border-[#E6DDD0] bg-white text-xs shadow-2xl"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-[#F3EDE4] px-5 py-3.5">
              <div>
                <h3 className="font-serif text-lg font-bold text-[#1C1917]">Convert to Tax Invoice</h3>
                <p className="text-[11px] text-[#78716C]">{convertingRow.estimate_number}</p>
              </div>
              <button
                type="button"
                onClick={() => setConvertingRow(null)}
                aria-label="Close convert modal"
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-[#78716C] hover:bg-[#FAF7F2]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-4 px-5 py-4">

            <div className="flex items-center justify-between rounded-xl bg-[#FAF7F2] px-3.5 py-2.5 font-bold">
              <span>Grand Total</span>
              <span className="font-mono text-base">{formatInr(convertingRow.grand_total)}</span>
            </div>

            {convertErr && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700">
                {convertErr}
              </div>
            )}

            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ["upi", "UPI"],
                  ["cash", "Cash"],
                  ["upi_cash", "Split"],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setPayMode(m)}
                  className={`min-h-[40px] rounded-xl border font-bold ${
                    payMode === m
                      ? "border-[#1C1917] bg-[#1C1917] text-white"
                      : "border-[#E6DDD0] bg-[#FAF7F2] text-[#1C1917]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {payMode === "upi_cash" && (
              <div className="grid grid-cols-2 gap-2">
                <label>
                  <span className="font-semibold text-emerald-900">UPI (₹)</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={upiAmt}
                    onChange={(e) => setUpiAmt(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-xl border border-emerald-200 px-2.5 font-mono font-bold"
                  />
                </label>
                <label>
                  <span className="font-semibold text-amber-900">Cash (₹)</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={cashAmt}
                    onChange={(e) => setCashAmt(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-xl border border-amber-200 px-2.5 font-mono font-bold"
                  />
                </label>
              </div>
            )}

            </div>
            <div className="safe-pb shrink-0 border-t border-[#F3EDE4] px-5 py-3">
              <button
                type="submit"
                disabled={convertBusy}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#B45309] font-bold text-white disabled:opacity-50"
              >
                {convertBusy && <Loader2 className="h-4 w-4 animate-spin" />}
                Confirm &amp; Issue Bill
              </button>
            </div>
          </form>
        </div>
      )}

      {slipData && (
        <ThermalEstimateSlip
          asModal
          data={slipData}
          paperWidth={shopConfig?.receipt_paper_width === "58mm" ? "58mm" : "80mm"}
          onClose={() => setSlipData(null)}
        />
      )}
    </div>
  );
}
