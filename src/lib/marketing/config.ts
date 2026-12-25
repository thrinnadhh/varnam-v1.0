export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL || "https://vastramqr.com"
).replace(/\/+$/, "");

export const APP_URL = (
  process.env.NEXT_PUBLIC_APP_URL || "https://vastramqr.com"
).replace(/\/+$/, "");

export const WHATSAPP_NUMBER = (
  process.env.NEXT_PUBLIC_WHATSAPP_NUMBER || "919999999999"
).replace(/[^\d]/g, "");

export const SUPPORT_EMAIL = "hello@varnam.in";

export function buildWhatsAppUrl(message: string): string {
  return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`;
}

export const DEFAULT_DEMO_WA_MESSAGE =
  "Hi Varnam team! I run a boutique and would like a 10-minute live demo of QR tagging, owner approvals, and split UPI + Cash billing.";
