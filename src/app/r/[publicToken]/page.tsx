"use client";

import { use, useEffect, useState } from "react";
import QRCode from "qrcode";
import { Loader2, Printer, Share2, CheckCircle2, Clock } from "lucide-react";
import { formatInr } from "@/lib/billing-math";
import { formatShortDate } from "@/lib/utils";
import type { PublicReceiptResponse } from "@/types/database";

interface ExtendedPublicReceipt extends PublicReceiptResponse {
  shop: PublicReceiptResponse["shop"] & {
    receipt_footer?: string | null;
  };
  invoice: PublicReceiptResponse["invoice"] & {
    customer_email?: string | null;
    payment_status?: string;
    amount_paid?: number;
    balance_due?: number;
    due_at?: string | null;
    settled_at?: string | null;
    payment_note?: string | null;
    supply_type?: string | null;
  };
  items: Array<
    PublicReceiptResponse["items"][number] & {
      hsn_code?: string | null;
      cgst_amount?: number;
      sgst_amount?: number;
      igst_amount?: number;
    }
  >;
  payment_history?: Array<{
    paid_at?: string | null;
    method: string;
    amount: number;
    is_settlement?: boolean;
  }>;
}

function formatIstDateTime(iso?: string | null): string {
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

export default function ReceiptPublicPage({
  params,
}: {
  params: Promise<{ publicToken: string }>;
}) {
  const { publicToken } = use(params);
  const [data, setData] = useState<ExtendedPublicReceipt | null>(null);
  const [loading, setLoading] = useState(true);
  const [txnQrDataUrl, setTxnQrDataUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch(`/api/public/receipts/${encodeURIComponent(publicToken)}`, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as ExtendedPublicReceipt;
      })
      .then((d) => {
        if (active) setData(d);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [publicToken]);

  const txnId =
    data?.invoice.transaction_id || data?.invoice.invoice_number || "";

  useEffect(() => {
    if (!txnId) return;
    let active = true;
    QRCode.toDataURL(txnId, { margin: 1, width: 120 })
      .then((url) => {
        if (active) setTxnQrDataUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [txnId]);

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[var(--bg)]">
        <Loader2 className="h-5 w-5 animate-spin text-[var(--accent)]" />
      </main>
    );
  }

  if (!data) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[var(--bg)] p-6 text-center">
        <div className="rounded-3xl border border-[var(--line)] bg-white p-8">
          <h1 className="text-lg font-bold">Receipt not found</h1>
          <p className="mt-1 text-xs text-[var(--muted)]">This receipt link may be invalid.</p>
        </div>
      </main>
    );
  }

  const { shop, invoice, items, payments } = data;
  const isTax = invoice.invoice_type === "tax_invoice";
  const balanceDue = Number(invoice.balance_due ?? 0);
  const amountPaid =
    invoice.amount_paid !== undefined && invoice.amount_paid !== null
      ? Number(invoice.amount_paid)
      : Math.max(0, Number(invoice.grand_total) - balanceDue);
  const isPartial = balanceDue > 0.01;
  const isInterState = invoice.supply_type === "inter_state";
  const paymentHistory =
    data.payment_history && data.payment_history.length > 0
      ? data.payment_history
      : payments.map((p) => ({
          paid_at: invoice.created_at,
          method: p.method,
          amount: p.amount,
          is_settlement: false,
        }));

  const totalCgst = items.reduce((s, it) => s + Number(it.cgst_amount ?? 0), 0);
  const totalSgst = items.reduce((s, it) => s + Number(it.sgst_amount ?? 0), 0);
  const totalIgst = items.reduce((s, it) => s + Number(it.igst_amount ?? 0), 0);

  function handleWhatsAppShare() {
    const url = window.location.href;
    const text = isPartial
      ? `Receipt from ${shop.name} · Bill ${invoice.invoice_number} · Total ${formatInr(
          invoice.grand_total
        )} · Paid ${formatInr(amountPaid)} · Balance Due ${formatInr(balanceDue)}. View: ${url}`
      : `Thank you for shopping at ${shop.name}! Transaction ID ${txnId} · Bill ${invoice.invoice_number} · Total ${formatInr(
          invoice.grand_total
        )}. View receipt: ${url}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
  }

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] px-4 py-6">
      <div className="no-print mx-auto mb-4 flex max-w-md justify-end gap-2">
        <button
          type="button"
          onClick={handleWhatsAppShare}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#059669] px-3.5 text-xs font-bold text-white"
        >
          <Share2 className="h-3.5 w-3.5" />
          WhatsApp
        </button>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[var(--ink-primary)] px-3.5 text-xs font-bold text-white"
        >
          <Printer className="h-3.5 w-3.5" />
          Print Receipt
        </button>
      </div>

      <article className="receipt-paper receipt-serrated mx-auto max-w-md rounded-t-2xl border border-b-0 border-[var(--border-warm)] bg-white p-6 pb-8 shadow-[0_8px_28px_rgba(28,25,23,0.06)]">
        <header className="pb-4 text-center">
          <h1 className="font-serif text-3xl font-bold tracking-tight text-[var(--ink-primary)]">
            {shop.name}
          </h1>
          {shop.address && <p className="mt-1 text-xs text-[var(--ink-muted)]">{shop.address}</p>}
          {shop.phone && <p className="text-xs text-[var(--ink-muted)]">Ph: {shop.phone}</p>}
          {isTax && shop.gstin && (
            <p className="mt-1 font-mono text-[11px] font-semibold text-[var(--ink-primary)]">
              GSTIN: {shop.gstin}
            </p>
          )}
          <div className="mt-2.5 flex flex-wrap items-center justify-center gap-1.5">
            <span className="inline-block rounded-full border border-[var(--border-warm)] bg-[var(--bg-surface)] px-3 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#B45309]">
              {isTax ? "Tax Invoice" : "Bill of Supply"}
            </span>
            {isPartial ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-3 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-900">
                <Clock className="h-3 w-3" /> Partial Due · {formatInr(balanceDue)}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-800">
                <CheckCircle2 className="h-3 w-3" /> Paid in Full
              </span>
            )}
          </div>
        </header>

        <div className="stitch-divider" />

        <section className="grid grid-cols-2 gap-2 py-3 text-xs">
          <div className="col-span-2 flex items-center justify-between rounded-xl border border-[#E6DDD0] bg-[#FAF7F2] px-3 py-2">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wide text-[#78716C]">
                Transaction ID (Keep for Returns)
              </p>
              <p className="font-mono text-sm font-bold text-[#1C1917]">{txnId}</p>
            </div>
            {txnQrDataUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={txnQrDataUrl}
                alt={`QR for ${txnId}`}
                className="h-14 w-14 rounded-lg border border-[#E6DDD0] bg-white p-0.5"
              />
            )}
          </div>
          <div>
            <p className="text-[11px] text-[var(--ink-muted)]">Bill No.</p>
            <p className="font-mono font-semibold text-[var(--ink-primary)]">
              {invoice.invoice_number}
            </p>
          </div>
          <div className="text-right">
            <p className="text-[11px] text-[var(--ink-muted)]">Date</p>
            <p className="font-medium text-[var(--ink-primary)]">
              {formatShortDate(invoice.created_at)}
            </p>
          </div>
          {(invoice.customer_name || invoice.customer_phone || invoice.customer_email) && (
            <div className="col-span-2 pt-1">
              <p className="text-[11px] text-[var(--ink-muted)]">Customer</p>
              <p className="font-semibold text-[var(--ink-primary)]">
                {[invoice.customer_name, invoice.customer_phone].filter(Boolean).join(" · ")}
              </p>
              {invoice.customer_email && (
                <p className="font-mono text-[11px] text-[var(--ink-muted)]">
                  {invoice.customer_email}
                </p>
              )}
            </div>
          )}
        </section>

        <div className="stitch-divider" />

        <section className="py-3">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-[11px] text-[var(--ink-muted)]">
                <th className="pb-2 font-semibold">Item</th>
                <th className="pb-2 text-center font-semibold">Qty</th>
                <th className="pb-2 text-right font-semibold">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F3EDE4]">
              {items.map((it) => {
                const hsn = it.hsn_code || it.hsn_snapshot;
                const cgst = Number(it.cgst_amount ?? 0);
                const sgst = Number(it.sgst_amount ?? 0);
                const igst = Number(it.igst_amount ?? 0);
                return (
                  <tr
                    key={it.id}
                    className={it.line_status === "returned" ? "opacity-55 line-through" : ""}
                  >
                    <td className="py-2 pr-2">
                      <p className="font-semibold text-[var(--ink-primary)]">
                        {it.description_snapshot}
                      </p>
                      <p className="font-mono text-[10px] text-[var(--ink-muted)]">
                        {[
                          it.size_snapshot ? `Size ${it.size_snapshot}` : null,
                          it.tag_code_snapshot ? it.tag_code_snapshot : null,
                          hsn ? `HSN ${hsn}` : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      {isTax && (cgst > 0 || sgst > 0 || igst > 0 || it.tax_amount > 0) && (
                        <p className="font-mono text-[9.5px] text-[var(--ink-muted)]">
                          {isInterState || igst > 0
                            ? `IGST (${it.tax_rate}%): ${formatInr(igst || it.tax_amount)}`
                            : `CGST ${formatInr(cgst || it.tax_amount / 2)} · SGST ${formatInr(
                                sgst || it.tax_amount / 2
                              )}`}
                        </p>
                      )}
                      {it.line_status === "returned" && (
                        <span className="text-[10px] font-bold text-[#DC2626]">Returned</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap py-2 text-center tabular-nums">{it.qty}</td>
                    <td className="whitespace-nowrap py-2 text-right font-bold tabular-nums">
                      {formatInr(it.line_total)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        </section>

        <div className="stitch-divider" />

        <section className="space-y-1.5 py-3 text-xs">
          <div className="flex justify-between">
            <span className="text-[var(--ink-muted)]">Subtotal</span>
            <span className="tabular-nums">{formatInr(invoice.subtotal)}</span>
          </div>
          {invoice.discount_amount > 0 && (
            <div className="flex justify-between text-[#059669]">
              <span>Discount</span>
              <span className="tabular-nums">−{formatInr(invoice.discount_amount)}</span>
            </div>
          )}
          {isTax && invoice.tax_amount > 0 && (
            isInterState || totalIgst > 0 ? (
              <div className="flex justify-between">
                <span className="text-[var(--ink-muted)]">IGST</span>
                <span className="tabular-nums">
                  {formatInr(totalIgst > 0 ? totalIgst : invoice.tax_amount)}
                </span>
              </div>
            ) : (
              <>
                <div className="flex justify-between">
                  <span className="text-[var(--ink-muted)]">CGST</span>
                  <span className="tabular-nums">
                    {formatInr(totalCgst > 0 ? totalCgst : invoice.tax_amount / 2)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--ink-muted)]">SGST</span>
                  <span className="tabular-nums">
                    {formatInr(totalSgst > 0 ? totalSgst : invoice.tax_amount / 2)}
                  </span>
                </div>
              </>
            )
          )}
          <div className="flex justify-between pt-2 text-base font-bold text-[var(--ink-primary)]">
            <span>Grand Total</span>
            <span className="tabular-nums">{formatInr(invoice.grand_total)}</span>
          </div>
          <div className="flex justify-between pt-1 text-xs font-semibold text-emerald-800">
            <span>Amount Paid</span>
            <span className="tabular-nums">{formatInr(amountPaid)}</span>
          </div>
          {isPartial && (
            <div className="mt-2 rounded-xl border border-amber-300 bg-[#FFFBEB] px-3 py-2 text-amber-950">
              <div className="flex items-center justify-between font-bold">
                <span>Balance Due</span>
                <span className="font-mono text-sm tabular-nums">{formatInr(balanceDue)}</span>
              </div>
              {invoice.due_at && (
                <p className="mt-0.5 text-[11px] font-medium text-amber-900">
                  Due by: {formatIstDateTime(invoice.due_at)}
                </p>
              )}
            </div>
          )}
          {invoice.payment_note && (
            <p className="pt-1 text-[11px] text-[var(--ink-muted)]">
              Note: {invoice.payment_note}
            </p>
          )}
        </section>

        <div className="stitch-divider" />

        <section className="pt-3 text-xs">
          <p className="mb-1.5 text-[11px] font-semibold text-[var(--ink-muted)]">
            Installment / Payment History
          </p>
          <div className="space-y-1">
            {paymentHistory.map((p, i) => (
              <div key={i} className="flex items-center justify-between gap-2 py-0.5">
                <div className="min-w-0">
                  <span className="font-semibold uppercase">
                    {p.method.replace("_", " ")}
                  </span>
                  {p.is_settlement && (
                    <span className="ml-1.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[9px] font-bold uppercase text-emerald-800">
                      Balance
                    </span>
                  )}
                  {p.paid_at && (
                    <span className="ml-1.5 text-[10px] text-[var(--ink-muted)]">
                      {formatIstDateTime(p.paid_at)}
                    </span>
                  )}
                </div>
                <span className="shrink-0 font-bold tabular-nums">{formatInr(p.amount)}</span>
              </div>
            ))}
          </div>
        </section>

        <footer className="mt-5 text-center font-serif text-base italic text-[var(--ink-muted)]">
          {shop.receipt_footer || `Thank you for visiting ${shop.name}`}
        </footer>
      </article>
    </div>
  );
}
