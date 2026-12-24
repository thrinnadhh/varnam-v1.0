"use client";

import { useEffect, useState } from "react";
import { Printer, Share2, X } from "lucide-react";
import { formatInr } from "@/lib/billing-math";
import { buildWhatsAppBillUrl } from "@/lib/whatsapp";

export interface EstimateSlipItem {
  item_name: string;
  size?: string | null;
  qty: number;
  unit_price: number;
  line_total: number;
  alteration_note?: string | null;
}

export interface EstimateSlipData {
  shopName: string;
  shopAddress?: string | null;
  shopPhone?: string | null;
  estimateNumber: string;
  estimateType: "estimate" | "alteration";
  createdAt: string;
  pickupAt?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  notes?: string | null;
  items: EstimateSlipItem[];
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  grandTotal: number;
  createdByName?: string | null;
}

interface ThermalEstimateSlipProps {
  data: EstimateSlipData;
  paperWidth?: "58mm" | "80mm";
  asModal?: boolean;
  onClose?: () => void;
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

export function ThermalEstimateSlip({
  data,
  paperWidth = "80mm",
  asModal = false,
  onClose,
}: ThermalEstimateSlipProps) {
  const [selectedWidth, setSelectedWidth] = useState<"58mm" | "80mm">(paperWidth);

  useEffect(() => {
    setSelectedWidth(paperWidth);
  }, [paperWidth]);

  const isAlteration = data.estimateType === "alteration";
  const banner = isAlteration ? "ALTERATION HOLD SLIP" : "ESTIMATE — NOT A TAX INVOICE";
  const widthClass = selectedWidth === "58mm" ? "max-w-[230px] text-[10px]" : "max-w-[310px] text-[11px]";
  const pageSizeCss = selectedWidth === "58mm" ? "58mm auto" : "80mm auto";

  const combinedNotes = [
    data.notes?.trim() || null,
    ...data.items.map((it) => it.alteration_note?.trim() || null),
  ]
    .filter(Boolean)
    .join("; ");

  const waUrl = buildWhatsAppBillUrl({
    phone: data.customerPhone || "",
    shopName: data.shopName,
    invoiceNumber: data.estimateNumber,
    estimateNumber: data.estimateNumber,
    itemCount: data.items.reduce((s, i) => s + Number(i.qty || 1), 0),
    billedAtIst: formatIst(data.createdAt),
    grandTotal: data.grandTotal,
    pickupAtIst: data.pickupAt ? formatIst(data.pickupAt) : null,
    alterationNote: combinedNotes || null,
    receiptUrl: typeof window !== "undefined" ? window.location.origin : "",
    mode: isAlteration ? "alteration_ready" : "estimate",
  });

  const content = (
    <div className="w-full">
      <style jsx global>{`
        @media print {
          @page {
            size: ${pageSizeCss};
            margin: 2mm;
          }
          body * {
            visibility: hidden;
          }
          #thermal-estimate-print-area,
          #thermal-estimate-print-area * {
            visibility: visible;
          }
          #thermal-estimate-print-area {
            position: absolute;
            left: 0;
            top: 0;
            width: ${selectedWidth === "58mm" ? "54mm" : "76mm"};
            max-width: none !important;
            border: none !important;
            box-shadow: none !important;
            margin: 0 !important;
            padding: 2mm !important;
            background: #fff !important;
            color: #000 !important;
          }
          .no-print {
            display: none !important;
          }
        }
      `}</style>

      <div className="no-print mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border border-[#E6DDD0] bg-[#FAF7F2] p-0.5 text-[10px] font-bold">
          {(["58mm", "80mm"] as const).map((w) => (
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
        <div className="flex items-center gap-1.5">
          {data.customerPhone && (
            <a
              href={waUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white"
            >
              <Share2 className="h-3.5 w-3.5" /> WhatsApp
            </a>
          )}
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[#1C1917] px-3 text-xs font-bold text-white"
          >
            <Printer className="h-3.5 w-3.5" /> Print
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close slip"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[#E6DDD0] bg-white text-[#78716C]"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      <div
        id="thermal-estimate-print-area"
        className={`mx-auto ${widthClass} rounded-xl border border-[#E6DDD0] bg-white p-3.5 font-mono leading-snug text-[#1C1917] shadow-sm`}
      >
        <div className="border-b border-dashed border-[#1C1917] pb-2.5 text-center">
          <p className="font-sans text-sm font-bold uppercase tracking-tight">{data.shopName}</p>
          {data.shopAddress && <p className="mt-0.5 text-[9.5px] text-neutral-700">{data.shopAddress}</p>}
          {data.shopPhone && <p className="text-[9.5px] text-neutral-700">Ph: {data.shopPhone}</p>}
          <div className="mt-1.5 inline-block border-2 border-[#1C1917] px-2 py-0.5 text-[9px] font-bold tracking-wider">
            {banner}
          </div>
        </div>

        <div className="space-y-0.5 border-b border-dashed border-[#1C1917] py-2 text-[10px]">
          <div className="flex justify-between gap-2">
            <span>Slip #:</span>
            <span className="font-bold">{data.estimateNumber}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span>Created:</span>
            <span className="text-right">{formatIst(data.createdAt)}</span>
          </div>
          {data.pickupAt && (
            <div className="flex justify-between gap-2 font-bold">
              <span>Pickup By:</span>
              <span className="text-right">{formatIst(data.pickupAt)}</span>
            </div>
          )}
          {data.createdByName && (
            <div className="flex justify-between gap-2">
              <span>Staff:</span>
              <span className="truncate">{data.createdByName}</span>
            </div>
          )}
          {(data.customerName || data.customerPhone) && (
            <div className="border-t border-dotted border-neutral-300 pt-0.5">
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
            </div>
          )}
        </div>

        <div className="border-b border-dashed border-[#1C1917] py-2 space-y-1.5">
          {data.items.map((it, idx) => (
            <div key={idx}>
              <div className="flex justify-between gap-2">
                <span className="font-bold">
                  {it.item_name}
                  {it.size ? ` (${it.size})` : ""}
                </span>
                <span className="shrink-0 tabular-nums font-bold">{formatInr(it.line_total)}</span>
              </div>
              <p className="text-[9px] text-neutral-700">
                {it.qty} × {formatInr(it.unit_price)}
              </p>
              {it.alteration_note && (
                <p className="text-[9px] font-bold text-[#1C1917]">Alt: {it.alteration_note}</p>
              )}
            </div>
          ))}
        </div>

        <div className="space-y-0.5 border-b border-dashed border-[#1C1917] py-2 text-[10px] tabular-nums">
          <div className="flex justify-between">
            <span>Subtotal</span>
            <span>{formatInr(data.subtotal)}</span>
          </div>
          {data.discountAmount > 0 && (
            <div className="flex justify-between">
              <span>Est. Discount</span>
              <span>−{formatInr(data.discountAmount)}</span>
            </div>
          )}
          <div className="flex justify-between border-t border-dotted border-neutral-400 pt-1 text-xs font-bold">
            <span>EST. TOTAL</span>
            <span>{formatInr(data.grandTotal)}</span>
          </div>
        </div>

        {data.notes && (
          <div className="border-b border-dashed border-[#1C1917] py-2 text-[9.5px]">
            <p className="font-bold uppercase text-neutral-600">Notes</p>
            <p>{data.notes}</p>
          </div>
        )}

        <p className="pt-2 text-center text-[9px] text-neutral-700">
          {isAlteration
            ? "Please bring this slip during garment pickup. Final tax invoice issued on settlement."
            : "This is an estimate slip only and not a valid GST tax invoice."}
        </p>
      </div>
    </div>
  );

  if (asModal) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-4 backdrop-blur-xs">
        <div className="w-full max-w-md rounded-3xl border border-[#E6DDD0] bg-[#FAF7F2] p-5 shadow-2xl">
          {content}
        </div>
      </div>
    );
  }

  return content;
}
