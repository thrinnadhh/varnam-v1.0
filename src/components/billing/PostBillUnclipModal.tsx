"use client";

import { useState } from "react";
import Link from "next/link";
import { CheckCircle2, ExternalLink, Loader2, Tag, X } from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api/client";
import { useToast } from "@/components/layout/ToastProvider";

interface PendingTag {
  tag_id: string;
  tag_code: string;
  short_token?: string;
  dress_item_id?: string;
}

export function PostBillUnclipModal({
  open,
  invoiceNumber,
  receiptUrl,
  pendingTags,
  onClose,
}: {
  open: boolean;
  invoiceNumber: string;
  receiptUrl: string;
  pendingTags: PendingTag[];
  onClose: () => void;
}) {
  const { pushToast } = useToast();
  const [freedIds, setFreedIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const remaining = pendingTags.filter((t) => !freedIds.includes(t.tag_id));

  async function freeTags(ids: string[]) {
    if (ids.length === 0) return;
    setBusy(true);
    try {
      await apiFetch("/api/qr/unclip", {
        method: "POST",
        body: JSON.stringify({ qr_tag_ids: ids }),
      });
      setFreedIds((prev) => Array.from(new Set([...prev, ...ids])));
      pushToast(`${ids.length} QR tag(s) freed back to pool!`);
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Failed to unclip tag", "err");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl space-y-4">
        <div className="flex items-start justify-between">
          <div>
            <p className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700">
              <CheckCircle2 className="h-4 w-4" /> Bill Complete
            </p>
            <h2 className="font-mono text-lg font-bold">{invoiceNumber}</h2>
          </div>
          <button type="button" onClick={onClose} className="rounded-full p-1.5 hover:bg-neutral-100">
            <X className="h-4 w-4" />
          </button>
        </div>

        <Link
          href={receiptUrl}
          target="_blank"
          className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--line)] text-xs font-semibold hover:bg-neutral-50"
        >
          Open Digital Receipt <ExternalLink className="h-3.5 w-3.5" />
        </Link>

        {pendingTags.length > 0 && (
          <div className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50 p-4">
            <p className="text-xs font-bold text-amber-900">
              Unclip &amp; Free QR Hang-Tags ({remaining.length} left)
            </p>
            <div className="space-y-1.5">
              {pendingTags.map((t) => {
                const isFreed = freedIds.includes(t.tag_id);
                return (
                  <div
                    key={t.tag_id}
                    className="flex items-center justify-between rounded-xl bg-white px-3 py-2 text-xs"
                  >
                    <span className="inline-flex items-center gap-1.5 font-mono font-bold">
                      <Tag className="h-3.5 w-3.5 text-amber-600" />
                      {t.tag_code}
                    </span>
                    {isFreed ? (
                      <span className="text-[11px] font-bold text-emerald-700">Freed</span>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void freeTags([t.tag_id])}
                        className="rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                      >
                        Unclip
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            {remaining.length > 1 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void freeTags(remaining.map((t) => t.tag_id))}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#1C1917] text-xs font-bold text-white"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                Unclip &amp; Free All ({remaining.length})
              </button>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={onClose}
          className="flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[var(--bg)] text-xs font-semibold"
        >
          Done
        </button>
      </div>
    </div>
  );
}
