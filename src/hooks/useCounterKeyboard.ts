"use client";

import { useEffect, useRef } from "react";
import { parseScannedQrToken } from "@/lib/billing/scan-parser";

export interface UseCounterKeyboardOptions {
  enabled?: boolean;
  onScan?: (token: string) => void;
  onCheckout?: () => void;
  onHoldBill?: () => void;
  onOpenCashDrawer?: () => void;
  onReprintLastSlip?: () => void;
  onSaveEstimate?: () => void;
  onEscape?: () => void;
}

const MAX_KEY_GAP_MS = 85;
const MIN_SCAN_LENGTH = 2;

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select") return true;
  if (target.isContentEditable) return true;
  return false;
}

/**
 * Global keyboard-first counter hook:
 * - Captures rapid HID barcode/QR scanner keystrokes ending in Enter (when NOT inside an input/textarea/select).
 * - Maps counter shortcuts: F2 Checkout, F4 Hold Bill, F6 Cash Drawer, F8 Reprint Last Slip, F9 Save Estimate, Esc Close Modal.
 */
export function useCounterKeyboard(options: UseCounterKeyboardOptions) {
  const optsRef = useRef(options);
  optsRef.current = options;

  const bufferRef = useRef("");
  const lastKeyTimeRef = useRef(0);

  useEffect(() => {
    if (options.enabled === false) return;

    function handleKeyDown(e: KeyboardEvent) {
      const opts = optsRef.current;

      if (e.key === "Escape") {
        opts.onEscape?.();
        bufferRef.current = "";
        return;
      }

      // Function-key shortcuts work regardless of focus
      if (e.key === "F2") {
        e.preventDefault();
        opts.onCheckout?.();
        return;
      }
      if (e.key === "F4") {
        e.preventDefault();
        opts.onHoldBill?.();
        return;
      }
      if (e.key === "F6") {
        e.preventDefault();
        opts.onOpenCashDrawer?.();
        return;
      }
      if (e.key === "F8") {
        e.preventDefault();
        opts.onReprintLastSlip?.();
        return;
      }
      if (e.key === "F9") {
        e.preventDefault();
        opts.onSaveEstimate?.();
        return;
      }

      // Never intercept normal typing inside form controls
      if (isEditableElement(e.target)) {
        bufferRef.current = "";
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const now = Date.now();
      if (now - lastKeyTimeRef.current > MAX_KEY_GAP_MS) {
        bufferRef.current = "";
      }
      lastKeyTimeRef.current = now;

      if (e.key === "Enter") {
        const raw = bufferRef.current.trim();
        bufferRef.current = "";
        if (raw.length >= MIN_SCAN_LENGTH) {
          const parsed = parseScannedQrToken(raw);
          if (parsed) {
            e.preventDefault();
            opts.onScan?.(parsed);
          }
        }
        return;
      }

      if (e.key.length === 1) {
        bufferRef.current += e.key;
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [options.enabled]);
}
