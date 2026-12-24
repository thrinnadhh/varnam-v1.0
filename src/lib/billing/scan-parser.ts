/**
 * Extracts a QR short token or tag code from:
 * - Full URLs (`https://app.example.com/q/A4K9?ref=1`)
 * - Relative paths (`/q/A4K9`, `/scan?tag=A4K9`)
 * - Bare tokens/codes (`A4K9`, `VRN-0042`)
 * Returns `null` for empty or unrecognized garbage strings.
 */
export function parseScannedQrToken(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Reject multiline or excessively long garbage
  if (trimmed.length > 512 || /[\r\n]/.test(trimmed)) return null;

  // URL or path containing /q/<token>
  const qPathMatch = trimmed.match(/(?:^|\/)q\/([A-Za-z0-9_-]{3,32})(?:[/?#]|$)/i);
  if (qPathMatch?.[1]) {
    return qPathMatch[1].toUpperCase();
  }

  // Try parsing as URL for ?tag= / ?code= / ?token=
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith("/")) {
    try {
      const parsed = new URL(trimmed, "https://local.varnam");
      const qp =
        parsed.searchParams.get("tag") ||
        parsed.searchParams.get("code") ||
        parsed.searchParams.get("token");
      if (qp && /^[A-Za-z0-9_-]{3,32}$/.test(qp.trim())) {
        return qp.trim().toUpperCase();
      }
      return null;
    } catch {
      return null;
    }
  }

  // Bare token or tag code (e.g. A4K9, VRN-0042)
  if (/^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$/.test(trimmed)) {
    return trimmed.toUpperCase();
  }

  return null;
}
