import {
  canManageTargetRole,
  getDefaultHomeRoute,
  hasPermission,
  normalizeStaffRole,
  type EffectiveAccessState,
  type Permission,
  type StaffRole,
} from "@/lib/rbac/permissions";

export type { EffectiveAccessState, Permission, StaffRole };

/**
 * Backwards-compatible permission alias mapper delegating strictly to
 * `src/lib/rbac/permissions.ts` (Single Source of Truth).
 */
export type AppPermission =
  | "browse_public"
  | "create_group"
  | "intake"
  | "edit_shelf_note"
  | "move_group"
  | "replace_tag"
  | "edit_price_and_photos"
  | "delete_group_or_variant"
  | "view_cost_price"
  | "billing_checkout"
  | "unclip_tags"
  | "process_return"
  | "view_admin_overview"
  | "view_group_graph"
  | "view_qr_pool"
  | "generate_qr_batch"
  | "view_invoices"
  | "manage_settings"
  | "manage_floor_staff"
  | "manage_admin_and_owner_roles"
  | "view_scan_analytics";

const APP_PERM_MAP: Record<AppPermission, Permission | null> = {
  browse_public: null,
  create_group: "inventory:intake",
  intake: "inventory:intake",
  edit_shelf_note: "inventory:edit_shelf",
  move_group: "inventory:move_group",
  replace_tag: "inventory:replace_tag",
  edit_price_and_photos: "pricing:edit_sale",
  delete_group_or_variant: "inventory:archive_hard",
  view_cost_price: "pricing:view_cost",
  billing_checkout: "billing:checkout",
  unclip_tags: "billing:unclip_tag",
  process_return: "billing:returns",
  view_admin_overview: "reports:branch_kpi",
  view_group_graph: "inventory:graph_view",
  view_qr_pool: "inventory:print_qr_pdf",
  generate_qr_batch: "inventory:print_qr_pdf",
  view_invoices: "reports:shift_close",
  manage_settings: "settings:shop_ops_edit",
  manage_floor_staff: "staff:manage_branch",
  manage_admin_and_owner_roles: "staff:manage_admins",
  view_scan_analytics: "reports:branch_kpi",
};

function toEffectiveState(state: string | null | undefined): EffectiveAccessState {
  if (state === "public" || state === "handover_locked") return state;
  return normalizeStaffRole(state) ?? "public";
}

export function can(state: EffectiveAccessState | string, permission: AppPermission): boolean {
  const eff = toEffectiveState(state);
  if (permission === "browse_public") return true;
  const mapped = APP_PERM_MAP[permission];
  if (!mapped) return false;
  return hasPermission(eff, mapped);
}

export function getLandingRouteForRole(state: EffectiveAccessState | string): string {
  return getDefaultHomeRoute(toEffectiveState(state));
}

export function canAccessRoute(state: EffectiveAccessState | string, pathname: string): boolean {
  const eff = toEffectiveState(state);
  if (
    pathname === "/" ||
    pathname === "/login" ||
    pathname.startsWith("/q/") ||
    pathname.startsWith("/v/") ||
    pathname.startsWith("/r/") ||
    pathname.startsWith("/shop/")
  ) {
    return true;
  }

  if (eff === "public" || eff === "handover_locked") return false;

  if (pathname === "/change-password" || pathname.startsWith("/change-password/")) {
    return true;
  }
  if (pathname === "/security" || pathname.startsWith("/security/")) {
    return true;
  }

  if (pathname === "/sales" || pathname.startsWith("/sales/")) {
    return hasPermission(eff, "inventory:intake") || hasPermission(eff, "inventory:reprint_tag");
  }
  if (pathname === "/scan" || pathname.startsWith("/scan/")) {
    return hasPermission(eff, "inventory:intake") || hasPermission(eff, "inventory:reprint_tag");
  }
  if (pathname.startsWith("/intake")) return hasPermission(eff, "inventory:intake");
  if (pathname.startsWith("/billing")) return hasPermission(eff, "billing:checkout");

  if (pathname === "/admin") return hasPermission(eff, "reports:branch_kpi");
  if (pathname.startsWith("/admin/graph") || pathname.startsWith("/admin/groups")) {
    return hasPermission(eff, "inventory:graph_view");
  }
  if (pathname.startsWith("/admin/inventory")) {
    return hasPermission(eff, "reports:branch_kpi");
  }
  if (pathname.startsWith("/admin/approvals") || pathname.startsWith("/admin/coupons")) {
    return hasPermission(eff, "staff:manage_branch") || hasPermission(eff, "staff:manage_admins");
  }
  if (pathname.startsWith("/admin/qr-studio") || pathname.startsWith("/admin/qr-pool")) {
    return hasPermission(eff, "inventory:print_qr_pdf");
  }
  if (pathname.startsWith("/admin/finance") || pathname.startsWith("/admin/invoices")) {
    return hasPermission(eff, "billing:returns") || hasPermission(eff, "reports:branch_kpi");
  }
  if (pathname.startsWith("/admin/staff")) {
    return hasPermission(eff, "staff:manage_branch") || hasPermission(eff, "staff:manage_admins");
  }
  if (pathname === "/admin/vault" || pathname.startsWith("/admin/vault/")) {
    return eff === "owner" || eff === "admin";
  }
  if (pathname.startsWith("/admin/purchases")) {
    return eff === "owner" || eff === "admin";
  }
  if (pathname.startsWith("/admin/settings")) {
    return hasPermission(eff, "settings:shop_ops_edit") || hasPermission(eff, "settings:shop_edit");
  }
  if (pathname === "/admin/subscription" || pathname.startsWith("/admin/subscription/")) {
    return hasPermission(eff, "settings:shop_edit");
  }
  if (pathname === "/super-admin" || pathname.startsWith("/super-admin/")) {
    return false;
  }

  return false;
}

export function canManageTargetMember(
  actorState: EffectiveAccessState | string,
  targetRole: StaffRole | string
): boolean {
  const target = normalizeStaffRole(targetRole);
  if (!target) return false;
  return canManageTargetRole(toEffectiveState(actorState), target);
}
