"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, RotateCcw, Search, CheckCircle2, AlertCircle, Printer } from "lucide-react";
import { formatInr } from "@/lib/billing-math";

interface InvoiceItemRow {
  id: string;
  dress_item_id: string | null;
  tag_code_snapshot: string | null;
  description_snapshot: string;
  size_snapshot: string | null;
  qty: number;
  unit_price: number;
  line_total: number;
  net_paid_amount: number | null;
  line_status: string;
  returned_at: string | null;
}

interface InvoiceRow {
  id: string;
  transaction_id: string;
  public_token: string;
  invoice_number: string;
  customer_name: string | null;
  customer_phone: string | null;
  payment_mode: string | null;
  grand_total: number;
  discount_amount: number;
  status: string;
  created_at: string;
  invoice_items: InvoiceItemRow[];
  invoice_payments: Array<{ method: string; amount: number }>;
}

export function ReturnsBillsPanel({ initialQuery = "" }: { initialQuery?: string }) {
  const [q, setQ] = useState(initialQuery);
  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [activeReturn, setActiveReturn] = useState<{
    invoice: InvoiceRow;
    item: InvoiceItemRow;
  } | null>(null);
  const [qrCondition, setQrCondition] = useState<"lost_or_torn" | "already_unclipped" | "intact_reattached">("lost_or_torn");
  const [refundMethod, setRefundMethod] = useState<"cash" | "upi" | "store_credit">("cash");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const search = useCallback(async (queryText: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/billing/invoices/lookup?q=${encodeURIComponent(queryText)}`, {
        cache: "no-store",
      });
      const json = (await res.json()) as { invoices?: InvoiceRow[]; error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to load bills");
      setInvoices(json.invoices ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load bills");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void search(initialQuery);
  }, [initialQuery, search]);

  async function confirmReturn() {
    if (!activeReturn) return;
    setSubmitting(true);
    setError(null);
    setToast(null);
    try {
      const res = await fetch("/api/billing/return", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          invoice_id: activeReturn.invoice.id,
          invoice_item_id: activeReturn.item.id,
          refund_method: refundMethod,
          qr_tag_condition: qrCondition,
          lookup_method: "transaction_id",
          reason: reason.trim() || undefined,
        }),
      });
      const json = (await res.json()) as {
        error?: string;
        refund_amount?: number;
        needs_new_qr?: boolean;
      };
      if (!res.ok) throw new Error(json.error || "Return failed");
      setToast(
        `Returned ${activeReturn.item.description_snapshot} · Refund ${formatInr(
          Number(json.refund_amount ?? 0)
        )} (${refundMethod})${
          json.needs_new_qr ? " — Item flagged as Needs QR in Intake." : "."
        }`
      );
      setActiveReturn(null);
      setReason("");
      await search(q);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Return failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void search(q);
        }}
        className="flex gap-2 rounded-2xl border border-[#E6DDD0] bg-white p-3"
      >
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#78716C]" />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Enter Transaction ID (TXN-VRN-000001), Mobile Number, or Tag ID..."
            className="min-h-[44px] w-full rounded-xl border border-[#E6DDD0] pl-9 pr-3 text-xs outline-none focus:border-[#B45309]"
          />
        </div>
        <button
          type="submit"
          className="min-h-[44px] rounded-xl bg-[#1C1917] px-5 text-xs font-semibold text-white"
        >
          Lookup
        </button>
      </form>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700">
          <AlertCircle className="h-4 w-4 shrink-0" /> {error}
        </div>
      )}
      {toast && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" /> {toast}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#78716C]">
          <Loader2 className="h-4 w-4 animate-spin" /> Searching invoices...
        </div>
      ) : invoices.length === 0 ? (
        <div className="rounded-2xl border border-[#E6DDD0] bg-white py-12 text-center text-xs text-[#78716C]">
          No matching bills found.
        </div>
      ) : (
        <div className="space-y-3">
          {invoices.map((inv) => (
            <div key={inv.id} className="overflow-hidden rounded-2xl border border-[#E6DDD0] bg-white">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6DDD0] bg-[#FAF7F2] px-4 py-3 text-xs">
                <div>
                  <span className="font-mono text-sm font-bold text-[#1C1917]">
                    {inv.transaction_id || inv.invoice_number}
                  </span>
                  <span className="ml-2 rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold uppercase border border-[#E6DDD0]">
                    {inv.status.replace("_", " ")}
                  </span>
                  <p className="mt-0.5 text-[11px] text-[#78716C]">
                    {[inv.customer_name, inv.customer_phone].filter(Boolean).join(" · ") || "Walk-in"} ·{" "}
                    {new Date(inv.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <div className="text-right tabular-nums">
                    <p className="text-sm font-bold text-[#1C1917]">{formatInr(inv.grand_total)}</p>
                    <p className="text-[10px] text-[#78716C]">
                      {(inv.invoice_payments ?? [])
                        .map((p) => `${p.method.toUpperCase()}: ${formatInr(p.amount)}`)
                        .join(" · ")}
                    </p>
                  </div>
                  <Link
                    href={`/r/${inv.public_token}`}
                    target="_blank"
                    className="inline-flex h-9 items-center gap-1 rounded-xl border border-[#E6DDD0] bg-white px-3 text-[11px] font-semibold text-[#1C1917]"
                  >
                    <Printer className="h-3.5 w-3.5" /> Receipt
                  </Link>
                </div>
              </div>

              <div className="divide-y divide-[#E6DDD0]">
                {(inv.invoice_items ?? []).map((it) => {
                  const isReturned = it.line_status === "returned" || Boolean(it.returned_at);
                  const paid = Number(it.net_paid_amount ?? it.line_total);
                  return (
                    <div key={it.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs">
                      <div className={isReturned ? "opacity-55 line-through" : undefined}>
                        <p className="font-semibold">{it.description_snapshot}</p>
                        <p className="font-mono text-[10px] text-[#78716C]">
                          {[it.tag_code_snapshot, it.size_snapshot ? `Size ${it.size_snapshot}` : null]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-bold tabular-nums">{formatInr(paid)}</span>
                        {isReturned ? (
                          <span className="rounded-full bg-rose-50 px-2.5 py-1 text-[10px] font-bold text-rose-700">
                            Returned
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setActiveReturn({ invoice: inv, item: it })}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-3 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                          >
                            <RotateCcw className="h-3.5 w-3.5" /> Return Item
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Return Modal */}
      {activeReturn && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md space-y-4 rounded-3xl border border-[#E6DDD0] bg-white p-6 shadow-xl">
            <div>
              <h2 className="font-serif text-xl font-bold text-[#1C1917]">Process Item Return</h2>
              <p className="text-xs text-[#78716C]">
                {activeReturn.invoice.transaction_id} · {activeReturn.item.description_snapshot}
              </p>
            </div>

            <div className="rounded-xl bg-[#FAF7F2] px-3 py-2 text-xs flex justify-between">
              <span className="text-[#78716C]">Exact Refund Amount</span>
              <strong className="tabular-nums text-[#1C1917]">
                {formatInr(Number(activeReturn.item.net_paid_amount ?? activeReturn.item.line_total))}
              </strong>
            </div>

            <div className="space-y-1.5 text-xs">
              <label className="font-semibold text-[#1C1917]">QR Hang-Tag Condition</label>
              <select
                value={qrCondition}
                onChange={(e) => setQrCondition(e.target.value as typeof qrCondition)}
                className="min-h-[42px] w-full rounded-xl border border-[#E6DDD0] bg-white px-3 text-xs"
              >
                <option value="lost_or_torn">Tag Lost / Torn (Marks damaged → Needs New QR)</option>
                <option value="already_unclipped">Tag Already Unclipped (Needs New QR)</option>
                <option value="intact_reattached">Tag Intact &amp; Reattached</option>
              </select>
            </div>

            <div className="space-y-1.5 text-xs">
              <label className="font-semibold text-[#1C1917]">Refund Mode</label>
              <div className="grid grid-cols-3 gap-2">
                {(["cash", "upi", "store_credit"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setRefundMethod(m)}
                    className={`min-h-[40px] rounded-xl border text-xs font-semibold capitalize ${
                      refundMethod === m
                        ? "border-[#1C1917] bg-[#1C1917] text-white"
                        : "border-[#E6DDD0] bg-white text-[#1C1917]"
                    }`}
                  >
                    {m.replace("_", " ")}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5 text-xs">
              <label className="font-semibold text-[#1C1917]">Reason (optional)</label>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Size issue, defect, customer changed mind..."
                className="min-h-[40px] w-full rounded-xl border border-[#E6DDD0] px-3 text-xs"
              />
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setActiveReturn(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-[#E6DDD0] text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void confirmReturn()}
                className="flex-1 min-h-[44px] rounded-xl bg-[#B45309] text-xs font-semibold text-white disabled:opacity-60"
              >
                {submitting ? "Processing..." : "Confirm Return"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
