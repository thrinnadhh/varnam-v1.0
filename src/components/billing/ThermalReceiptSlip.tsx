"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Printer, X } from "lucide-react";
import { formatInr } from "@/lib/billing-math";
import { buildUpiPaymentUri } from "@/lib/upi";

export interface ThermalReceiptItem {
  description: string;
  size?: string | null;
  hsn_code?: string | null;
  qty: number;
  unit_price: number;
  discount_amount?: number;
  tax_rate?: number;
  tax_amount?: number;
  cgst_amount?: number;
  sgst_amount?: number;
  igst_amount?: number;
  line_total: number;
  line_status?: "sold" | "returned";
}

export interface ThermalReceiptPayment {
  paid_at?: string | null;
  method: string;
  amount: number;
  is_settlement?: boolean;
  note?: string | null;
}

export interface ThermalReceiptData {
  shopName: string;
  shopAddress?: string | null;
  shopPhone?: string | null;
  shopGstin?: string | null;
  upiId?: string | null;
  receiptFooter?: string | null;
  invoiceType?: "simple_receipt" | "tax_invoice" | string;
  isTaxInclusive?: boolean;
  supplyType?: "intra_state" | "inter_state" | string;
  invoiceNumber: string;
  transactionId?: string | null;
  billedAt: string;
  cashierName?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  customerGstin?: string | null;
  items: ThermalReceiptItem[];
  subtotal: number;
  discountTotal: number;
  taxTotal: number;
  grandTotal: number;
  amountPaid: number;
  balanceDue: number;
  dueAt?: string | null;
  paymentNote?: string | null;
  paymentHistory: ThermalReceiptPayment[];
  receiptUrl?: string | null;
}

