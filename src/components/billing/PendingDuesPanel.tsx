"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Loader2,
  Search,
  AlertCircle,
  CheckCircle2,
  Printer,
  Share2,
  IndianRupee,
  QrCode,
  Clock,
  X,
} from "lucide-react";
import { formatInr, round2 } from "@/lib/billing-math";
import { extractApiError } from "@/lib/api/client";
import { buildWhatsAppBillUrl } from "@/lib/whatsapp";
import { useToast } from "@/components/layout/ToastProvider";
import { UpiQrModal } from "@/components/billing/UpiQrModal";
import {
  ThermalReceiptSlip,
  type ThermalReceiptData,
} from "@/components/billing/ThermalReceiptSlip";

interface PaymentHistoryEntry {
  paid_at?: string | null;
  method: string;
  amount: number;
  is_settlement?: boolean;
  note?: string | null;
}

export interface DueInvoiceDto {
  id: string;
  invoice_number: string;
  transaction_id?: string | null;
  public_token?: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  customer_gstin?: string | null;
  created_at: string;
  grand_total: number;
  amount_paid: number;
  balance_due: number;
  due_at: string | null;
  payment_status: string;
  payment_note?: string | null;
  invoice_type?: string;
  supply_type?: string;
  subtotal?: number;
  discount_amount?: number;
  tax_amount?: number;
  payment_history?: PaymentHistoryEntry[];
  items?: Array<{
    description_snapshot?: string;
    description?: string;
    size_snapshot?: string | null;
    hsn_code?: string | null;
    hsn_snapshot?: string | null;
    qty: number;
    unit_price: number;
    discount_amount?: number;
    tax_rate?: number;
    tax_amount?: number;
    cgst_amount?: number;
    sgst_amount?: number;
    igst_amount?: number;
    line_total: number;
  }>;
}

interface PendingDuesPanelProps {
  shopConfig?: {
    shop_name?: string;
    shop_address?: string | null;
    shop_phone?: string | null;
    upi_id?: string | null;
    gstin?: string | null;
    billing_mode?: string;
    receipt_paper_width?: "58mm" | "80mm" | "a4";
    receipt_footer?: string | null;
  };
  onCountChange?: (totalCount: number, overdueCount: number) => void;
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

function isOverdue(dueAt?: string | null): boolean {
  if (!dueAt) return false;
  return new Date(dueAt).getTime() < Date.now();
}

export function PendingDuesPanel({ shopConfig, onCountChange }: PendingDuesPanelProps) {
  const { pushToast } = useToast();
  const [dues, setDues] = useState<DueInvoiceDto[]>([]);
  const [summary, setSummary] = useState({
    total_pending_count: 0,
    total_balance_due: 0,
    overdue_count: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  // Collect Balance modal state
  const [activeDue, setActiveDue] = useState<DueInvoiceDto | null>(null);
  const [collectMode, setCollectMode] = useState<"cash" | "upi" | "upi_cash">("upi");
  const [collectAmount, setCollectAmount] = useState("");
  const [collectUpiAmt, setCollectUpiAmt] = useState("");
  const [collectCashAmt, setCollectCashAmt] = useState("");
  const [collectNote, setCollectNote] = useState("");
  const [newDueAt, setNewDueAt] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [collectError, setCollectError] = useState<string | null>(null);
  const [showQrModal, setShowQrModal] = useState(false);

  // Slip & Post-collection success state
  const [slipData, setSlipData] = useState<ThermalReceiptData | null>(null);
  const [settledResult, setSettledResult] = useState<{
    invoice: DueInvoiceDto;
    receiptUrl: string;
    collectedAmount: number;
    remainingBalance: number;
  } | null>(null);

  const loadDues = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/billing/dues", { cache: "no-store" });
      const json = (await res.json().catch(() => null)) as {
        dues?: DueInvoiceDto[];
        summary?: typeof summary;
        error?: unknown;
      } | null;
      if (!res.ok) {
        throw new Error(extractApiError(json, "Failed to load pending dues").message);
      }
      const list = json?.dues ?? [];
      const sum = json?.summary ?? {
        total_pending_count: list.length,
        total_balance_due: round2(list.reduce((s, d) => s + Number(d.balance_due ?? 0), 0)),
        overdue_count: list.filter((d) => isOverdue(d.due_at)).length,
      };
      setDues(list);
      setSummary(sum);
      onCountChange?.(sum.total_pending_count, sum.overdue_count);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load pending dues");
    } finally {
      setLoading(false);
    }
  }, [onCountChange]);

