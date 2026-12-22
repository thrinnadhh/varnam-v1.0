"use client";

import { useState } from "react";
import { X, Printer, Info, Loader2 } from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api/client";
import { useToast } from "@/components/layout/ToastProvider";
import type { StickerPreset } from "@/types/database";

const PRESETS: Array<{ preset: StickerPreset; title: string; subtitle: string; defaultCount: number }> = [
  { preset: "50-up", title: "50-up (5 × 10) [Recommended]", subtitle: "~36 × 25 mm • Best inkjet/laser scan reliability.", defaultCount: 50 },
  { preset: "65-up", title: "65-up (5 × 13) [Pre-cut A4]", subtitle: "~38 × 21 mm • Standard Indian pre-cut A4 sheet.", defaultCount: 65 },
  { preset: "96-up", title: "96-up (8 × 12) [Laser / Thermal Only]", subtitle: "~22 × 21 mm • High-DPI laser/thermal only.", defaultCount: 96 },
];

export function QrBatchGeneratorModal({
  open,
  onClose,
  onGenerated,
}: {
  open: boolean;
  onClose: () => void;
  onGenerated?: () => void;
}) {
  const { pushToast } = useToast();
  const [preset, setPreset] = useState<StickerPreset>("50-up");
  const [count, setCount] = useState(50);
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiFetch<{ batch_no: number; pdf_url: string }>("/api/qr/batch", {
        method: "POST",
        body: JSON.stringify({ count, preset }),
      });
      pushToast(`Generated Batch #${res.batch_no} (${count} tags)!`);
      if (res.pdf_url && typeof window !== "undefined") {
        window.open(res.pdf_url, "_blank");
      }
      onGenerated?.();
      onClose();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Failed to generate QR batch", "err");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1C1917]/60 p-4 backdrop-blur-xs">
      <form
        onSubmit={handleGenerate}
        className="w-full max-w-md rounded-3xl border border-[var(--line)] bg-white p-6 shadow-2xl space-y-4"
      >
        <div className="flex items-center justify-between">
          <h2 className="font-serif text-xl font-bold">Generate A4 QR Sticker Sheet</h2>
          <button type="button" onClick={onClose} className="rounded-full p-2 hover:bg-neutral-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-2">
          {PRESETS.map((opt) => (
            <button
              key={opt.preset}
              type="button"
              onClick={() => {
                setPreset(opt.preset);
                setCount(opt.defaultCount);
              }}
              className={`w-full rounded-2xl border p-3 text-left transition ${
                preset === opt.preset ? "border-[#B45309] bg-[#FEF3C7]/45" : "border-[var(--line)]"
              }`}
            >
              <p className="text-xs font-bold">{opt.title}</p>
              <p className="text-[11px] text-[var(--muted)]">{opt.subtitle}</p>
            </button>
          ))}
        </div>

        <div>
          <label className="block text-xs font-semibold">Quantity (1–500)</label>
          <input
            type="number"
            min={1}
            max={500}
            value={count}
            onChange={(e) => setCount(Math.max(1, Math.min(500, Number(e.target.value))))}
            className="mt-1 min-h-[44px] w-full rounded-xl border border-[var(--line)] px-3 text-sm tabular-nums"
          />
        </div>

        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-[#FFFBEB] p-3 text-[11px] text-amber-900">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>Attach stickers to blank cardstock hang-tags rather than directly onto delicate fabrics.</span>
        </div>

        <button
          type="submit"
          disabled={busy}
          className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[var(--ink)] text-sm font-bold text-white disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4 text-amber-300" />}
          Generate &amp; Download PDF
        </button>
      </form>
    </div>
  );
}
