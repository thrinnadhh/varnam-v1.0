/**
 * Single Source of Truth for RBAC across Frontend & Cloudflare Worker Backend.
 *
 * Roles:
 *  - owner:           Full multi-branch control, admin management, cost/margin visibility
 *  - admin:           Single-branch operations, manages billing_manager & salesperson only
 *  - billing_manager: Counter billing POS, unclip, returns, shift close, tag reprint/replace
 *  - salesperson:     Floor scan, intake, shelf notes, move group, tag replace (no billing/KPIs)
 */

export const STAFF_ROLES = ["owner", "admin", "billing_manager", "salesperson"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

/**
 * Legacy/UI-preview states kept separate from DB staff roles.
 */
export type EffectiveAccessState = "public" | "handover_locked" | StaffRole;

export type Permission =
  // Branch & Staff Governance
  | "branch:switch_all"
  | "staff:manage_admins"
  | "staff:manage_branch"
  // Shop Settings
  | "settings:shop_edit"
  | "settings:shop_ops_edit"
  // Inventory & QR Tags
  | "inventory:intake"
  | "inventory:edit_shelf"
  | "inventory:move_group"
  | "inventory:graph_view"
  | "inventory:print_qr_pdf"
  | "inventory:reprint_tag"
  | "inventory:replace_tag"
  | "inventory:archive_soft"
  | "inventory:archive_hard"
  // Pricing & Cost Visibility
  | "pricing:edit_sale"
  | "pricing:view_cost"
  // Counter Billing & Returns
  | "billing:checkout"
  | "billing:unclip_tag"
  | "billing:discount_override"
  | "billing:returns"
  | "billing:void_invoice"
  // Reports & Analytics
  | "reports:branch_kpi"
  | "reports:shift_close"
  | "reports:margin_profit";

export const DEFAULT_HOME_BY_ROLE: Record<StaffRole, string> = {
  owner: "/admin",
  admin: "/admin",
  billing_manager: "/billing",
  salesperson: "/sales",
};

/**
 * Configurable Toggle A:
 * Keep `pricing:view_cost` and `reports:margin_profit` OFF for `admin` by default (Owner-only).
 * Flip these two flags to `true` to grant cost/margin visibility to branch Admins.
 */
export const ADMIN_CAN_VIEW_COST = false;
export const ADMIN_CAN_VIEW_MARGIN = false;

/**
 * Configurable Toggle B:
 * Salespersons can submit new items via `/intake`, but cannot edit `retail_price` / `sale_price`
 * on existing published items (requires `pricing:edit_sale`).
 */
export const SALESPERSON_CAN_EDIT_PUBLISHED_PRICE = false;

const OWNER_PERMISSIONS: Permission[] = [
  "branch:switch_all",
  "staff:manage_admins",
  "staff:manage_branch",
  "settings:shop_edit",
  "settings:shop_ops_edit",
  "inventory:intake",
  "inventory:edit_shelf",
  "inventory:move_group",
  "inventory:graph_view",
  "inventory:print_qr_pdf",
  "inventory:reprint_tag",
  "inventory:replace_tag",
  "inventory:archive_soft",
  "inventory:archive_hard",
  "pricing:edit_sale",
  "pricing:view_cost",
  "billing:checkout",
  "billing:unclip_tag",
  "billing:discount_override",
  "billing:returns",
  "billing:void_invoice",
  "reports:branch_kpi",
  "reports:shift_close",
  "reports:margin_profit",
];

const ADMIN_PERMISSIONS: Permission[] = [
  "staff:manage_branch",
  "settings:shop_ops_edit",
  "inventory:intake",
  "inventory:edit_shelf",
  "inventory:move_group",
  "inventory:graph_view",
  "inventory:print_qr_pdf",
  "inventory:reprint_tag",
  "inventory:replace_tag",
  "inventory:archive_soft",
  "pricing:edit_sale",
  "billing:checkout",
  "billing:unclip_tag",
  "billing:discount_override",
  "billing:returns",
  "billing:void_invoice",
  "reports:branch_kpi",
  "reports:shift_close",
  ...(ADMIN_CAN_VIEW_COST ? (["pricing:view_cost"] as Permission[]) : []),
  ...(ADMIN_CAN_VIEW_MARGIN ? (["reports:margin_profit"] as Permission[]) : []),
];

const BILLING_MANAGER_PERMISSIONS: Permission[] = [
  "inventory:reprint_tag",
  "inventory:replace_tag",
  "billing:checkout",
  "billing:unclip_tag",
  "billing:returns",
  "reports:shift_close",
];

const SALESPERSON_PERMISSIONS: Permission[] = [
  "inventory:intake",
  "inventory:edit_shelf",
  "inventory:move_group",
  "inventory:replace_tag",
  ...(SALESPERSON_CAN_EDIT_PUBLISHED_PRICE ? (["pricing:edit_sale"] as Permission[]) : []),
];

export const ROLE_PERMISSIONS: Record<StaffRole, ReadonlySet<Permission>> = {
  owner: new Set<Permission>(OWNER_PERMISSIONS),
  admin: new Set<Permission>(ADMIN_PERMISSIONS),
  billing_manager: new Set<Permission>(BILLING_MANAGER_PERMISSIONS),
  salesperson: new Set<Permission>(SALESPERSON_PERMISSIONS),
};

export function normalizeStaffRole(raw: string | null | undefined): StaffRole | null {
  if (!raw) return null;
  const r = raw.toLowerCase().trim();
  if (r === "cashier") return "billing_manager"; // legacy alias
  if (r === "owner" || r === "admin" || r === "billing_manager" || r === "salesperson") {
    return r;
  }
  return null;
}

export function getPermissionsForRole(role: StaffRole | null | undefined): Permission[] {
  if (!role) return [];
  const set = ROLE_PERMISSIONS[role];
  return set ? Array.from(set) : [];
}

export function hasPermission(
  role: EffectiveAccessState | null | undefined,
  permission: Permission
): boolean {
  if (!role || role === "public" || role === "handover_locked") return false;
  return ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}

export function hasAnyPermission(
  role: EffectiveAccessState | null | undefined,
  permissions: readonly Permission[]
): boolean {
  return permissions.some((p) => hasPermission(role, p));
}

/**
 * Privilege-escalation guard for staff management actions:
 *  - owner: can manage all roles (owner, admin, billing_manager, salesperson)
 *  - admin: can manage ONLY billing_manager and salesperson
 *  - others: none
 */
export function canManageTargetRole(
  actorRole: EffectiveAccessState | null | undefined,
  targetRole: StaffRole
): boolean {
  if (actorRole === "owner") return true;
  if (actorRole === "admin") {
    return targetRole === "billing_manager" || targetRole === "salesperson";
  }
  return false;
}

/**
 * Authoritative check for approving/rejecting product selling prices.
 *  - owner: always allowed
 *  - admin: allowed unless `can_approve_prices === false`
 *  - salesperson / billing_manager: never allowed
 */
export function canApprovePricesForMember(
  role: EffectiveAccessState | null | undefined,
  canApprovePrices?: boolean | null
): boolean {
  if (role === "owner") return true;
  if (role === "admin") return canApprovePrices !== false;
  return false;
}

export function getRoleDisplayLabel(role: EffectiveAccessState | string | null | undefined): string {
  switch (role) {
    case "owner":
      return "Owner";
    case "admin":
      return "Admin";
    case "billing_manager":
    case "cashier":
      return "Billing Manager";
    case "salesperson":
      return "Salesperson";
    case "handover_locked":
      return "Customer Handover";
    default:
      return "Public";
  }
}

export function getDefaultHomeRoute(role: EffectiveAccessState | null | undefined): string {
  if (!role || role === "public" || role === "handover_locked") return "/login";
  return DEFAULT_HOME_BY_ROLE[role] ?? "/login";
}

/**
 * Strip sensitive cost/margin fields whenever caller lacks `pricing:view_cost`.
 * Always removes keys completely (never replaces with 0 or null).
 */
const COST_MARGIN_KEYS = new Set(["cost_price", "supplier_name", "margin_pct", "profit"]);

export function stripCostFields<T>(value: T, role: EffectiveAccessState | null | undefined): T {
  if (hasPermission(role, "pricing:view_cost")) return value;
  return deepOmitKeys(value, COST_MARGIN_KEYS) as T;
}

/**
 * Strip both cost/margin AND shelf_note for public endpoints.
 */
const PUBLIC_FORBIDDEN_KEYS = new Set([
  "cost_price",
  "supplier_name",
  "margin_pct",
  "profit",
  "shelf_note",
  "staff_pin_hash",
]);

export function stripPublicForbiddenFields<T>(value: T): T {
  return deepOmitKeys(value, PUBLIC_FORBIDDEN_KEYS) as T;
}

function deepOmitKeys(input: unknown, forbidden: ReadonlySet<string>): unknown {
  if (input === null || input === undefined) return input;
  if (Array.isArray(input)) return input.map((item) => deepOmitKeys(item, forbidden));
  if (typeof input !== "object" || input instanceof Date) return input;

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (forbidden.has(k)) continue;
    out[k] = deepOmitKeys(v, forbidden);
  }
  return out;
}
