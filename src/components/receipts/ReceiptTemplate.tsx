"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Printer, Share2 } from "lucide-react";
import { formatInr } from "@/lib/billing-math";
import { formatShortDate } from "@/lib/utils";
import type { PublicReceiptResponse } from "@/types/database";

interface ReceiptTemplateProps {
  data: PublicReceiptResponse;
}

export function ReceiptTemplate({ data }: ReceiptTemplateProps) {
  const { shop, invoice, items, payments } = data;
  const isTax = invoice.invoice_type === "tax_invoice";
  const txnId =
    (invoice as { transaction_id?: string }).transaction_id || invoice.invoice_number;
  const [txnQrDataUrl, setTxnQrDataUrl] = useState<string | null>(null);

  useEffect(() => {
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

  function handleWhatsAppShare() {
    const url = window.location.href;
    const text = `Thank you for shopping at ${shop.name}! Transaction ID ${txnId} · Bill ${invoice.invoice_number} · Total ${formatInr(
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
          <span className="mt-2.5 inline-block rounded-full border border-[var(--border-warm)] bg-[var(--bg-surface)] px-3 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#B45309]">
            {isTax ? "Tax Invoice" : "Simple Receipt"}
          </span>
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
            <p className="font-medium text-[var(--ink-primary)]">{formatShortDate(invoice.created_at)}</p>
          </div>
          {(invoice.customer_name || invoice.customer_phone) && (
            <div className="col-span-2 pt-1">
              <p className="text-[11px] text-[var(--ink-muted)]">Customer</p>
              <p className="font-semibold text-[var(--ink-primary)]">
                {[invoice.customer_name, invoice.customer_phone].filter(Boolean).join(" · ")}
              </p>
            </div>
          )}
        </section>

        <div className="stitch-divider" />

        <section className="py-3">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-[11px] text-[var(--ink-muted)]">
                <th className="pb-2 font-semibold">Item</th>
                <th className="pb-2 text-center font-semibold">Qty</th>
                <th className="pb-2 text-right font-semibold">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F3EDE4]">
              {items.map((it) => (
                <tr key={it.id} className={it.line_status === "returned" ? "opacity-55 line-through" : ""}>
                  <td className="py-2 pr-2">
                    <p className="font-semibold text-[var(--ink-primary)]">{it.description_snapshot}</p>
                    <p className="font-mono text-[10px] text-[var(--ink-muted)]">
                      {[
                        it.size_snapshot ? `Size ${it.size_snapshot}` : null,
                        it.tag_code_snapshot ? it.tag_code_snapshot : null,
                        isTax && it.hsn_snapshot ? `HSN ${it.hsn_snapshot}` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    {it.line_status === "returned" && (
                      <span className="text-[10px] font-bold text-[#DC2626]">Returned</span>
                    )}
                  </td>
                  <td className="py-2 text-center tabular-nums">{it.qty}</td>
                  <td className="py-2 text-right font-bold tabular-nums">{formatInr(it.line_total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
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
            <>
              <div className="flex justify-between">
                <span className="text-[var(--ink-muted)]">CGST (incl.)</span>
                <span className="tabular-nums">{formatInr(invoice.tax_amount / 2)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--ink-muted)]">SGST (incl.)</span>
                <span className="tabular-nums">{formatInr(invoice.tax_amount / 2)}</span>
              </div>
              <div className="flex justify-between text-[11px] font-medium text-[var(--ink-muted)]">
                <span>GST (incl.)</span>
                <span className="tabular-nums">{formatInr(invoice.tax_amount)}</span>
              </div>
            </>
          )}
          <div className="flex justify-between pt-2 text-base font-bold text-[var(--ink-primary)]">
            <span>Grand Total</span>
            <span className="tabular-nums">{formatInr(invoice.grand_total)}</span>
          </div>
          {invoice.discount_amount > 0 && (
            <div className="mt-2 rounded-lg border border-dashed border-emerald-300 bg-emerald-50 px-3 py-1.5 text-center text-xs font-bold tracking-wide text-emerald-800 tabular-nums">
              YOU HAVE SAVED Rs. {invoice.discount_amount.toFixed(2)}
            </div>
          )}
        </section>

        <div className="stitch-divider" />

        <section className="pt-3 text-xs">
          <p className="mb-1 text-[11px] font-semibold text-[var(--ink-muted)]">Payments</p>
          {payments.map((p, i) => (
            <div key={i} className="flex justify-between py-0.5">
              <span className="uppercase">{p.method.replace("_", " ")}</span>
              <span className="font-bold tabular-nums">{formatInr(p.amount)}</span>
            </div>
          ))}
        </section>

        <footer className="mt-5 text-center font-serif text-base italic text-[var(--ink-muted)]">
          Thank you for visiting {shop.name}
        </footer>
      </article>
    </div>
  );
}
