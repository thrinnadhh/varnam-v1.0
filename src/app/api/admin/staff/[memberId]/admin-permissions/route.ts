import { NextResponse } from "next/server";
import { z } from "zod";
import { evictRbacCache, requireStaffAccess } from "@/lib/auth-guard";
import { recordPermissionLog } from "@/lib/audit/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const toggleSchema = z.object({
  can_update_bills: z.boolean().optional(),
  can_approve_prices: z.boolean().optional(),
  can_update_permissions: z.boolean().optional(),
  note: z.string().trim().max(240).optional(),
});

/**
 * PATCH /api/admin/staff/:memberId/admin-permissions
 * Owner-ONLY granular permission toggles for EACH individual Admin account.
 */
export async function PATCH(
  req: Request,
  context: { params: Promise<{ memberId: string }> }
) {
  const guard = await requireStaffAccess(req, "staff:manage_admins");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  if (access.role !== "owner") {
    return NextResponse.json(
      { error: "Forbidden: Only Shop Owner can toggle individual Admin permissions." },
      { status: 403 }
    );
  }

  const { memberId } = await context.params;
  const parsed = toggleSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid toggle payload" }, { status: 400 });
  }

  const admin = createAdminSupabaseClient();
  const { data: target } = await admin
    .from("shop_members")
    .select("id, user_id, role, staff_code, can_update_bills, can_approve_prices, can_update_permissions")
    .eq("id", memberId)
    .eq("shop_id", access.shopId)
    .maybeSingle();

  if (!target) return NextResponse.json({ error: "Admin member not found" }, { status: 404 });
  if (target.role !== "admin") {
    return NextResponse.json({ error: "Per-admin toggles apply only to Admin role accounts." }, { status: 400 });
  }

  const patch: Record<string, boolean> = {};
  if (parsed.data.can_update_bills !== undefined) patch.can_update_bills = parsed.data.can_update_bills;
  if (parsed.data.can_approve_prices !== undefined) patch.can_approve_prices = parsed.data.can_approve_prices;
  if (parsed.data.can_update_permissions !== undefined) patch.can_update_permissions = parsed.data.can_update_permissions;

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: "No toggle fields provided" }, { status: 400 });
  }

  const { data: updated, error } = await admin
    .from("shop_members")
    .update(patch)
    .eq("id", memberId)
    .eq("shop_id", access.shopId)
    .select("id, user_id, role, staff_code, can_update_bills, can_approve_prices, can_update_permissions")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  await Promise.all([
    evictRbacCache({ userId: target.user_id as string, shopId: access.shopId }),
    ...Object.entries(patch).map(([key, nextVal]) =>
      recordPermissionLog({
        shopId: access.shopId,
        branchId: access.branchId,
        targetUserId: target.user_id as string,
        targetStaffCode: (target.staff_code as string | null) ?? null,
        permissionKey: key,
        oldValue: String(target[key as keyof typeof target] ?? true),
        newValue: String(nextVal),
        changedBy: access.user.id,
        changedByRole: access.role,
        note: parsed.data.note ?? "Owner per-admin toggle",
      })
    ),
  ]);

  return NextResponse.json({ member: updated });
}
