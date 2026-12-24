"use client";

import { useCallback, useEffect, useState } from "react";
import { Clock, PauseCircle, Play, Trash2, X } from "lucide-react";
import { formatInr } from "@/lib/billing-math";

const MAX_HELD_CARTS = 10;

export function getHeldCartsStorageKey(shopId: string, branchId: string): string {
  return `varnam_held_carts:${shopId}:${branchId}`;
}

export function clearHeldCarts(shopId: string, branchId: string): void {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(getHeldCartsStorageKey(shopId, branchId));
    }
  } catch {
    // ignore storage errors
  }
}

export interface HeldCartItem {
  id: string;
  dress_item_id: string | null;
  tag_code: string | null;
  description: string;
  material?: string | null;
  size_code?: string | null;
  thumbnail_url?: string | null;
  qty: number;
  unit_price: number;
  tax_rate: number;
  approval_status?: string;
}

export interface HeldCart {
  id: string;
  note: string;
  parkedAt: string;
  items: HeldCartItem[];
  customer?: {
    isWalkIn?: boolean;
    phone?: string;
    name?: string;
    email?: string;
    gstin?: string;
    notes?: string;
    salespersonId?: string;
  };
  discount?: {
    type: "flat" | "percent";
    value: string;
  };
  couponCode?: string | null;
  paymentNote?: string;
}

function readHeldCarts(storageKey: string): HeldCart[] {
  try {
    if (typeof window === "undefined") return [];
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is HeldCart => Boolean(entry && typeof entry.id === "string" && Array.isArray(entry.items)))
      .slice(0, MAX_HELD_CARTS);
  } catch {
    return [];
  }
}

function writeHeldCarts(storageKey: string, carts: HeldCart[]): void {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(storageKey, JSON.stringify(carts.slice(0, MAX_HELD_CARTS)));
    }
  } catch {
    // ignore storage quota errors
  }
}

function formatParkedTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export interface HeldCartsDrawerProps {
  shopId: string;
  branchId: string;
  currentCartEmpty: boolean;
  onHoldCurrent: (note: string) => Omit<HeldCart, "id" | "parkedAt" | "note"> | null;
  onResume: (cart: HeldCart) => void;
}

