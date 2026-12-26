import { hasPermission, type StaffRole } from "@/lib/rbac/permissions";

export type QrVisibilityMode = "public" | "staff_only";

export interface QrViewerContext {
  userId?: string | null;
  shopId?: string | null;
  shopCode?: string | null;
  role?: StaffRole | string | null;
  isActive?: boolean;
}

export interface QrAccessPolicy {
  isSameShopMember: boolean;
  viewerState: "same_shop" | "unauthenticated" | "other_shop";
  canViewGarment: boolean;
  canViewSellingPrice: boolean;
  canViewCostPrice: boolean;
  canShowStaffControls: boolean;
}

/**
 * Pure server-side QR visibility & price-hiding policy resolver.
 * Never trust client role flags alone — every privilege requires exact shop match.
 */
export function resolveQrAccessPolicy(params: {
  qrVisibilityMode: QrVisibilityMode | string | null | undefined;
  qrPublicShowPrice: boolean | null | undefined;
  viewer: QrViewerContext | null | undefined;
  qrShopId?: string | null;
  qrShopCode?: string | null;
}): QrAccessPolicy {
  const mode: QrVisibilityMode =
    params.qrVisibilityMode === "staff_only" ? "staff_only" : "public";
  const publicShowPrice = params.qrPublicShowPrice !== false;

  const viewer = params.viewer;
  const isAuthenticated = Boolean(viewer?.role && viewer.isActive !== false);

  const sameById = Boolean(
    isAuthenticated && viewer?.shopId && params.qrShopId && viewer.shopId === params.qrShopId
  );
  const sameByCode = Boolean(
    isAuthenticated &&
      viewer?.shopCode &&
      params.qrShopCode &&
      viewer.shopCode.trim().toUpperCase() === params.qrShopCode.trim().toUpperCase()
  );
  const isSameShopMember = Boolean(sameById || sameByCode);

  const viewerState: QrAccessPolicy["viewerState"] = !isAuthenticated
    ? "unauthenticated"
    : isSameShopMember
      ? "same_shop"
      : "other_shop";

  const canViewGarment = mode === "public" || isSameShopMember;
  const canViewSellingPrice = isSameShopMember || (mode === "public" && publicShowPrice);
  const canViewCostPrice = Boolean(
    isSameShopMember && viewer?.role && hasPermission(viewer.role as StaffRole, "pricing:view_cost")
  );

  return {
    isSameShopMember,
    viewerState,
    canViewGarment,
    canViewSellingPrice,
    canViewCostPrice,
    canShowStaffControls: isSameShopMember,
  };
}

/**
 * Legacy helper retained for backward compatibility & direct UI gating.
 * Strictly requires the logged-in viewer's `shopCode` to match the QR item's `shopCode`.
 */
export function canShowStaffControlsOnQr(
  viewer: { shopCode?: string | null; role?: string | null } | null | undefined,
  qrShopCode: string | null | undefined
): boolean {
  if (!viewer?.role || !viewer.shopCode || !qrShopCode) return false;
  return viewer.shopCode.trim().toUpperCase() === qrShopCode.trim().toUpperCase();
}
