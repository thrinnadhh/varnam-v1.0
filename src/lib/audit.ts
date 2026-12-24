import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { hasPermission, type StaffRole } from "@/lib/rbac/permissions";

export interface ShopPolicy {
  shop_id: string;
  invoice_prefix: string;
  receipt_footer: string | null;
  max_billing_discount_pct: number;
  return_window_days: number;
  refund_default_store_credit: boolean;
  unclip_alert_hours: number;
  admin_can_view_cost_price: boolean;
  logo_url: string | null;
  whatsapp_receipt_template: string | null;
  public_shop_enabled: boolean;
}

export async function getShopPolicy(shopId: string): Promise<ShopPolicy> {
  const admin = createAdminSupabaseClient();
  const { data } = await admin
    .from("shop_policies")
    .select("*")
    .eq("shop_id", shopId)
    .maybeSingle();

  return {
    shop_id: shopId,
    invoice_prefix: (data?.invoice_prefix as string) || "INV-",
    receipt_footer: (data?.receipt_footer as string | null) ?? "Thank you for shopping with us!",
    max_billing_discount_pct: Number(data?.max_billing_discount_pct ?? 10),
    return_window_days: Number(data?.return_window_days ?? 7),
    refund_default_store_credit: Boolean(data?.refund_default_store_credit ?? true),
    unclip_alert_hours: Number(data?.unclip_alert_hours ?? 2),
    admin_can_view_cost_price: Boolean(data?.admin_can_view_cost_price ?? false),
    logo_url: (data?.logo_url as string | null) ?? null,
    whatsapp_receipt_template: (data?.whatsapp_receipt_template as string | null) ?? null,
    public_shop_enabled: Boolean(data?.public_shop_enabled ?? true),
  };
}

/**
 * Policy-aware cost/margin visibility:
 * - owner: always true
 * - admin: only if shop_policies.admin_can_view_cost_price === true
 * - billing_manager / salesperson: always false
 */
export function canRoleViewCostByPolicy(role: StaffRole, policy: ShopPolicy): boolean {
  if (hasPermission(role, "pricing:view_cost")) return true;
  if (role === "admin" && policy.admin_can_view_cost_price) return true;
  return false;
}

const SENSITIVE_AUDIT_KEYS = new Set([
  "staff_pin_hash",
  "new_staff_pin",
  "staff_pin",
  "pin",
  "password",
  "temp_password",
  "default_password",
  "token",
  "access_token",
  "refresh_token",
  "secret",
  "authorization",
  "service_role_key",
  "api_key",
  "cost_price",
  "wholesale_price",
  "purchase_price",
  "supplier_cost",
  "supplier_name",
  "margin",
  "margin_pct",
  "margin_amount",
  "profit",
]);

function scrubSensitiveAuditValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(scrubSensitiveAuditValue);
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_AUDIT_KEYS.has(k.toLowerCase())) continue;
      out[k] = scrubSensitiveAuditValue(v);
    }
    return out;
  }
  return value;
}

export async function writeAuditLog(entry: {
  shopId: string;
  branchId?: string | null;
  actorUserId?: string | null;
  actorRole: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  beforeJson?: unknown;
  afterJson?: unknown;
  reason?: string | null;
}): Promise<void> {
  try {
    const admin = createAdminSupabaseClient();
    await admin.from("audit_logs").insert({
      shop_id: entry.shopId,
      branch_id: entry.branchId ?? entry.shopId,
      actor_user_id: entry.actorUserId ?? null,
      actor_role: entry.actorRole,
      action: entry.action,
      entity_type: entry.entityType,
      entity_id: entry.entityId ?? null,
      before_json: entry.beforeJson !== undefined ? scrubSensitiveAuditValue(entry.beforeJson) : null,
      after_json: entry.afterJson !== undefined ? scrubSensitiveAuditValue(entry.afterJson) : null,
      reason: entry.reason ?? null,
    });
  } catch (err) {
    console.warn("[audit_logs] write warning:", err instanceof Error ? err.message : err);
  }
}

export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR)
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildUtf8Csv(headers: string[], rows: Array<Array<unknown>>): string {
  const bom = "\uFEFF";
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((r) => r.map(escapeCsvCell).join(",")),
  ];
  return bom + lines.join("\r\n");
}
