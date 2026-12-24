import { NextResponse } from "next/server";
import { z } from "zod";
import { evictRbacCache, requireStaffAccess } from "@/lib/auth-guard";
import { canManageTargetRole, type StaffRole } from "@/lib/rbac/permissions";
import { recordPermissionLog } from "@/lib/audit/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const bodySchema = z.object({
  product_table_access: z.enum(["off", "read_only", "read_write"]),
  note: z.string().trim().max(240).optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ memberId: string }> }
) {
  const guard = await requireStaffAccess(req, ["staff:manage_branch", "staff:manage_admins"]);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const { memberId } = await context.params;
  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid permission payload" }, { status: 400 });
  }

  const admin = createAdminSupabaseClient();
  if (access.role === "admin") {
    const { data: selfMem } = await admin
      .from("shop_members")
      .select("can_update_permissions")
      .eq("shop_id", access.shopId)
      .eq("user_id", access.user.id)
      .maybeSingle();
    if (selfMem && selfMem.can_update_permissions === false) {
      return NextResponse.json(
        { error: "Forbidden: Shop Owner has disabled your permission-editing access." },
        { status: 403 }
      );
    }
  }
  const { data: target } = await admin
    .from("shop_members")
    .select("id, user_id, role, branch_id, staff_code, product_table_access, recruitment_status")
    .eq("id", memberId)
    .eq("shop_id", access.shopId)
    .maybeSingle();

  if (!target) return NextResponse.json({ error: "Member not found" }, { status: 404 });

  const targetBranchId = (target.branch_id as string | null) ?? access.shopId;
  if (access.role === "admin" && targetBranchId !== access.branchId) {
    return NextResponse.json(
      { error: "Forbidden: Admins can only modify permissions for staff in their assigned branch." },
      { status: 403 }
    );
  }

  if (
    access.role !== "owner" &&
    (target.recruitment_status === "pending_owner_approval" ||
      target.recruitment_status === "rejected")
  ) {
    return NextResponse.json(
      { error: "Forbidden: Only Shop Owner can modify pending or rejected staff accounts." },
      { status: 403 }
    );
  }

  if (!canManageTargetRole(access.role, target.role as StaffRole)) {
    return NextResponse.json(
      { error: "Forbidden: Admins cannot modify Owner or Admin permissions." },
      { status: 403 }
    );
  }

  const { data: updated, error } = await admin
    .from("shop_members")
    .update({ product_table_access: parsed.data.product_table_access })
    .eq("id", memberId)
    .eq("shop_id", access.shopId)
    .select("id, user_id, role, product_table_access")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  await Promise.all([
    recordPermissionLog({
      shopId: access.shopId,
      branchId: access.branchId,
      targetUserId: target.user_id as string,
      targetStaffCode: (target.staff_code as string | null) ?? null,
      permissionKey: "product_table_access",
      oldValue: (target.product_table_access as string | null) ?? null,
      newValue: parsed.data.product_table_access,
      changedBy: access.user.id,
      changedByRole: access.role,
      note: parsed.data.note ?? null,
    }),
    evictRbacCache({ userId: target.user_id as string, shopId: access.shopId }),
  ]);

  return NextResponse.json({ member: updated });
}
