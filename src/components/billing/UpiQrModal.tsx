"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { X, Copy, Check, ExternalLink, QrCode, AlertCircle } from "lucide-react";
import { buildUpiPaymentUri } from "@/lib/upi";
import { formatInr } from "@/lib/billing-math";

interface UpiQrModalProps {
  open: boolean;
  onClose: () => void;
  upiId: string;
  shopName: string;
  amount: number;
  note?: string | null;
  title?: string;
}

export function UpiQrModal({
  open,
  onClose,
  upiId,
  shopName,
  amount,
  note,
  title = "Scan & Pay via UPI",
}: UpiQrModalProps) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const safeAmount = Number.isFinite(amount) && amount > 0 ? amount : 0;
  const trimmedUpi = upiId.trim();
  const upiUri =
    trimmedUpi && safeAmount > 0
      ? buildUpiPaymentUri({
          upiId: trimmedUpi,
          payeeName: shopName || "Boutique",
          amount: safeAmount,
          note: note ?? undefined,
        })
      : "";

  useEffect(() => {
    if (!open || !upiUri) {
      setDataUrl(null);
      setErr(null);
      return;
    }
    let active = true;
    setErr(null);
    QRCode.toDataURL(upiUri, {
      margin: 2,
      width: 280,
      errorCorrectionLevel: "M",
      color: { dark: "#1C1917", light: "#FFFFFF" },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setErr("Could not generate UPI QR code.");
      });
    return () => {
      active = false;
    };
  }, [open, upiUri]);

  if (!open) return null;

  async function handleCopyUpi() {
    try {
      await navigator.clipboard.writeText(trimmedUpi);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard failures
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4 backdrop-blur-xs">
      <div className="flex max-h-[92dvh] w-full max-w-sm flex-col overflow-hidden rounded-3xl border border-[#E6DDD0] bg-white shadow-2xl">
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[#F3EDE4] px-5 py-3.5">
          <div>
            <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-700">
              <QrCode className="h-3.5 w-3.5" /> {title}
            </p>
            <h3 className="mt-0.5 font-serif text-lg font-bold text-[#1C1917]">
              {shopName || "Boutique Counter"}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close UPI QR"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[#78716C] hover:bg-[#FAF7F2] hover:text-[#1C1917]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto space-y-4 px-5 py-4">

        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-center">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800">
            Exact Amount
          </p>
          <p className="mt-0.5 font-mono text-3xl font-bold tabular-nums text-emerald-950">
            {formatInr(safeAmount)}
          </p>
        </div>

        {!trimmedUpi ? (
          <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>No Shop UPI ID configured yet. Ask the Owner to add one in Shop Settings.</span>
          </div>
        ) : safeAmount <= 0 ? (
          <div className="rounded-xl border border-[#E6DDD0] bg-[#FAF7F2] p-4 text-center text-xs text-[#78716C]">
            Enter a UPI amount greater than ₹0.00 to generate a QR code.
          </div>
        ) : err ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-center text-xs text-rose-700">
            {err}
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2.5">
            <div className="flex h-[216px] w-[216px] sm:h-[240px] sm:w-[240px] items-center justify-center rounded-2xl border-2 border-[#1C1917] bg-white p-2 shadow-inner">
              {dataUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={dataUrl}
                  alt={`UPI QR for ${formatInr(safeAmount)}`}
                  className="h-full w-full object-contain"
                />
              ) : (
                <div className="h-6 w-6 animate-spin rounded-full border-2 border-emerald-600 border-t-transparent" />
              )}
            </div>
            <p className="text-[10px] font-semibold uppercase tracking-wide text-[#78716C]">
              Works with GPay · PhonePe · Paytm · BHIM
            </p>
          </div>
        )}

        {trimmedUpi && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[#E6DDD0] bg-[#FAF7F2] px-3 py-2 text-xs">
            <div className="min-w-0">
              <p className="text-[10px] font-semibold text-[#78716C]">UPI ID</p>
              <p className="truncate font-mono font-bold text-[#1C1917]">{trimmedUpi}</p>
            </div>
            <button
              type="button"
              onClick={() => void handleCopyUpi()}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#E6DDD0] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#1C1917] hover:bg-neutral-50"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        )}

        {note && (
          <p className="truncate text-center text-[11px] text-[#78716C]">
            Note: <span className="font-mono text-[#1C1917]">{note}</span>
          </p>
        )}

        </div>

        <div className="safe-pb flex shrink-0 flex-col gap-2 border-t border-[#F3EDE4] px-5 py-3 sm:flex-row">
          {upiUri && (
            <a
              href={upiUri}
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 text-xs font-bold text-white hover:bg-emerald-700"
            >
              <ExternalLink className="h-3.5 w-3.5" /> Open UPI App
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-xl border border-[#E6DDD0] bg-white text-xs font-bold text-[#1C1917] hover:bg-[#FAF7F2]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
