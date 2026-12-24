export interface UpiPaymentUriParams {
  upiId: string;
  payeeName: string;
  amount: number;
  note?: string | null;
}

/**
 * Builds an NPCI-compliant UPI payment deep link suitable for QR encoding.
 */
export function buildUpiPaymentUri({ upiId, payeeName, amount, note }: UpiPaymentUriParams): string {
  const pa = upiId.trim();
  const pn = payeeName.trim().slice(0, 60) || "Boutique";
  const safeAmount = Number.isFinite(amount) && amount > 0 ? amount.toFixed(2) : "0.00";
  const params = new URLSearchParams({
    pa,
    pn,
    am: safeAmount,
    cu: "INR",
  });
  const trimmedNote = note?.trim();
  if (trimmedNote) {
    params.set("tn", trimmedNote.slice(0, 80));
  }
  return `upi://pay?${params.toString()}`;
}
