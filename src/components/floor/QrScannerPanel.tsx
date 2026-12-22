"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { QrCode, Search, Flashlight, ArrowRight } from "lucide-react";

interface QrScannerPanelProps {
  onSubmitInput: (raw: string) => void;
  title?: string;
  subtitle?: string;
  showSamples?: boolean;
  pulseTone?: "idle" | "available" | "pending_unclip" | "mismatch";
}

const SAMPLE_SCANS = [
  { label: "Available · VRN-0412", value: "K7M9P2" },
  { label: "Sold (Pending Unclip) · VRN-0415", value: "S6Y3V9" },
  { label: "Unassigned · VRN-0420", value: "T9W2Z5" },
  { label: "Deactivated (Lost) · VRN-0403", value: "H8J9K2" },
  { label: "Other Branch · VRN2-0101", value: "Z9Y8X7" },
];

export function QrScannerPanel({
  onSubmitInput,
  title = "Scan Hang-Tag QR",
  subtitle = "Point camera at any cardstock QR tag or type the bold 4-digit suffix.",
  showSamples = true,
  pulseTone = "idle",
}: QrScannerPanelProps) {
  const [manual, setManual] = useState("");
  const [torch, setTorch] = useState(false);

  const cornerColor =
    pulseTone === "available"
      ? "border-[#059669]"
      : pulseTone === "pending_unclip"
      ? "border-[#D97706]"
      : pulseTone === "mismatch"
      ? "border-[#DC2626]"
      : "border-[#B45309]";

  return (
    <div className="space-y-4">
      <motion.div
        animate={
          pulseTone === "mismatch"
            ? { x: [0, -8, 8, -5, 5, 0] }
            : { x: 0 }
        }
        transition={{ duration: 0.25 }}
        className="rounded-3xl border border-[var(--border-warm)] bg-white p-5 shadow-[0_6px_24px_rgba(28,25,23,0.05)]"
      >
        <div className="flex items-center justify-between">
          <div>
            <h1 className="font-serif text-2xl font-bold text-[var(--ink-primary)]">{title}</h1>
            <p className="text-xs text-[var(--ink-muted)]">{subtitle}</p>
          </div>
          <motion.button
            type="button"
            whileTap={{ scale: 0.92 }}
            onClick={() => setTorch((v) => !v)}
            aria-label="Toggle torch"
            className={`flex h-12 w-12 items-center justify-center rounded-2xl border transition ${
              torch
                ? "border-[#D97706] bg-[#FFFBEB] text-[#D97706]"
                : "border-[var(--border-warm)] bg-[var(--bg-surface)] text-[var(--ink-muted)]"
            }`}
          >
            <Flashlight className="h-5 w-5" />
          </motion.button>
        </div>

        {/* Animated Viewfinder with Laser Sweep */}
        <div className="relative mt-4 flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-2xl bg-[#1C1917]">
          <div className="relative flex h-44 w-44 items-center justify-center rounded-2xl border border-white/25">
            <span className={`absolute -left-1 -top-1 h-6 w-6 rounded-tl-xl border-l-4 border-t-4 transition-colors ${cornerColor}`} />
            <span className={`absolute -right-1 -top-1 h-6 w-6 rounded-tr-xl border-r-4 border-t-4 transition-colors ${cornerColor}`} />
            <span className={`absolute -bottom-1 -left-1 h-6 w-6 rounded-bl-xl border-b-4 border-l-4 transition-colors ${cornerColor}`} />
            <span className={`absolute -bottom-1 -right-1 h-6 w-6 rounded-br-xl border-b-4 border-r-4 transition-colors ${cornerColor}`} />
            <QrCode className="h-14 w-14 text-white/25" />
            <div className="animate-scan-sweep absolute left-2 right-2 h-0.5 rounded-full bg-[#B45309] shadow-[0_0_14px_#F59E0B]" />
          </div>
          <span className="absolute bottom-3 rounded-full bg-black/60 px-3 py-1 font-mono text-[10px] font-medium text-white/85 backdrop-blur-sm">
            {torch ? "Torch Active · Ready" : "Atelier Scanner · Use camera or samples below"}
          </span>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!manual.trim()) return;
            onSubmitInput(manual.trim());
            setManual("");
          }}
          className="mt-4 flex gap-2"
        >
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]" />
            <input
              type="text"
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              placeholder="0412, VRN-0412, or /q/K7M9P2"
              className="min-h-[48px] w-full rounded-xl border border-[var(--border-warm)] pl-10 pr-3 font-mono text-sm tabular-nums outline-none focus:border-[#B45309]"
            />
          </div>
          <motion.button
            type="submit"
            whileTap={{ scale: 0.96 }}
            className="inline-flex min-h-[48px] items-center gap-1 rounded-xl bg-[var(--ink-primary)] px-5 text-sm font-bold text-white"
          >
            Go
            <ArrowRight className="h-4 w-4" />
          </motion.button>
        </form>
      </motion.div>

      {showSamples && (
        <div className="rounded-3xl border border-[var(--border-warm)] bg-white p-4">
          <p className="mb-2.5 text-[11px] font-bold uppercase tracking-wider text-[var(--ink-muted)]">
            Quick Preview Tags
          </p>
          <div className="flex flex-wrap gap-2">
            {SAMPLE_SCANS.map((s) => (
              <motion.button
                key={s.value}
                type="button"
                whileTap={{ scale: 0.96 }}
                onClick={() => onSubmitInput(s.value)}
                className="min-h-[40px] rounded-xl border border-[var(--border-warm)] bg-[var(--bg-surface)] px-3 text-xs font-semibold text-[var(--ink-primary)] hover:border-[#B45309]"
              >
                {s.label}
              </motion.button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
