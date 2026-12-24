"use client";

import { useState } from "react";
import { X, RotateCcw, Loader2 } from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api/client";
import { useToast } from "@/components/layout/ToastProvider";

export function ReturnExchangeModal({
  open,
  invoiceItemId,
  description,
  onClose,
  onDone,
}: {
  open: boolean;
  invoiceItemId: string;
  description: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const { pushToast } = useToast();
  const [newTagInput, setNewTagInput] = useState("");
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  async function handleReturn(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      let newTagId: string | null = null;
      if (newTagInput.trim()) {
        const l = await apiFetch<{ tag: { id: string } }>(
          `/api/qr/lookup?q=${encodeURIComponent(newTagInput.trim())}`
        );
        newTagId = l.tag.id;
      }
      await apiFetch("/api/billing/return", {
        method: "POST",
        body: JSON.stringify({
          invoice_item_id: invoiceItemId,
          refund_method: "cash",
          qr_tag_condition: newTagId ? "lost_or_torn" : "intact_reattached",
          lookup_method: "transaction_id",
          ...(newTagId ? { new_qr_tag_id: newTagId } : {}),
        }),
      });
      pushToast("Item returned & stock restored");
      onDone();
      onClose();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Return failed", "err");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <form onSubmit={handleReturn} className="w-full max-w-sm rounded-3xl bg-white p-6 space-y-4 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold">Return Item</h2>
          <button type="button" onClick={onClose} className="rounded-full p-1.5 hover:bg-neutral-100">
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="text-xs text-[var(--muted)]">{description}</p>
        <div>
          <label className="text-xs font-semibold">Fresh QR Tag (optional)</label>
          <input
            value={newTagInput}
            onChange={(e) => setNewTagInput(e.target.value)}
            placeholder="0042 or VRN-0042"
            className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--line)] px-3 text-xs font-mono"
          />
        </div>
        <button
          type="submit"
          disabled={busy}
          className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--ink)] text-xs font-bold text-white"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
          Confirm Return
        </button>
      </form>
    </div>
  );
}