export function HeldCartsDrawer({
  shopId,
  branchId,
  currentCartEmpty,
  onHoldCurrent,
  onResume,
}: HeldCartsDrawerProps) {
  const storageKey = getHeldCartsStorageKey(shopId, branchId);
  const [carts, setCarts] = useState<HeldCart[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [holdModalOpen, setHoldModalOpen] = useState(false);
  const [holdNote, setHoldNote] = useState("");
  const [holdError, setHoldError] = useState<string | null>(null);

  const reload = useCallback(() => {
    setCarts(readHeldCarts(storageKey));
  }, [storageKey]);

  useEffect(() => {
    reload();
  }, [reload]);

  function openHoldModal() {
    setHoldError(null);
    if (carts.length >= MAX_HELD_CARTS) {
      setHoldError(`Maximum ${MAX_HELD_CARTS} held carts reached. Resume or delete one first.`);
      setDrawerOpen(true);
      return;
    }
    setHoldNote("");
    setHoldModalOpen(true);
  }

  function confirmHold(e: React.FormEvent) {
    e.preventDefault();
    if (carts.length >= MAX_HELD_CARTS) {
      setHoldError(`Maximum ${MAX_HELD_CARTS} held carts reached.`);
      return;
    }
    const label = holdNote.trim() || `Held Bill #${carts.length + 1}`;
    const snapshot = onHoldCurrent(label);
    if (!snapshot) {
      setHoldModalOpen(false);
      return;
    }
    const nextCart: HeldCart = {
      ...snapshot,
      id: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `hold-${Date.now()}`,
      note: label,
      parkedAt: new Date().toISOString(),
    };
    const next = [nextCart, ...carts].slice(0, MAX_HELD_CARTS);
    setCarts(next);
    writeHeldCarts(storageKey, next);
    setHoldNote("");
    setHoldModalOpen(false);
  }

  function handleResume(cart: HeldCart) {
    onResume(cart);
    const next = carts.filter((c) => c.id !== cart.id);
    setCarts(next);
    writeHeldCarts(storageKey, next);
    setDrawerOpen(false);
  }

  function handleDelete(id: string) {
    const next = carts.filter((c) => c.id !== id);
    setCarts(next);
    writeHeldCarts(storageKey, next);
  }

  return (
    <>
      <div className="inline-flex items-center gap-1.5">
        <button
          type="button"
          disabled={currentCartEmpty}
          onClick={openHoldModal}
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-[#E6DDD0] bg-[#FAF7F2] px-3 text-xs font-semibold text-[#1C1917] hover:bg-[#F3EDE4] disabled:cursor-not-allowed disabled:opacity-45"
        >
          <PauseCircle className="h-3.5 w-3.5 text-[#B45309]" />
          Hold
        </button>

        <button
          type="button"
          onClick={() => {
            reload();
            setHoldError(null);
            setDrawerOpen(true);
          }}
          className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition ${
            carts.length > 0
              ? "border-amber-300 bg-[#FFFBEB] text-amber-950"
              : "border-[#E6DDD0] bg-white text-[#78716C] hover:text-[#1C1917]"
          }`}
        >
          <Clock className="h-3.5 w-3.5" />
          Held ({carts.length})
        </button>
      </div>

      {/* Hold Current Cart Modal */}
      {holdModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs">
          <form
            onSubmit={confirmHold}
            className="w-full max-w-sm space-y-4 rounded-3xl border border-[#E6DDD0] bg-white p-5 shadow-2xl"
          >
            <div className="flex items-start justify-between">
              <div>
                <h2 className="font-serif text-lg font-bold text-[#1C1917]">Hold / Park Cart</h2>
                <p className="text-[11px] text-[#78716C]">
                  Saved locally for this branch ({carts.length}/{MAX_HELD_CARTS} used).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHoldModalOpen(false)}
                className="rounded-lg p-1 text-[#78716C] hover:bg-neutral-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <label className="block space-y-1 text-xs">
              <span className="font-semibold text-[#1C1917]">Note / Label</span>
              <input
                autoFocus
                type="text"
                maxLength={80}
                value={holdNote}
                onChange={(e) => setHoldNote(e.target.value)}
                placeholder='e.g. "Mrs. Lakshmi — checking dupatta"'
                className="min-h-[42px] w-full rounded-xl border border-[#E6DDD0] px-3 text-xs outline-none focus:border-[#B45309]"
              />
            </label>

            {holdError && (
              <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {holdError}
              </p>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setHoldModalOpen(false)}
                className="min-h-[40px] rounded-xl border border-[#E6DDD0] px-4 text-xs font-semibold text-[#1C1917]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#B45309] px-4 text-xs font-bold text-white"
              >
                <PauseCircle className="h-4 w-4" /> Park Cart
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Held Carts Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-xs">
          <div className="flex h-full w-full max-w-md flex-col border-l border-[#E6DDD0] bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E6DDD0] px-5 py-4">
              <div>
                <h2 className="font-serif text-lg font-bold text-[#1C1917]">
                  Held Carts ({carts.length}/{MAX_HELD_CARTS})
                </h2>
                <p className="text-[11px] text-[#78716C]">
                  Resume a parked customer bill without re-scanning tags.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="rounded-full p-1.5 text-[#78716C] hover:bg-neutral-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {holdError && (
              <div className="mx-5 mt-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900">
                {holdError}
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-5 space-y-3">
              {carts.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#E6DDD0] bg-[#FAF7F2] py-12 text-center text-xs text-[#78716C]">
                  No parked carts right now. Use &ldquo;Hold&rdquo; on an active cart to park it.
                </div>
              ) : (
                carts.map((cart) => {
                  const total = cart.items.reduce((sum, item) => sum + item.unit_price * item.qty, 0);
                  return (
                    <div
                      key={cart.id}
                      className="rounded-2xl border border-[#E6DDD0] bg-[#FAF7F2] p-3.5 space-y-2.5 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-bold text-[#1C1917]">{cart.note}</p>
                          <p className="text-[11px] text-[#78716C]">
                            {formatParkedTime(cart.parkedAt)} · {cart.items.length} item(s)
                            {cart.customer?.name ? ` · ${cart.customer.name}` : ""}
                          </p>
                        </div>
                        <span className="shrink-0 font-bold tabular-nums text-[#1C1917]">
                          {formatInr(total)}
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-1">
                        {cart.items.slice(0, 3).map((item) => (
                          <span
                            key={item.id}
                            className="rounded-md border border-[#E6DDD0] bg-white px-2 py-0.5 text-[10px] font-medium text-[#1C1917]"
                          >
                            {item.tag_code ? `${item.tag_code} · ` : ""}
                            {item.description}
                          </span>
                        ))}
                        {cart.items.length > 3 && (
                          <span className="rounded-md bg-[#E6DDD0]/60 px-2 py-0.5 text-[10px] font-medium text-[#78716C]">
                            +{cart.items.length - 3} more
                          </span>
                        )}
                      </div>

                      <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => handleDelete(cart.id)}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => handleResume(cart)}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#1C1917] px-3 text-[11px] font-semibold text-white"
                        >
                          <Play className="h-3.5 w-3.5" /> Resume
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
