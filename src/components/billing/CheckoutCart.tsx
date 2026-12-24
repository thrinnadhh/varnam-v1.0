"use client";

import { motion } from "framer-motion";
import { Plus, Trash2 } from "lucide-react";
import { formatInr } from "@/lib/billing-math";
import { HangTagChip } from "@/components/ui/HangTagChip";

export interface CartLine {
  id: string;
  dress_item_id: string | null;
  tag_code: string | null;
  description: string;
  size_code: string | null;
  hsn_code: string | null;
  qty: number;
  unit_price: number;
  discount_amount: number;
  tax_rate: number;
}

interface CheckoutCartProps {
  lines: CartLine[];
  onUpdateLine: (id: string, patch: Partial<CartLine>) => void;
  onRemoveLine: (id: string) => void;
  onAddCustomAddon: () => void;
  billDiscount: number;
  onBillDiscountChange: (val: number) => void;
  isTaxMode: boolean;
}

export function CheckoutCart({
  lines,
  onUpdateLine,
  onRemoveLine,
  onAddCustomAddon,
  billDiscount,
  onBillDiscountChange,
  isTaxMode,
}: CheckoutCartProps) {
  const subtotal = lines.reduce(
    (sum, l) => sum + Math.max(0, l.unit_price * l.qty - l.discount_amount),
    0
  );
  const taxTotal = isTaxMode
    ? lines.reduce((sum, l) => {
        const net = Math.max(0, l.unit_price * l.qty - l.discount_amount);
        return sum + (l.tax_rate > 0 ? Math.round((net * l.tax_rate) / 100 * 100) / 100 : 0);
      }, 0)
    : 0;
  const grandTotal = Math.max(0, Math.round((subtotal - billDiscount + taxTotal) * 100) / 100);

  return (
    <div className="receipt-serrated rounded-t-2xl border border-b-0 border-[var(--border-warm)] bg-white p-4 pb-5 shadow-[0_6px_22px_rgba(28,25,23,0.05)] space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="font-serif text-lg font-bold text-[var(--ink-primary)]">
          Order Ticket ({lines.length})
        </h2>
        <button
          type="button"
          onClick={onAddCustomAddon}
          className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-[var(--border-warm)] bg-[var(--bg-canvas)] px-2.5 text-xs font-semibold text-[#B45309] hover:bg-[#FEF3C7]"
        >
          <Plus className="h-3.5 w-3.5" />
          Custom Add-On
        </button>
      </div>

      {lines.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border-warm)] bg-[var(--bg-canvas)] py-8 text-center text-xs text-[var(--ink-muted)]">
          Scan a dress QR hang-tag or add a custom tailoring/add-on line.
        </div>
      ) : (
        <div className="space-y-2.5">
          {lines.map((line) => (
            <motion.div
              key={line.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16 }}
              className="space-y-2 rounded-xl border border-[var(--border-warm)] bg-[var(--bg-canvas)] p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  {line.dress_item_id ? (
                    <>
                      <p className="truncate text-xs font-bold text-[var(--ink-primary)]">
                        {line.description}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--ink-muted)]">
                        {line.tag_code && (
                          <HangTagChip tagCode={line.tag_code} status="available" size="sm" />
                        )}
                        <span>Size {line.size_code || "FREE"}</span>
                        {isTaxMode && line.tax_rate > 0 ? <span>· GST {line.tax_rate}%</span> : null}
                      </div>
                    </>
                  ) : (
                    <input
                      type="text"
                      value={line.description}
                      onChange={(e) => onUpdateLine(line.id, { description: e.target.value })}
                      placeholder="Add-on (e.g. Falls/Pico, Stitching)"
                      className="min-h-[38px] w-full rounded-lg border border-[var(--border-warm)] bg-white px-2.5 text-xs"
                    />
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onRemoveLine(line.id)}
                  className="p-1 text-[var(--ink-muted)] hover:text-[#DC2626]"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-[10px] font-medium text-[var(--ink-muted)]">Price ₹</label>
                  {line.dress_item_id !== null ? (
                    <input
                      type="number"
                      min={0}
                      value={line.unit_price}
                      readOnly
                      aria-readonly="true"
                      className="min-h-[36px] w-full rounded-lg border border-[var(--border-warm)] bg-neutral-100 px-2 text-xs tabular-nums text-[var(--ink-muted)] cursor-not-allowed"
                    />
                  ) : (
                    <input
                      type="number"
                      min={0}
                      value={line.unit_price}
                      onChange={(e) =>
                        onUpdateLine(line.id, { unit_price: Math.max(0, Number(e.target.value)) })
                      }
                      className="min-h-[36px] w-full rounded-lg border border-[var(--border-warm)] bg-white px-2 text-xs tabular-nums"
                    />
                  )}
                </div>
                <div>
                  <label className="text-[10px] font-medium text-[var(--ink-muted)]">Line Disc ₹</label>
                  <input
                    type="number"
                    min={0}
                    value={line.discount_amount}
                    onChange={(e) =>
                      onUpdateLine(line.id, {
                        discount_amount: Math.max(0, Number(e.target.value)),
                      })
                    }
                    className="min-h-[36px] w-full rounded-lg border border-[var(--border-warm)] bg-white px-2 text-xs tabular-nums"
                  />
                </div>
                <div className="text-right">
                  <label className="text-[10px] font-medium text-[var(--ink-muted)]">Net</label>
                  <p className="py-1.5 text-xs font-bold tabular-nums text-[var(--ink-primary)]">
                    {formatInr(Math.max(0, line.unit_price * line.qty - line.discount_amount))}
                  </p>
                </div>
              </div>
            </motion.div>
          ))}
        </div>
      )}

      <div className="stitch-divider space-y-1.5 pt-3 text-xs">
        <div className="flex justify-between">
          <span className="text-[var(--ink-muted)]">Subtotal</span>
          <span className="font-semibold tabular-nums">{formatInr(subtotal)}</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-[var(--ink-muted)]">Bill Discount (₹)</span>
          <input
            type="number"
            min={0}
            value={billDiscount}
            onChange={(e) => onBillDiscountChange(Math.max(0, Number(e.target.value)))}
            className="min-h-[34px] w-24 rounded-lg border border-[var(--border-warm)] px-2 text-right text-xs tabular-nums"
          />
        </div>
        {isTaxMode && (
          <div className="flex justify-between">
            <span className="text-[var(--ink-muted)]">GST (CGST + SGST)</span>
            <span className="tabular-nums">{formatInr(taxTotal)}</span>
          </div>
        )}
        <div className="flex justify-between pt-2 text-base font-bold text-[var(--ink-primary)]">
          <span>Grand Total</span>
          <motion.span
            key={grandTotal}
            initial={{ scale: 1.06, color: "#B45309" }}
            animate={{ scale: 1, color: "#1C1917" }}
            transition={{ duration: 0.2 }}
            className="tabular-nums"
          >
            {formatInr(grandTotal)}
          </motion.span>
        </div>
      </div>
    </div>
  );
}
