import type { BillingMode, PaymentMethod } from "@/types/database";
import { suggestApparelGstRateFromTagPrice } from "@/lib/gst-hsn";

export interface CheckoutLineDraft {
  dress_item_id?: string | null;
  description: string;
  hsn_code?: string | null;
  qty: number;
  unit_price: number;
  discount_amount: number;
  tax_rate: number;
}

export interface ComputedCheckoutLine extends CheckoutLineDraft {
  gross: number;
  total_discount: number;
  taxable_value: number;
  tax_amount: number;
  line_total: number;
}

export interface CheckoutTotals {
  lines: ComputedCheckoutLine[];
  subtotal: number;
  line_discount_total: number;
  bill_discount_amount: number;
  discount_total: number;
  tax_total: number;
  grand_total: number;
}

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function formatInr(amount: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(amount);
}

/**
 * Pure paisa-safe billing calculator mirroring create_checkout_invoice in Postgres.
 */
export function computeCheckoutTotals(params: {
  items: CheckoutLineDraft[];
  billDiscountAmount: number;
  billingMode: BillingMode;
  isTaxInclusive: boolean;
}): CheckoutTotals {
  const { items, billingMode, isTaxInclusive } = params;
  const billDisc = round2(Math.max(0, params.billDiscountAmount || 0));

  let subtotal = 0;
  let lineDiscTotal = 0;
  let netTotal = 0;

  const firstPass = items.map((item) => {
    const qty = item.dress_item_id ? 1 : Math.max(1, Math.floor(item.qty));
    const unitPrice = round2(Math.max(0, item.unit_price));
    const gross = round2(unitPrice * qty);
    const lineDisc = Math.min(gross, round2(Math.max(0, item.discount_amount || 0)));
    const netBeforeBill = round2(gross - lineDisc);
    const taxRate = billingMode === "tax_invoice" ? Math.max(0, item.tax_rate || 0) : 0;

    subtotal = round2(subtotal + gross);
    lineDiscTotal = round2(lineDiscTotal + lineDisc);
    netTotal = round2(netTotal + netBeforeBill);

    return {
      ...item,
      qty,
      unit_price: unitPrice,
      discount_amount: lineDisc,
      gross,
      netBeforeBill,
      taxRate,
    };
  });

  if (billDisc > netTotal) {
    throw new Error("Bill discount exceeds net subtotal.");
  }

  let remainingBillDisc = billDisc;
  let taxTotal = 0;
  let grandTotal = 0;

  const lines: ComputedCheckoutLine[] = firstPass.map((line, idx) => {
    let share = 0;
    if (netTotal > 0 && billDisc > 0) {
      share =
        idx === firstPass.length - 1
          ? remainingBillDisc
          : Math.min(remainingBillDisc, round2(billDisc * (line.netBeforeBill / netTotal)));
    }
    remainingBillDisc = round2(remainingBillDisc - share);

    const afterBillDisc = round2(line.netBeforeBill - share);
    // Statutory ₹2,500 apparel slab re-evaluation on discounted per-piece value
    const effectiveTaxRate =
      billingMode === "tax_invoice" && line.hsn_code?.trim() && line.taxRate > 0
        ? suggestApparelGstRateFromTagPrice(
            line.hsn_code,
            round2(afterBillDisc / Math.max(1, line.qty)),
            isTaxInclusive
          )
        : line.taxRate;

    let taxAmount = 0;
    let taxableValue = afterBillDisc;
    let lineTotal = afterBillDisc;

    if (billingMode === "tax_invoice" && effectiveTaxRate > 0) {
      if (isTaxInclusive) {
        taxAmount = round2((afterBillDisc * effectiveTaxRate) / (100 + effectiveTaxRate));
        taxableValue = round2(afterBillDisc - taxAmount);
        lineTotal = afterBillDisc;
      } else {
        taxAmount = round2((afterBillDisc * effectiveTaxRate) / 100);
        lineTotal = round2(afterBillDisc + taxAmount);
      }
    }

    taxTotal = round2(taxTotal + taxAmount);
    grandTotal = round2(grandTotal + lineTotal);

    return {
      dress_item_id: line.dress_item_id ?? null,
      description: line.description,
      hsn_code: line.hsn_code ?? null,
      qty: line.qty,
      unit_price: line.unit_price,
      discount_amount: line.discount_amount,
      tax_rate: effectiveTaxRate,
      gross: line.gross,
      total_discount: round2(line.discount_amount + share),
      taxable_value: taxableValue,
      tax_amount: taxAmount,
      line_total: lineTotal,
    };
  });

  return {
    lines,
    subtotal,
    line_discount_total: lineDiscTotal,
    bill_discount_amount: billDisc,
    discount_total: round2(lineDiscTotal + billDisc),
    tax_total: taxTotal,
    grand_total: grandTotal,
  };
}

export function validatePaymentSplit(
  payments: Array<{ method: PaymentMethod; amount: number }>,
  grandTotal: number
): { valid: boolean; paidTotal: number; balance: number } {
  const paidTotal = round2(payments.reduce((sum, p) => sum + (p.amount || 0), 0));
  const balance = round2(grandTotal - paidTotal);
  return {
    valid: payments.length > 0 && payments.every((p) => p.amount > 0) && Math.abs(balance) <= 0.01,
    paidTotal,
    balance,
  };
}
