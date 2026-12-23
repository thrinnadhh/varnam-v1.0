import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import type { StaffRole } from "@/lib/rbac/permissions";

export type AuditAction =
  | "price_updated"
  | "product_edited"
  | "shelf_updated"
  | "qr_bound"
  | "qr_replaced"
  | "cover_photo_set"
  | "photo_deleted"
  | "group_moved"
  | "csv_imported"
  | "permission_toggled"
  | "member_updated"
  | "settings_updated"
  | "theme_updated"
  | "password_reset"
  | "eod_drawer_closed"
  | "qr_batch_generated"
  | "tag.force_unclip"
  | "pin.unlock"
  | "shift.close";

const SENSITIVE_KEYS = new Set([
  "staff_pin_hash",
  "new_staff_pin",
  "staff_pin",
  "pin",
  "password",
  "token",
  "access_token",
  "refresh_token",
  "secret",
  "authorization",
  "service_role_key",
  "api_key",
  "cost_price",
  "supplier_name",
  "margin_pct",
]);

function scrubValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(scrubValue);
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(k.toLowerCase())) continue;
      out[k] = scrubValue(v);
    }
    return out;
  }
  return value;
}

export function sanitizeAuditDiff(
  before?: Record<string, unknown> | null,
  after?: Record<string, unknown> | null
): {
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  changed_fields: string[];
} {
  const cleanBefore = before ? (scrubValue(before) as Record<string, unknown>) : null;
  const cleanAfter = after ? (scrubValue(after) as Record<string, unknown>) : null;
  const keys = new Set<string>([
    ...Object.keys(cleanBefore ?? {}),
    ...Object.keys(cleanAfter ?? {}),
  ]);
  const changed_fields: string[] = [];
  for (const key of keys) {
    if (key === "display_code" || key === "tag_code") continue;
    const bVal = cleanBefore?.[key];
    const aVal = cleanAfter?.[key];
    if (JSON.stringify(bVal) !== JSON.stringify(aVal)) {
      changed_fields.push(key);
    }
  }
  return { before: cleanBefore, after: cleanAfter, changed_fields };
}

export async function recordAuditLog(entry: {
  shopId: string;
  branchId?: string | null;
  actorUserId?: string | null;
  actorRole: StaffRole | "system";
  action: AuditAction | string;
  entityType: string;
  entityId?: string | null;
  displayCode?: string | null;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  summary?: string | null;
  reason?: string | null;
}): Promise<void> {
  try {
    const diff = sanitizeAuditDiff(entry.before, entry.after);
    const admin = createAdminSupabaseClient();
    const { error } = await admin.from("audit_logs").insert({
      shop_id: entry.shopId,
      branch_id: entry.branchId ?? null,
      actor_user_id: entry.actorUserId ?? null,
      actor_role: entry.actorRole,
      action: entry.action,
      entity_type: entry.entityType,
      entity_id: entry.entityId ?? null,
      display_code: entry.displayCode ?? null,
      before_json: diff.before,
      after_json: diff.after,
      metadata: {
        before: diff.before,
        after: diff.after,
        changed_fields: diff.changed_fields,
        ...(entry.summary ? { summary: entry.summary } : {}),
      },
      reason: entry.reason ?? entry.summary ?? null,
    });
    if (error) {
      console.warn("[audit] insert error:", error.message);
    }
  } catch (err) {
    console.warn("[audit] write warning:", err instanceof Error ? err.message : err);
  }
}

export async function recordPermissionLog(entry: {
  shopId: string;
  branchId?: string | null;
  targetUserId: string;
  targetStaffCode?: string | null;
  permissionKey: string;
  oldValue?: string | null;
  newValue: string;
  changedBy: string;
  changedByRole: StaffRole;
  note?: string | null;
}): Promise<void> {
  try {
    const admin = createAdminSupabaseClient();
    const { error } = await admin.from("permission_assignment_logs").insert({
      shop_id: entry.shopId,
      target_user_id: entry.targetUserId,
      target_staff_code: entry.targetStaffCode ?? null,
      permission_key: entry.permissionKey,
      old_value: entry.oldValue ?? null,
      new_value: entry.newValue,
      changed_by: entry.changedBy,
      changed_by_role: entry.changedByRole,
      note: entry.note ?? null,
    });
    if (error) {
      console.warn("[perm-log] insert error:", error.message);
    }

    // Mirror summary event into audit_logs so Admin Logs column shows the toggle occurred
    await recordAuditLog({
      shopId: entry.shopId,
      branchId: entry.branchId ?? null,
      actorUserId: entry.changedBy,
      actorRole: entry.changedByRole,
      action: "permission_toggled",
      entityType: "shop_member",
      entityId: entry.targetUserId,
      displayCode: entry.targetStaffCode ?? null,
      before: { [entry.permissionKey]: entry.oldValue ?? null },
      after: { [entry.permissionKey]: entry.newValue },
      summary: entry.note ?? `${entry.permissionKey}: ${entry.oldValue ?? "none"} → ${entry.newValue}`,
    });
  } catch (err) {
    console.warn("[perm-log] write warning:", err instanceof Error ? err.message : err);
  }
}
