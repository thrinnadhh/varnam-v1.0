import { NextResponse } from "next/server";
import { z } from "zod";
import { evictRbacCache, requireStaffAccess } from "@/lib/auth-guard";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import { canManageTargetRole } from "@/lib/rbac/permissions";
import { recordAuditLog, recordPermissionLog } from "@/lib/audit/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const provisionSchema = z.object({
  full_name: z.string().trim().min(2).max(120),
  email: z.string().trim().email(),
  role: z.enum(["admin", "billing_manager", "salesperson"]),
  custom_role_label: z.string().trim().max(60).optional().nullable(),
  branch_id: z.string().uuid().optional().nullable(),
  default_password: z.string().min(8, "Default password must be at least 8 characters").max(128),
  product_table_access: z.enum(["off", "read_only", "read_write"]).default("read_only"),
  date_of_joining: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  phone: z.string().trim().max(24).optional().nullable(),
  departmentId: z.string().uuid().optional().nullable(),
});

function rolePrefix(role: "admin" | "billing_manager" | "salesperson"): string {
  if (role === "billing_manager") return "CM";
  if (role === "admin") return "AD";
  return "SP";
}

export async function POST(req: Request) {
  const guard = await requireStaffAccess(req, ["staff:manage_branch", "staff:manage_admins"]);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const subCheck = await requireActiveSubscription(access.shopId);
  if (!subCheck.ok) return subCheck.response;

  const parsed = provisionSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid provisioning payload" },
      { status: 400 }
    );
  }

  const input = parsed.data;

  // Strict role hierarchy guard
  if (!canManageTargetRole(access.role, input.role)) {
    return NextResponse.json(
      { error: "Forbidden: Only Shop Owner can provision Admin accounts." },
      { status: 403 }
    );
  }

  const admin = createAdminSupabaseClient();

  // Verify optional departmentId belongs to caller's shop
  let verifiedDepartmentId: string | null = null;
  if (input.departmentId) {
    const { data: deptRow } = await admin
      .from("shop_departments")
      .select("id")
      .eq("id", input.departmentId)
      .eq("shop_id", access.shopId)
      .maybeSingle();
    if (!deptRow) {
      return NextResponse.json(
        { error: { code: "INVALID_DEPARTMENT", message: "Selected department does not exist in this shop." } },
        { status: 400 }
      );
    }
    verifiedDepartmentId = deptRow.id as string;
  }

  const email = input.email.toLowerCase();
  const { data: createdAuth, error: authErr } = await admin.auth.admin.createUser({
    email,
    password: input.default_password,
    email_confirm: true,
    user_metadata: {
      full_name: input.full_name,
    },
    app_metadata: {
      must_change_password: true,
    },
  });

  if (authErr || !createdAuth?.user) {
    const isDup = /already|registered|exists/i.test(authErr?.message || "");
    return NextResponse.json(
      { error: authErr?.message || "Failed to create auth account" },
      { status: isDup ? 409 : 400 }
    );
  }

  const targetUserId = createdAuth.user.id;
  const targetBranchId =
    access.role === "owner" ? input.branch_id ?? access.shopId : access.branchId;

  // Generate sequential staff code per shop
  const { count: existingMembers } = await admin
    .from("shop_members")
    .select("id", { count: "exact", head: true })
    .eq("shop_id", access.shopId);

  const staffSeq = (existingMembers ?? 0) + 1;
  const staffCode = `${access.shopCode}-${rolePrefix(input.role)}-${String(staffSeq).padStart(2, "0")}`;

  const isOwner = access.role === "owner";
  const { data: member, error: memErr } = await admin
    .from("shop_members")
    .insert({
      shop_id: access.shopId,
      branch_id: targetBranchId,
      user_id: targetUserId,
      role: input.role,
      custom_role_label: input.custom_role_label?.trim() || null,
      display_name: input.full_name,
      staff_code: staffCode,
      product_table_access: input.product_table_access,
      date_of_joining: input.date_of_joining ?? new Date().toISOString().slice(0, 10),
      phone: input.phone ?? null,
      department_id: verifiedDepartmentId,
      must_change_password: true,
      recruitment_status: isOwner ? "approved" : "pending_owner_approval",
      recruited_by: access.user.id,
      is_active: isOwner,
    })
    .select("id, user_id, role, custom_role_label, staff_code, display_name, product_table_access, must_change_password, recruitment_status, is_active, date_of_joining")
    .single();

  if (memErr || !member) {
    // Roll back orphan auth user on membership failure
    await admin.auth.admin.deleteUser(targetUserId).catch(() => {});
    return NextResponse.json(
      { error: memErr?.message || "Failed to create staff membership" },
      { status: 400 }
    );
  }

  // Write audit & permission logs — NEVER log default_password!
  await Promise.all([
    evictRbacCache({ userId: targetUserId, shopId: access.shopId }),
    recordAuditLog({
      shopId: access.shopId,
      branchId: targetBranchId,
      actorUserId: access.user.id,
      actorRole: access.role,
      action: "member_provisioned",
      entityType: "shop_member",
      entityId: targetUserId,
      displayCode: staffCode,
      after: {
        email,
        display_name: input.full_name,
        role: input.role,
        staff_code: staffCode,
        product_table_access: input.product_table_access,
        must_change_password: true,
      },
      summary: `Provisioned ${input.role.replace("_", " ")} account ${staffCode}`,
    }),
    recordPermissionLog({
      shopId: access.shopId,
      branchId: targetBranchId,
      targetUserId,
      targetStaffCode: staffCode,
      permissionKey: "product_table_access",
      oldValue: null,
      newValue: input.product_table_access,
      changedBy: access.user.id,
      changedByRole: access.role,
      note: "Initial provisioning default",
    }),
  ]);

  return NextResponse.json(
    {
      member: {
        ...member,
        email,
        name: input.full_name,
      },
      pending_owner_approval: !isOwner,
    },
    { status: 201 }
  );
}