  useEffect(() => {
    void loadDues();
  }, [loadDues]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return dues;
    return dues.filter(
      (d) =>
        (d.customer_name || "").toLowerCase().includes(q) ||
        (d.customer_phone || "").toLowerCase().includes(q) ||
        (d.invoice_number || "").toLowerCase().includes(q) ||
        (d.transaction_id || "").toLowerCase().includes(q)
    );
  }, [dues, query]);

  function openCollectModal(due: DueInvoiceDto) {
    setActiveDue(due);
    setSettledResult(null);
    setCollectError(null);
    setCollectMode("upi");
    setCollectAmount(String(due.balance_due));
    setCollectUpiAmt(String(round2(due.balance_due / 2)));
    setCollectCashAmt(String(round2(due.balance_due - round2(due.balance_due / 2))));
    setCollectNote("");
    setNewDueAt("");
  }

  function toReceiptData(due: DueInvoiceDto, overrideReceiptUrl?: string): ThermalReceiptData {
    const receiptPath =
      overrideReceiptUrl || (due.public_token ? `/r/${due.public_token}` : null);
    return {
      shopName: shopConfig?.shop_name || "Boutique",
      shopAddress: shopConfig?.shop_address ?? null,
      shopPhone: shopConfig?.shop_phone ?? null,
      shopGstin: shopConfig?.gstin ?? null,
      upiId: shopConfig?.upi_id ?? null,
      receiptFooter: shopConfig?.receipt_footer ?? null,
      invoiceType: due.invoice_type || shopConfig?.billing_mode || "simple_receipt",
      supplyType: due.supply_type || "intra_state",
      invoiceNumber: due.invoice_number,
      transactionId: due.transaction_id ?? null,
      billedAt: due.created_at,
      customerName: due.customer_name,
      customerPhone: due.customer_phone,
      customerGstin: due.customer_gstin ?? null,
      items: (due.items ?? []).map((it) => ({
        description: it.description_snapshot || it.description || "Item",
        size: it.size_snapshot ?? null,
        hsn_code: it.hsn_code || it.hsn_snapshot || null,
        qty: Number(it.qty ?? 1),
        unit_price: Number(it.unit_price ?? 0),
        discount_amount: Number(it.discount_amount ?? 0),
        tax_rate: Number(it.tax_rate ?? 0),
        tax_amount: Number(it.tax_amount ?? 0),
        cgst_amount: Number(it.cgst_amount ?? 0),
        sgst_amount: Number(it.sgst_amount ?? 0),
        igst_amount: Number(it.igst_amount ?? 0),
        line_total: Number(it.line_total ?? 0),
      })),
      subtotal: Number(due.subtotal ?? due.grand_total),
      discountTotal: Number(due.discount_amount ?? 0),
      taxTotal: Number(due.tax_amount ?? 0),
      grandTotal: Number(due.grand_total),
      amountPaid: Number(due.amount_paid),
      balanceDue: Number(due.balance_due),
      dueAt: due.due_at,
      paymentNote: due.payment_note ?? null,
      paymentHistory: due.payment_history ?? [],
      receiptUrl: receiptPath,
    };
  }

  function buildReminderLink(due: DueInvoiceDto): string {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const receiptUrl = due.public_token ? `${origin}/r/${due.public_token}` : origin;
    return buildWhatsAppBillUrl({
      phone: due.customer_phone || "",
      shopName: shopConfig?.shop_name || "Boutique",
      invoiceNumber: due.invoice_number,
      billedAtIst: formatIst(due.created_at),
      grandTotal: due.grand_total,
      amountPaid: due.amount_paid,
      balanceDue: due.balance_due,
      dueAtIst: due.due_at ? formatIst(due.due_at) : null,
      receiptUrl,
      mode: "reminder",
    });
  }

  const parsedSingleAmt = round2(Math.max(0, Number(collectAmount || 0)));
  const parsedSplitUpi = round2(Math.max(0, Number(collectUpiAmt || 0)));
  const parsedSplitCash = round2(Math.max(0, Number(collectCashAmt || 0)));
  const effectiveCollectTotal =
    collectMode === "upi_cash" ? round2(parsedSplitUpi + parsedSplitCash) : parsedSingleAmt;
  const effectiveUpiAmount =
    collectMode === "upi" ? parsedSingleAmt : collectMode === "upi_cash" ? parsedSplitUpi : 0;

  async function handleCollectSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!activeDue) return;
    setCollectError(null);

    if (effectiveCollectTotal <= 0) {
      setCollectError("Enter a collection amount greater than ₹0.");
      return;
    }
    if (effectiveCollectTotal > Number(activeDue.balance_due) + 0.01) {
      setCollectError(`Amount cannot exceed balance due (${formatInr(activeDue.balance_due)}).`);
      return;
    }
    if (collectMode === "upi_cash" && (parsedSplitUpi <= 0 || parsedSplitCash <= 0)) {
      setCollectError("Both UPI and Cash amounts must be greater than ₹0 for split payment.");
      return;
    }

    const payments: Array<{ method: "cash" | "upi"; amount: number }> = [];
    if (collectMode === "cash") {
      payments.push({ method: "cash", amount: parsedSingleAmt });
    } else if (collectMode === "upi") {
      payments.push({ method: "upi", amount: parsedSingleAmt });
    } else {
      payments.push({ method: "upi", amount: parsedSplitUpi });
      payments.push({ method: "cash", amount: parsedSplitCash });
    }

    setSubmitting(true);
    try {
      const res = await fetch(
        `/api/billing/invoices/${encodeURIComponent(activeDue.id)}/collect-balance`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            payments,
            note: collectNote.trim() || null,
            new_due_at:
              newDueAt && effectiveCollectTotal < Number(activeDue.balance_due) - 0.01
                ? new Date(`${newDueAt}:00+05:30`).toISOString()
                : null,
          }),
        }
      );
      const json = (await res.json().catch(() => null)) as {
        error?: unknown;
        invoice?: Partial<DueInvoiceDto>;
        payment_history?: PaymentHistoryEntry[];
        receipt_url?: string;
        balance_due?: number;
        amount_paid?: number;
        due_at?: string | null;
      } | null;
      if (!res.ok || !json) {
        throw new Error(extractApiError(json, "Failed to collect balance").message);
      }

      const newBalance = Number(
        json.balance_due ?? json.invoice?.balance_due ?? Math.max(0, activeDue.balance_due - effectiveCollectTotal)
      );
      const newPaid = Number(
        json.amount_paid ?? json.invoice?.amount_paid ?? activeDue.amount_paid + effectiveCollectTotal
      );
      const updatedDue: DueInvoiceDto = {
        ...activeDue,
        ...(json.invoice ?? {}),
        amount_paid: newPaid,
        balance_due: newBalance,
        due_at: json.due_at !== undefined ? json.due_at : json.invoice?.due_at ?? activeDue.due_at,
        payment_history: json.payment_history ?? activeDue.payment_history ?? [],
      };
      const receiptUrl =
        json.receipt_url || (updatedDue.public_token ? `/r/${updatedDue.public_token}` : "");

      setSettledResult({
        invoice: updatedDue,
        receiptUrl,
        collectedAmount: effectiveCollectTotal,
        remainingBalance: newBalance,
      });
      pushToast(
        newBalance <= 0.01
          ? `Settled ${activeDue.invoice_number} in full!`
          : `Collected ${formatInr(effectiveCollectTotal)} on ${activeDue.invoice_number}`
      );
      void loadDues();
    } catch (err) {
      setCollectError(err instanceof Error ? err.message : "Failed to collect balance");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* KPI Strip */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-[#E6DDD0] bg-white p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#78716C]">
            Pending Bills
          </p>
          <p className="mt-1 font-mono text-2xl font-bold text-[#1C1917]">
            {summary.total_pending_count}
          </p>
        </div>
        <div className="rounded-2xl border border-amber-200 bg-[#FFFBEB] p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-800">
            Total Balance Due
          </p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-amber-950">
            {formatInr(summary.total_balance_due)}
          </p>
        </div>
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-rose-800">
            Overdue Bills
          </p>
          <p className="mt-1 font-mono text-2xl font-bold text-rose-900">
            {summary.overdue_count}
          </p>
        </div>
      </div>

      {/* Search */}
      <div className="flex items-center gap-2 rounded-2xl border border-[#E6DDD0] bg-white px-3.5 py-2.5">
        <Search className="h-4 w-4 text-[#78716C]" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search customer name, phone, or invoice #"
          className="flex-1 bg-transparent text-xs outline-none"
        />
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
          <AlertCircle className="h-4 w-4 shrink-0" /> {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-[#E6DDD0] bg-white py-12 text-xs text-[#78716C]">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading pending dues...
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-[#E6DDD0] bg-white py-12 text-center text-xs text-[#78716C]">
          {query ? "No pending dues match your search." : "No pending balances right now. All bills are settled!"}
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map((due) => {
            const overdue = isOverdue(due.due_at);
            return (
              <div
                key={due.id}
                className={`rounded-2xl border bg-white p-4 transition ${
                  overdue ? "border-rose-300 bg-rose-50/30" : "border-[#E6DDD0]"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-bold text-[#1C1917]">
                        {due.invoice_number}
                      </span>
                      {overdue ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                          <Clock className="h-2.5 w-2.5" /> Overdue
                        </span>
                      ) : (
                        <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-900">
                          {due.payment_status === "unpaid" ? "Unpaid" : "Partial"}
                        </span>
                      )}
                    </div>
                    <p className="text-xs font-semibold text-[#1C1917]">
                      {due.customer_name || "Customer"}{" "}
                      {due.customer_phone && (
                        <span className="font-mono font-normal text-[#78716C]">
                          · {due.customer_phone}
                        </span>
                      )}
                    </p>
                    <p className="text-[11px] text-[#78716C]">
                      Billed: {formatIst(due.created_at)}
                      {due.due_at && (
                        <>
                          {" "}
                          ·{" "}
                          <span className={overdue ? "font-bold text-rose-700" : "font-medium"}>
                            Due: {formatIst(due.due_at)}
                          </span>
                        </>
                      )}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-right text-xs tabular-nums">
                    <div>
                      <p className="text-[10px] text-[#78716C]">Total</p>
                      <p className="font-semibold text-[#1C1917]">{formatInr(due.grand_total)}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-[#78716C]">Paid</p>
                      <p className="font-semibold text-emerald-700">{formatInr(due.amount_paid)}</p>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold text-amber-900">Balance Due</p>
                      <p className="font-mono text-base font-bold text-[#B45309]">
                        {formatInr(due.balance_due)}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2 border-t border-[#F3EDE4] pt-3 sm:flex sm:flex-wrap">
                  <button
                    type="button"
                    onClick={() => openCollectModal(due)}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#B45309] px-3.5 text-xs font-bold text-white"
                  >
                    <IndianRupee className="h-3.5 w-3.5 shrink-0" /> Collect Balance
                  </button>
                  {due.customer_phone && (
                    <a
                      href={buildReminderLink(due)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-bold text-white"
                    >
                      <Share2 className="h-3.5 w-3.5 shrink-0" /> WhatsApp
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => setSlipData(toReceiptData(due))}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[#E6DDD0] bg-[#FAF7F2] px-3.5 text-xs font-semibold text-[#1C1917]"
                  >
                    <Printer className="h-3.5 w-3.5 shrink-0" /> Print Slip
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Collect Balance Modal */}
      {activeDue && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3 sm:p-4 backdrop-blur-xs">
          <div className="safe-pb max-h-[90dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-3xl border border-[#E6DDD0] bg-white p-5 shadow-2xl">
            {settledResult ? (
              <div className="space-y-4 text-center">
                <CheckCircle2 className="mx-auto h-11 w-11 text-emerald-600" />
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                    {settledResult.remainingBalance <= 0.01 ? "Settled in Full" : "Installment Recorded"}
                  </p>
                  <p className="mt-1 font-mono text-xl font-bold text-[#1C1917]">
                    {settledResult.invoice.invoice_number}
                  </p>
                  <p className="mt-1 text-xs text-[#78716C]">
                    Collected{" "}
                    <span className="font-bold text-emerald-700">
                      {formatInr(settledResult.collectedAmount)}
                    </span>{" "}
                    · Remaining{" "}
                    <span className="font-bold text-[#B45309]">
                      {formatInr(settledResult.remainingBalance)}
                    </span>
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSlipData(toReceiptData(settledResult.invoice, settledResult.receiptUrl));
                      setActiveDue(null);
                      setSettledResult(null);
                    }}
                    className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-[#1C1917] text-xs font-bold text-white"
                  >
                    <Printer className="h-4 w-4" /> Print Slip
                  </button>
                  <a
                    href={buildWhatsAppBillUrl({
                      phone: settledResult.invoice.customer_phone || "",
                      shopName: shopConfig?.shop_name || "Boutique",
                      invoiceNumber: settledResult.invoice.invoice_number,
                      grandTotal: settledResult.invoice.grand_total,
                      amountPaid: settledResult.invoice.amount_paid,
                      balanceDue: settledResult.remainingBalance,
                      dueAtIst: settledResult.invoice.due_at
                        ? formatIst(settledResult.invoice.due_at)
                        : null,
                      receiptUrl:
                        typeof window !== "undefined"
                          ? `${window.location.origin}${settledResult.receiptUrl}`
                          : settledResult.receiptUrl,
                      mode: "receipt",
                    })}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 text-xs font-bold text-white"
                  >
                    <Share2 className="h-4 w-4" /> WhatsApp
                  </a>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setActiveDue(null);
                    setSettledResult(null);
                  }}
                  className="min-h-[40px] w-full rounded-xl border border-[#E6DDD0] text-xs font-semibold text-[#1C1917]"
                >
                  Close
                </button>
              </div>
            ) : (
              <form onSubmit={handleCollectSubmit} className="space-y-3.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="font-serif text-lg font-bold text-[#1C1917]">Collect Balance</h3>
                    <p className="text-[11px] text-[#78716C]">
                      {activeDue.invoice_number} · {activeDue.customer_name || "Customer"}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveDue(null)}
                    className="rounded-lg p-1 text-[#78716C] hover:bg-[#FAF7F2]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="flex items-center justify-between rounded-xl border border-amber-200 bg-[#FFFBEB] px-3.5 py-2.5">
                  <span className="font-semibold text-amber-900">Balance Due</span>
                  <span className="font-mono text-lg font-bold text-[#B45309]">
                    {formatInr(activeDue.balance_due)}
                  </span>
                </div>

                {collectError && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700">
                    {collectError}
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
                      onClick={() => setCollectMode(m)}
                      className={`min-h-[40px] rounded-xl border font-bold ${
                        collectMode === m
                          ? "border-[#1C1917] bg-[#1C1917] text-white"
                          : "border-[#E6DDD0] bg-[#FAF7F2] text-[#1C1917]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {collectMode !== "upi_cash" ? (
                  <div>
                    <div className="flex items-center justify-between">
                      <label className="font-semibold">Amount Collecting (₹)</label>
                      <button
                        type="button"
                        onClick={() => setCollectAmount(String(activeDue.balance_due))}
                        className="text-[10px] font-bold text-[#B45309] underline"
                      >
                        Full Balance
                      </button>
                    </div>
                    <input
                      type="number"
                      min="0.01"
                      max={activeDue.balance_due}
                      step="0.01"
                      value={collectAmount}
                      onChange={(e) => setCollectAmount(e.target.value)}
                      className="mt-1 min-h-[42px] w-full rounded-xl border border-[#E6DDD0] px-3 font-mono text-sm font-bold"
                    />
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    <label>
                      <span className="font-semibold text-emerald-900">UPI (₹)</span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={collectUpiAmt}
                        onChange={(e) => setCollectUpiAmt(e.target.value)}
                        className="mt-1 min-h-[40px] w-full rounded-xl border border-emerald-200 px-2.5 font-mono font-bold"
                      />
                    </label>
                    <label>
                      <span className="font-semibold text-amber-900">Cash (₹)</span>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={collectCashAmt}
                        onChange={(e) => setCollectCashAmt(e.target.value)}
                        className="mt-1 min-h-[40px] w-full rounded-xl border border-amber-200 px-2.5 font-mono font-bold"
                      />
                    </label>
                  </div>
                )}

                {effectiveUpiAmount > 0 && shopConfig?.upi_id && (
                  <button
                    type="button"
                    onClick={() => setShowQrModal(true)}
                    className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 font-bold text-emerald-900"
                  >
                    <QrCode className="h-4 w-4" /> Show UPI QR for {formatInr(effectiveUpiAmount)}
                  </button>
                )}

                {effectiveCollectTotal < Number(activeDue.balance_due) - 0.01 && (
                  <div>
                    <label className="font-semibold">New Due Date / Time (optional)</label>
                    <input
                      type="datetime-local"
                      value={newDueAt}
                      onChange={(e) => setNewDueAt(e.target.value)}
                      className="mt-1 min-h-[40px] w-full rounded-xl border border-[#E6DDD0] px-3"
                    />
                  </div>
                )}

                <div>
                  <label className="font-semibold">Note (optional)</label>
                  <input
                    type="text"
                    value={collectNote}
                    onChange={(e) => setCollectNote(e.target.value)}
                    placeholder="e.g. Received via PhonePe ref #1234"
                    className="mt-1 min-h-[40px] w-full rounded-xl border border-[#E6DDD0] px-3"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#B45309] font-bold text-white disabled:opacity-50"
                >
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  Record Collection · {formatInr(effectiveCollectTotal)}
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {showQrModal && activeDue && shopConfig?.upi_id && (
        <UpiQrModal
          open={showQrModal}
          onClose={() => setShowQrModal(false)}
          upiId={shopConfig.upi_id}
          shopName={shopConfig.shop_name || "Boutique"}
          amount={effectiveUpiAmount}
          note={`Balance ${activeDue.invoice_number}`}
          title="Collect Balance via UPI"
        />
      )}

      {slipData && (
        <ThermalReceiptSlip
          asModal
          data={slipData}
          paperWidth={shopConfig?.receipt_paper_width || "80mm"}
          onClose={() => setSlipData(null)}
        />
      )}
    </div>
  );
}
