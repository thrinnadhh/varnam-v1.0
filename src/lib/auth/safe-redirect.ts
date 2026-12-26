/**
 * Sanitizes a `?next=` redirect target on `/login` to prevent open redirects.
 * Accepts only clean internal relative paths (e.g. `/admin`, `/billing?tab=due`).
 * Rejects external schemes, protocol-relative URLs (`//`), backslash variants (`/\`),
 * embedded backslashes, and ASCII control characters.
 */
export function sanitizeLoginNext(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  if (!raw.startsWith("/")) return null;
  if (raw.startsWith("//") || raw.startsWith("/\\")) return null;
  if (raw.includes("\\")) return null;
  if (/[\x00-\x1f\x7f]/.test(raw)) return null;
  return raw;
}