interface ThermalReceiptSlipProps {
  data: ThermalReceiptData;
  paperWidth?: "58mm" | "80mm" | "a4";
  onClose?: () => void;
  asModal?: boolean;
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

export function ThermalReceiptSlip({
  data,
  paperWidth = "80mm",
  onClose,
  asModal = false,
}: ThermalReceiptSlipProps) {
  const [selectedWidth, setSelectedWidth] = useState<"58mm" | "80mm" | "a4">(paperWidth);
  const [balanceQrUrl, setBalanceQrUrl] = useState<string | null>(null);
  const [receiptQrUrl, setReceiptQrUrl] = useState<string | null>(null);

  const isTax = data.invoiceType === "tax_invoice";
  const isPartial = data.balanceDue > 0.01;
  const docTitle = isTax ? "TAX INVOICE" : "BILL OF SUPPLY";

  useEffect(() => {
    setSelectedWidth(paperWidth);
  }, [paperWidth]);

  useEffect(() => {
    let active = true;
    if (isPartial && data.upiId?.trim()) {
      const uri = buildUpiPaymentUri({
        upiId: data.upiId.trim(),
        payeeName: data.shopName,
        amount: data.balanceDue,
        note: `Bal ${data.invoiceNumber}`,
      });
      QRCode.toDataURL(uri, { margin: 1, width: 120, errorCorrectionLevel: "M" })
        .then((u) => {
          if (active) setBalanceQrUrl(u);
        })
        .catch(() => {});
    } else {
      setBalanceQrUrl(null);
    }

    if (data.receiptUrl) {
      const fullUrl =
        data.receiptUrl.startsWith("http") || typeof window === "undefined"
          ? data.receiptUrl
          : `${window.location.origin}${data.receiptUrl}`;
      QRCode.toDataURL(fullUrl, { margin: 1, width: 112, errorCorrectionLevel: "M" })
        .then((u) => {
          if (active) setReceiptQrUrl(u);
        })
        .catch(() => {});
    } else {
      setReceiptQrUrl(null);
    }

    return () => {
      active = false;
    };
  }, [isPartial, data.upiId, data.shopName, data.balanceDue, data.invoiceNumber, data.receiptUrl]);

  const totalCgst = data.items.reduce((s, i) => s + Number(i.cgst_amount ?? 0), 0);
  const totalSgst = data.items.reduce((s, i) => s + Number(i.sgst_amount ?? 0), 0);
  const totalIgst = data.items.reduce((s, i) => s + Number(i.igst_amount ?? 0), 0);
  const isInterState = data.supplyType === "inter_state" || totalIgst > 0.01;
  const taxableValue = Math.max(0, data.grandTotal - data.taxTotal);

  const widthClass =
    selectedWidth === "58mm"
      ? "max-w-[230px] text-[10px]"
      : selectedWidth === "a4"
        ? "max-w-[680px] text-xs"
        : "max-w-[310px] text-[11px]";

  const pageSizeCss =
    selectedWidth === "58mm" ? "58mm auto" : selectedWidth === "a4" ? "A4 portrait" : "80mm auto";

  const slipContent = (
    <div className="w-full">
      <style jsx global>{`
        @media print {
          @page {
            size: ${pageSizeCss};
            margin: ${selectedWidth === "a4" ? "10mm" : "2mm"};
          }
          body * {
            visibility: hidden;
          }
          #thermal-receipt-print-area,
          #thermal-receipt-print-area * {
            visibility: visible;
          }
          #thermal-receipt-print-area {
            position: absolute;
            left: 0;
            top: 0;
            width: ${selectedWidth === "58mm" ? "54mm" : selectedWidth === "a4" ? "100%" : "76mm"};
            max-width: none !important;
            border: none !important;
            box-shadow: none !important;
            margin: 0 !important;
            padding: ${selectedWidth === "a4" ? "4mm" : "2mm"} !important;
            background: #fff !important;
            color: #000 !important;
          }
          .no-print {
            display: none !important;
          }
        }
      `}</style>

      {/* Toolbar */}
      <div className="no-print mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border border-[#E6DDD0] bg-[#FAF7F2] p-0.5 text-[10px] font-bold">
          {(["58mm", "80mm", "a4"] as const).map((w) => (
            <button
              key={w}
              type="button"
              onClick={() => setSelectedWidth(w)}
              className={`rounded-md px-2 py-1 uppercase ${
                selectedWidth === w ? "bg-[#1C1917] text-white" : "text-[#78716C]"
              }`}
            >
              {w}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[#1C1917] px-3.5 text-xs font-bold text-white"
          >
            <Printer className="h-3.5 w-3.5" /> Print Slip
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close slip"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[#E6DDD0] bg-white text-[#78716C] hover:text-[#1C1917]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Printable Slip */}
      <div
        id="thermal-receipt-print-area"
        className={`mx-auto ${widthClass} rounded-xl border border-[#E6DDD0] bg-white p-3.5 font-mono leading-snug text-[#1C1917] shadow-sm`}
      >
        {/* Header */}
        <div className="border-b border-dashed border-[#1C1917] pb-2.5 text-center">
          <p className="font-sans text-sm font-bold tracking-tight uppercase">{data.shopName}</p>
          {data.shopAddress && <p className="mt-0.5 text-[9.5px] text-neutral-700">{data.shopAddress}</p>}
          {data.shopPhone && <p className="text-[9.5px] text-neutral-700">Ph: {data.shopPhone}</p>}
          {data.shopGstin && (
            <p className="mt-0.5 text-[9.5px] font-bold">GSTIN: {data.shopGstin}</p>
          )}
          <div className="mt-1.5 flex flex-wrap items-center justify-center gap-1">
            <span className="border border-[#1C1917] px-2 py-0.5 text-[9px] font-bold tracking-wider">
              {docTitle}
            </span>
            {isPartial && (
              <span className="bg-[#1C1917] px-2 py-0.5 text-[9px] font-bold tracking-wider text-white">
                PARTIAL / ADVANCE SLIP
              </span>
            )}
          </div>
        </div>

        {/* Meta */}
        <div className="space-y-0.5 border-b border-dashed border-[#1C1917] py-2 text-[10px]">
          <div className="flex justify-between gap-2">
            <span>Inv #:</span>
            <span className="font-bold">{data.invoiceNumber}</span>
          </div>
          {data.transactionId && data.transactionId !== data.invoiceNumber && (
            <div className="flex justify-between gap-2">
              <span>Txn ID:</span>
              <span>{data.transactionId}</span>
            </div>
          )}
          <div className="flex justify-between gap-2">
            <span>Date:</span>
            <span className="text-right">{formatIstDateTime(data.billedAt)}</span>
          </div>
          {data.cashierName && (
            <div className="flex justify-between gap-2">
              <span>Cashier:</span>
              <span className="truncate">{data.cashierName}</span>
            </div>
          )}
          {(data.customerName || data.customerPhone) && (
            <div className="pt-0.5 border-t border-dotted border-neutral-300">
              <div className="flex justify-between gap-2">
                <span>Customer:</span>
                <span className="truncate font-bold">{data.customerName || "Customer"}</span>
              </div>
              {data.customerPhone && (
                <div className="flex justify-between gap-2">
                  <span>Phone:</span>
                  <span>{data.customerPhone}</span>
                </div>
              )}
              {data.customerGstin && (
                <div className="flex justify-between gap-2">
                  <span>GSTIN:</span>
                  <span>{data.customerGstin}</span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Items */}
        <div className="border-b border-dashed border-[#1C1917] py-2">
          <div className="mb-1 flex justify-between text-[9px] font-bold uppercase text-neutral-600">
            <span>Item / HSN</span>
            <span>Amount</span>
          </div>
          <div className="space-y-1.5">
            {data.items.map((it, idx) => (
              <div
                key={idx}
                className={it.line_status === "returned" ? "line-through opacity-60" : ""}
              >
                <div className="flex justify-between gap-2">
                  <span className="font-bold">
                    {it.description}
                    {it.size ? ` (${it.size})` : ""}
                  </span>
                  <span className="shrink-0 tabular-nums font-bold">
                    {formatInr(it.line_total)}
                  </span>
                </div>
                <div className="flex justify-between gap-2 text-[9px] text-neutral-700">
                  <span>
                    {it.qty} × {formatInr(it.unit_price)}
                    {it.hsn_code ? ` · HSN ${it.hsn_code}` : ""}
                    {it.discount_amount && it.discount_amount > 0
                      ? ` · Disc -${formatInr(it.discount_amount)}`
                      : ""}
                    {isTax && it.tax_rate && it.tax_rate > 0 ? ` · ${it.tax_rate}% GST` : ""}
                  </span>
                  {it.line_status === "returned" && <span className="font-bold">RET</span>}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Totals & Tax Breakup */}
        <div className="space-y-0.5 border-b border-dashed border-[#1C1917] py-2 text-[10px] tabular-nums">
          <div className="flex justify-between">
            <span>Subtotal</span>
            <span>{formatInr(data.subtotal)}</span>
          </div>
          {data.discountTotal > 0 && (
            <div className="flex justify-between">
              <span>Discount</span>
              <span>−{formatInr(data.discountTotal)}</span>
            </div>
          )}
          {isTax && data.taxTotal > 0 && (
            <>
              <div className="flex justify-between text-[9.5px] text-neutral-700">
                <span>Taxable Value</span>
                <span>{formatInr(taxableValue)}</span>
              </div>
              {isInterState ? (
                <div className="flex justify-between text-[9.5px] text-neutral-700">
                  <span>{data.isTaxInclusive !== false ? "IGST (incl.)" : "IGST"}</span>
                  <span>{formatInr(totalIgst > 0 ? totalIgst : data.taxTotal)}</span>
                </div>
              ) : (
                <>
                  <div className="flex justify-between text-[9.5px] text-neutral-700">
                    <span>{data.isTaxInclusive !== false ? "CGST (incl.)" : "CGST"}</span>
                    <span>{formatInr(totalCgst > 0 ? totalCgst : data.taxTotal / 2)}</span>
                  </div>
                  <div className="flex justify-between text-[9.5px] text-neutral-700">
                    <span>{data.isTaxInclusive !== false ? "SGST (incl.)" : "SGST"}</span>
                    <span>{formatInr(totalSgst > 0 ? totalSgst : data.taxTotal / 2)}</span>
                  </div>
                </>
              )}
              {data.isTaxInclusive !== false && (
                <div className="flex justify-between text-[9.5px] font-semibold text-neutral-800">
                  <span>GST (incl.)</span>
                  <span>{formatInr(data.taxTotal)}</span>
                </div>
              )}
            </>
          )}
          <div className="flex justify-between border-t border-dotted border-neutral-400 pt-1 text-xs font-bold">
            <span>GRAND TOTAL</span>
            <span>{formatInr(data.grandTotal)}</span>
          </div>
          {data.discountTotal > 0 && (
            <div className="mt-1 rounded border border-dashed border-[#1C1917] px-1.5 py-0.5 text-center text-[9.5px] font-bold tracking-wide">
              YOU HAVE SAVED Rs. {data.discountTotal.toFixed(2)}
            </div>
          )}
        </div>

        {/* Payment Block */}
        <div className="space-y-1 border-b border-dashed border-[#1C1917] py-2 text-[10px] tabular-nums">
          <div className="flex justify-between font-bold">
            <span>Amount Paid</span>
            <span>{formatInr(data.amountPaid)}</span>
          </div>

          {isPartial ? (
            <div className="mt-1 rounded border-2 border-[#1C1917] p-1.5 text-center">
              <div className="flex justify-between text-xs font-bold">
                <span>BALANCE DUE</span>
                <span>{formatInr(data.balanceDue)}</span>
              </div>
              {data.dueAt && (
                <p className="mt-0.5 text-left text-[9.5px] font-bold">
                  Due By: {formatIstDateTime(data.dueAt)}
                </p>
              )}
            </div>
          ) : (
            <div className="flex justify-between text-[9.5px] font-bold">
              <span>Status</span>
              <span>PAID IN FULL</span>
            </div>
          )}

          {data.paymentNote && (
            <p className="pt-0.5 text-[9.5px] text-neutral-700">
              Note: {data.paymentNote}
            </p>
          )}

          {data.paymentHistory.length > 0 && (
            <div className="pt-1.5">
              <p className="mb-0.5 text-[9px] font-bold uppercase text-neutral-600">
                Installment History
              </p>
              {data.paymentHistory.map((p, idx) => (
                <div key={idx} className="flex justify-between gap-2 text-[9px]">
                  <span className="truncate">
                    {p.paid_at ? formatIstDateTime(p.paid_at).split(",")[0] : ""}{" "}
                    {p.method.replace("_", " ").toUpperCase()}
                    {p.is_settlement ? " (Bal)" : ""}
                  </span>
                  <span className="shrink-0 font-bold">{formatInr(p.amount)}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer QRs */}
        {(balanceQrUrl || receiptQrUrl) && (
          <div className="flex items-start justify-around gap-2 border-b border-dashed border-[#1C1917] py-2.5 text-center">
            {balanceQrUrl && (
              <div className="flex flex-col items-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={balanceQrUrl} alt="Pay Balance UPI QR" className="h-20 w-20" />
                <p className="mt-0.5 text-[8.5px] font-bold uppercase">
                  Scan to Pay {formatInr(data.balanceDue)}
                </p>
              </div>
            )}
            {receiptQrUrl && (
              <div className="flex flex-col items-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={receiptQrUrl} alt="Digital Receipt QR" className="h-20 w-20" />
                <p className="mt-0.5 text-[8.5px] font-bold uppercase">Digital Receipt</p>
              </div>
            )}
          </div>
        )}

        <div className="pt-2 text-center text-[9.5px] text-neutral-700">
          <p>{data.receiptFooter || `Thank you for shopping at ${data.shopName}!`}</p>
        </div>
      </div>
    </div>
  );

  if (asModal) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-4 backdrop-blur-xs">
        <div className="w-full max-w-lg rounded-3xl border border-[#E6DDD0] bg-[#FAF7F2] p-5 shadow-2xl">
          {slipContent}
        </div>
      </div>
    );
  }

  return slipContent;
}
