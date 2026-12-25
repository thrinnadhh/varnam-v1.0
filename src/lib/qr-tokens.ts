import crypto from "crypto";

/**
 * Unambiguous uppercase Base32 alphabet excluding 0, O, 1, I, L
 */
export const BASE32_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const SHORT_TOKEN_LENGTH = 6;

export function generateShortToken(length = SHORT_TOKEN_LENGTH): string {
  const bytes = crypto.randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += BASE32_ALPHABET[bytes[i] % BASE32_ALPHABET.length];
  }
  return out;
}

export function isValidShortToken(token: string): boolean {
  if (!token || token.length !== SHORT_TOKEN_LENGTH) return false;
  return /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/.test(token.toUpperCase());
}

export function formatTagCode(shopCode: string, seq: number): string {
  return `${shopCode.toUpperCase()}-${String(seq).padStart(4, "0")}`;
}

export function buildShortQrUrl(shortToken: string, domain?: string): string {
  const base = (
    domain ||
    process.env.NEXT_PUBLIC_SHORT_QR_DOMAIN ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "https://vastramqr.com"
  ).replace(/\/+$/, "");
  return `${base}/q/${shortToken.toUpperCase()}`;
}

/**
 * Extract a short token or numeric tag suffix from a scanned QR string or manual input.
 */
export function parseScannedQrInput(input: string): {
  type: "token" | "tag_code" | "suffix";
  value: string;
} {
  const trimmed = input.trim();
  const urlMatch = trimmed.match(/\/q\/([A-Za-z0-9]{6})/i);
  if (urlMatch) {
    return { type: "token", value: urlMatch[1].toUpperCase() };
  }
  if (/^[A-Z0-9]{3,5}-\d{1,6}$/i.test(trimmed)) {
    return { type: "tag_code", value: trimmed.toUpperCase() };
  }
  if (/^\d{1,6}$/.test(trimmed)) {
    return { type: "suffix", value: trimmed.padStart(4, "0") };
  }
  return { type: "token", value: trimmed.toUpperCase() };
}

/**
 * Hash a 4-digit staff handover PIN using Node built-in scrypt.
 * Format: "<saltHex>:<derivedHex>"
 */
export function hashStaffPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(pin, salt, 32).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyStaffPin(pin: string, storedHash: string | null | undefined): boolean {
  if (!storedHash || !storedHash.includes(":")) return false;
  const [salt, keyHex] = storedHash.split(":");
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(pin, salt, 32);
  const keyBuf = Buffer.from(keyHex, "hex");
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function buildPermanentVariantUrl(variantId: string): string {
  const rawBase =
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    process.env.NEXT_PUBLIC_SHORT_QR_DOMAIN?.trim() ||
    "https://vastramqr.com";
  return `${rawBase.replace(/\/+$/, "")}/v/${variantId}`;
}

/**
 * Extracts Supabase RPC error prefix ('CONFLICT:', 'VALIDATION:', 'FORBIDDEN:', 'NOT_FOUND:')
 * into clean HTTP status codes for Route Handlers.
 */
export function mapRpcErrorToHttpStatus(message: string): {
  status: number;
  error: string;
} {
  if (message.startsWith("CONFLICT:")) {
    return { status: 409, error: message.replace(/^CONFLICT:\s*/, "") };
  }
  if (message.startsWith("VALIDATION:")) {
    return { status: 400, error: message.replace(/^VALIDATION:\s*/, "") };
  }
  if (message.startsWith("FORBIDDEN:")) {
    return { status: 403, error: message.replace(/^FORBIDDEN:\s*/, "") };
  }
  if (message.startsWith("NOT_FOUND:")) {
    return { status: 404, error: message.replace(/^NOT_FOUND:\s*/, "") };
  }
  return { status: 500, error: message || "Unexpected database error" };
}
