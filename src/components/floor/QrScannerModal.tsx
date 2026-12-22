"use client";

import { useEffect, useId, useRef, useState } from "react";
import { X, Camera, Search } from "lucide-react";

interface QrScannerModalProps {
  open: boolean;
  onClose: () => void;
  onScan: (rawValue: string) => void;
  title?: string;
  placeholder?: string;
}

export function QrScannerModal({
  open,
  onClose,
  onScan,
  title = "Scan QR Hang-Tag",
  placeholder = "Or type 4-digit suffix (e.g. 0412) or VRN-0412",
}: QrScannerModalProps) {
  const scannerId = useId().replace(/:/g, "");
  const [manual, setManual] = useState("");
  const [cameraError, setCameraError] = useState<string | null>(null);
  const scannerRef = useRef<{ stop: () => Promise<void>; clear: () => void } | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setCameraError(null);

    (async () => {
      try {
        const { Html5Qrcode } = await import("html5-qrcode");
        if (!active) return;

        const instance = new Html5Qrcode(`qr-reader-${scannerId}`);
        scannerRef.current = instance;

        await instance.start(
          { facingMode: "environment" },
          { fps: 10, qrbox: { width: 220, height: 220 } },
          (decodedText: string) => {
            if (!active) return;
            active = false;
            instance
              .stop()
              .catch(() => {})
              .finally(() => {
                onScan(decodedText);
              });
          },
          () => {
            // ignore frame decode errors
          }
        );
      } catch {
        if (active) {
          setCameraError(
            "Camera unavailable or permission denied. Use the manual Tag ID box below."
          );
        }
      }
    })();

    return () => {
      active = false;
      if (scannerRef.current) {
        scannerRef.current
          .stop()
          .catch(() => {})
          .finally(() => {
            try {
              scannerRef.current?.clear();
            } catch {
              // ignore cleanup errors
            }
          });
        scannerRef.current = null;
      }
    };
  }, [open, onScan, scannerId]);

  if (!open) return null;

  function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    const val = manual.trim();
    if (!val) return;
    setManual("");
    onScan(val);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4">
      <div className="w-full max-w-md rounded-t-3xl bg-white p-5 shadow-xl sm:rounded-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Camera className="h-5 w-5 text-[var(--accent)]" />
            <h2 className="text-base font-semibold text-[var(--ink)]">{title}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close scanner"
            className="rounded-full p-2 text-[var(--muted)] hover:bg-neutral-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 overflow-hidden rounded-2xl border border-[var(--line)] bg-neutral-950">
          <div id={`qr-reader-${scannerId}`} className="min-h-[260px] w-full" />
        </div>

        {cameraError && (
          <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            {cameraError}
          </p>
        )}

        <form onSubmit={handleManualSubmit} className="mt-4 flex gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]" />
            <input
              type="text"
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              placeholder={placeholder}
              className="w-full rounded-xl border border-[var(--line)] py-2.5 pl-9 pr-3 text-sm outline-none focus:border-[var(--accent)]"
            />
          </div>
          <button
            type="submit"
            className="rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-semibold text-white"
          >
            Go
          </button>
        </form>
      </div>
    </div>
  );
}
