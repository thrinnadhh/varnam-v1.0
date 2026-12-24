export interface WhatsAppBillParams {
  phone: string;
  shopName: string;
  invoiceNumber: string;
  billedAtIst?: string | null;
  grandTotal: number;
  amountPaid?: number;
  balanceDue?: number;
  dueAtIst?: string | null;
  receiptUrl: string;
  mode?: "receipt" | "reminder" | "estimate" | "alteration_ready";
  estimateNumber?: string | null;
  itemCount?: number | null;
  pickupAtIst?: string | null;
  alterationNote?: string | null;
}

/**
 * Normalizes an Indian mobile number (10-digit, leading 0, or +91) to `91XXXXXXXXXX`.
 */
export function normalizeIndianPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `91${digits.slice(1)}`;
  if (digits.length === 12 && digits.startsWith("91")) return digits;
  return digits;
}

function formatInr(amount: number): string {
  return `₹${Number(amount || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function buildWhatsAppBillUrl(params: WhatsAppBillParams): string {
  const phone = normalizeIndianPhone(params.phone);
  const grandTotal = Number(params.grandTotal ?? 0);
  const balanceDue = Math.max(0, Number(params.balanceDue ?? 0));
  const amountPaid =
    params.amountPaid !== undefined ? Number(params.amountPaid) : Math.max(0, grandTotal - balanceDue);

  const lines: string[] = [];
  if (params.mode === "estimate") {
    const refNo = params.estimateNumber || params.invoiceNumber;
    lines.push(`Hello from *${params.shopName}*!`);
    lines.push(`Here is your estimate slip *${refNo}* (not a tax invoice).`);
    if (params.itemCount) lines.push(`Items: ${params.itemCount}`);
    lines.push(`Estimated Total: *${formatInr(grandTotal)}*`);
    if (params.pickupAtIst) lines.push(`Hold / Pickup by: ${params.pickupAtIst}`);
    if (params.alterationNote) lines.push(`Note: ${params.alterationNote}`);
  } else if (params.mode === "alteration_ready") {
    const refNo = params.estimateNumber || params.invoiceNumber;
    lines.push(`Hello from *${params.shopName}*!`);
    lines.push(`Your alteration order *${refNo}* is ready for pickup!`);
    if (params.itemCount) lines.push(`Items: ${params.itemCount}`);
    if (params.pickupAtIst) lines.push(`Pickup window: ${params.pickupAtIst}`);
    if (params.alterationNote) lines.push(`Details: ${params.alterationNote}`);
    if (grandTotal > 0) lines.push(`Estimate Total: ${formatInr(grandTotal)}`);
  } else if (params.mode === "reminder" && balanceDue > 0) {
    lines.push(`Hello from *${params.shopName}*!`);
    lines.push(`Friendly reminder for your pending balance on invoice *${params.invoiceNumber}*.`);
    if (params.billedAtIst) lines.push(`Billed: ${params.billedAtIst}`);
    lines.push(`Total: ${formatInr(grandTotal)}`);
    lines.push(`Paid: ${formatInr(amountPaid)}`);
    lines.push(`*Balance Due: ${formatInr(balanceDue)}*`);
    if (params.dueAtIst) lines.push(`Due by: ${params.dueAtIst}`);
    lines.push(`View receipt: ${params.receiptUrl}`);
  } else {
    lines.push(`Thank you for shopping at *${params.shopName}*!`);
    lines.push(`Invoice: *${params.invoiceNumber}*`);
    if (params.billedAtIst) lines.push(`Date: ${params.billedAtIst}`);
    lines.push(`Total: *${formatInr(grandTotal)}*`);
    if (balanceDue > 0) {
      lines.push(`Advance Paid: ${formatInr(amountPaid)}`);
      lines.push(`*Balance Due: ${formatInr(balanceDue)}*`);
      if (params.dueAtIst) lines.push(`Due by: ${params.dueAtIst}`);
    } else {
      lines.push(`Status: Paid in Full`);
    }
    lines.push(`Digital Receipt: ${params.receiptUrl}`);
  }

  const text = encodeURIComponent(lines.join("\n"));
  return `https://wa.me/${phone}?text=${text}`;
}

/**
 * Optional gated Meta WhatsApp Cloud API stub.
 * Only attempts delivery when WHATSAPP_CLOUD_ENABLED=true and credentials are configured.
 */
export async function sendWhatsAppCloudReceipt(
  params: WhatsAppBillParams
): Promise<{ sent: boolean; skipped?: boolean; reason?: string }> {
  if (process.env.WHATSAPP_CLOUD_ENABLED !== "true") {
    return { sent: false, skipped: true, reason: "WHATSAPP_CLOUD_ENABLED is not enabled" };
  }
  const token = process.env.WHATSAPP_CLOUD_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID;
  if (!token || !phoneNumberId) {
    return { sent: false, skipped: true, reason: "Missing WhatsApp Cloud API credentials" };
  }

  const to = normalizeIndianPhone(params.phone);
  const url = `https://graph.facebook.com/v20.0/${phoneNumberId}/messages`;
  const balanceDue = Math.max(0, Number(params.balanceDue ?? 0));
  const bodyText =
    balanceDue > 0
      ? `Thank you for shopping at ${params.shopName}! Invoice ${params.invoiceNumber} — Total ${formatInr(params.grandTotal)}, Paid ${formatInr(params.amountPaid ?? 0)}, Balance Due ${formatInr(balanceDue)}. Receipt: ${params.receiptUrl}`
      : `Thank you for shopping at ${params.shopName}! Invoice ${params.invoiceNumber} (${formatInr(params.grandTotal)}) — Paid in Full. Receipt: ${params.receiptUrl}`;

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to,
        type: "text",
        text: { body: bodyText },
      }),
    });
    if (!res.ok) {
      return { sent: false, reason: `HTTP ${res.status}` };
    }
    return { sent: true };
  } catch (err) {
    return { sent: false, reason: err instanceof Error ? err.message : "Network error" };
  }
}
