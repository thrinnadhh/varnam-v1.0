"use client";

import { useState } from "react";
import Link from "next/link";
import { Lock, Unlock, X, ReceiptIndianRupee, Loader2 } from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api/client";
import { useToast } from "@/components/layout/ToastProvider";

export function StaffPinDrawer({
  shortToken,
  tagCode,
  itemId,
  itemStatus,
}: {
  shortToken: string;
  tagCode: string;
  itemId: string | null;
  itemStatus: string | null;
  variantId: string | null;
}) {
  const { pushToast } = useToast();
  const [open, setOpen] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  const [pin, setPin] = useState("");
  const [shelfNote, setShelfNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function verifyPin() {
    setError(null);
    setLoading(true);
    try {
      await apiFetch("/api/staff/verify-pin", {
        method: "POST",
        body: JSON.stringify({ pin }),
      });
      setUnlocked(true);
      setPin("");
      if (itemId) {
        const d = await apiFetch<{ item?: { shelf_note?: string | null } }>(
          `/api/inventory/items/${itemId}`
        );
        setShelfNote(d.item?.shelf_note ?? "");
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Incorrect PIN");
    } finally {
      setLoading(false);
    }
  }

  async function saveShelfNote() {
    if (!itemId) return;
    setLoading(true);
    try {
      await apiFetch(`/api/inventory/items/${itemId}`, {
        method: "PATCH",
        body: JSON.stringify({ shelf_note: shelfNote }),
      });
      pushToast("Shelf note saved");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save shelf note");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed bottom-5 right-5 z-40 inline-flex h-12 w-12 items-center justify-center rounded-full bg-[#1C1917] text-white shadow-lg"
        aria-label="Open Staff Drawer"
      >
        {unlocked ? <Unlock className="h-5 w-5 text-amber-300" /> : <Lock className="h-5 w-5" />}
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 sm:items-center">
          <div className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="font-mono text-xs font-bold text-[#B45309]">{tagCode}</p>
                <h2 className="text-sm font-bold">{unlocked ? "Staff Actions" : "Enter 4-Digit Shop PIN"}</h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  setUnlocked(false);
                }}
                className="rounded-full p-1.5 hover:bg-neutral-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {error && <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}

            {!unlocked ? (
              <div className="space-y-3">
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  placeholder="••••"
                  className="min-h-[48px] w-full rounded-xl border border-[var(--line)] text-center font-mono text-xl tracking-[0.5em]"
                />
                <button
                  type="button"
                  disabled={loading || pin.length !== 4}
                  onClick={() => void verifyPin()}
                  className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#1C1917] text-sm font-semibold text-white disabled:opacity-50"
                >
                  {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                  Unlock Staff Tools
                </button>
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                {itemId && (
                  <div className="space-y-2">
                    <label className="font-semibold">Shelf Location Note</label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={shelfNote}
                        onChange={(e) => setShelfNote(e.target.value)}
                        placeholder="Rack B2 · Bag 4"
                        className="flex-1 rounded-xl border border-[var(--line)] px-3 py-2"
                      />
                      <button
                        type="button"
                        onClick={() => void saveShelfNote()}
                        className="rounded-xl bg-[var(--ink)] px-3 py-2 font-semibold text-white"
                      >
                        Save
                      </button>
                    </div>
                  </div>
                )}

                {itemStatus === "available" && (
                  <Link
                    href={`/billing?scan=${encodeURIComponent(shortToken)}`}
                    className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 font-semibold text-white"
                  >
                    <ReceiptIndianRupee className="h-4 w-4" />
                    Add to Counter Bill
                  </Link>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setUnlocked(false);
                    setOpen(false);
                  }}
                  className="flex min-h-[44px] w-full items-center justify-center rounded-xl border border-[var(--line)] font-semibold"
                >
                  Lock for Customer
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
