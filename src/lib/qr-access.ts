/**
 * Determines whether the Staff/Owner action control ("Lock for Customer")
 * may be shown on a public QR scan page `/q/[shortToken]`.
 *
 * Strictly requires the logged-in viewer's `shopCode` to match the QR item's `shopCode`.
 * Prevents cross-tenant role confusion when a logged-in Shop 2 user (Sales/Admin/Owner)
 * scans Shop 1's public QR link.
 */
export function canShowStaffControlsOnQr(
  viewer: { shopCode?: string | null; role?: string | null } | null | undefined,
  qrShopCode: string | null | undefined
): boolean {
  if (!viewer?.role || !viewer.shopCode || !qrShopCode) return false;
  return viewer.shopCode.trim().toUpperCase() === qrShopCode.trim().toUpperCase();
}
