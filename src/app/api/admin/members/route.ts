import { NextResponse } from "next/server";
import { z } from "zod";
import { evictRbacCache, requireStaffAccess } from "@/lib/auth-guard";
import { clearPinFailures } from "@/lib/cache";
import { recordAuditLog, recordPermissionLog } from "@/lib/audit/logger";
import { canManageTargetRole } from "@/lib/rbac/permissions";
import { mapRpcErrorToHttpStatus } from "@/lib/qr-tokens";
import { createAdminSupabaseClient, resolveAdminUsersByIds } from "@/lib/supabase/admin";

const roleEnum = z.enum(["owner", "admin", "billing_manager", "salesperson"]);

const addMemberSchema = z.object({
  shop_id: z.string().uuid().optional(),
  user_id: z.string().uuid().optional(),
  email: z.string().email().optional(),
  password: z.string().min(6).max(100).optional(),
  name: z.string().trim().max(120).optional(),
  branch_id: z.string().uuid().optional(),
  role: roleEnum,
});

const patchMemberSchema = z.object({
  shop_id: z.string().uuid().optional(),
  member_id: z.string().uuid(),
  role: roleEnum.optional(),
  custom_role_label: z.string().trim().max(60).optional().nullable(),
  branch_id: z.string().uuid().optional(),
  is_active: z.boolean().optional(),
  action: z.enum(["clear_pin_lock"]).optional(),
});

const deleteMemberSchema = z.object({
  shop_id: z.string().uuid().optional(),
  member_id: z.string().uuid(),
});

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, ["staff:manage_branch", "staff:manage_admins"]);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  let query = access.supabase
    .from("shop_members")
    .select("id, shop_id, branch_id, user_id, role, custom_role_label, staff_code, display_name, product_table_access, recruitment_status, date_of_joining, phone, can_update_bills, can_approve_prices, can_update_permissions, is_active, created_at")
    .eq("shop_id", access.shopId)
    .order("created_at", { ascending: true });

  // Branch-locked Admin sees only their assigned branch
  if (access.role === "admin") {
    query = query.or(`branch_id.eq.${access.branchId},branch_id.is.null`);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  // Enrich with emails/names ONLY for tenant-scoped members (never global listUsers)
  const admin = createAdminSupabaseClient();
  const userMap = await resolveAdminUsersByIds(
    admin,
    (data ?? []).map((m) => m.user_id as string)
  );

  const members = (data ?? []).map((m) => {
    const meta = userMap.get(m.user_id as string);
    return {
      ...m,
      branch_id: m.branch_id ?? m.shop_id,
      email: meta?.email ?? null,
      name: meta?.name ?? "Staff",
    };
  });

  return NextResponse.json({
    members,
    actor_role: access.role,
    actor_branch_id: access.branchId,
  });
}

export async function POST(req: Request) {
  const preGuard = await requireStaffAccess(req, ["staff:manage_branch", "staff:manage_admins"]);
  if (!preGuard.ok) return preGuard.response;

  const body = await req.json().catch(() => ({}));
  const parsed = addMemberSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const guard = await requireStaffAccess(req, ["staff:manage_branch", "staff:manage_admins"], {
    shopId: parsed.data.shop_id,
    branchId: parsed.data.branch_id,
  });
  if (!guard.ok) return guard.response;

  const { access } = guard;
  if (access.role !== "owner") {
    return NextResponse.json(
      {
        error:
          "Forbidden: Admins must use the '+ Add Staff Member' provisioning flow (subject to Owner approval).",
      },
      { status: 403 }
    );
  }
  if (!canManageTargetRole(access.role, parsed.data.role)) {
    return NextResponse.json(
      { error: "Forbidden: Only an Owner can assign Owner or Admin roles." },
      { status: 403 }
    );
  }

  let targetUserId = parsed.data.user_id ?? null;

  // Create auth user when email is supplied (avoid global listUsers enumeration)
  if (!targetUserId && parsed.data.email) {
    const admin = createAdminSupabaseClient();
    const email = parsed.data.email.trim().toLowerCase();
    if (!parsed.data.password) {
      return NextResponse.json(
        { error: "Password (min 6 chars) is required for a new staff account." },
        { status: 400 }
      );
    }
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email,
      password: parsed.data.password,
      email_confirm: true,
      user_metadata: parsed.data.name ? { full_name: parsed.data.name } : undefined,
    });
    if (createErr || !created.user) {
      const isDup = /already|registered|exists/i.test(createErr?.message || "");
      return NextResponse.json(
        {
          error: isDup
            ? "An account with this email already exists. Provide the existing user_id instead."
            : createErr?.message || "Failed to create auth user",
        },
        { status: isDup ? 409 : 400 }
      );
    }
    targetUserId = created.user.id;
  }

  if (!targetUserId) {
    return NextResponse.json(
      { error: "Either user_id or email is required." },
      { status: 400 }
    );
  }

  const targetBranchId =
    access.role === "owner" ? parsed.data.branch_id ?? access.shopId : access.branchId;

  const { data, error } = await access.supabase.rpc("manage_staff_member", {
    p_shop_id: access.shopId,
    p_action: "create",
    p_target_user_id: targetUserId,
    p_role: parsed.data.role,
    p_branch_id: targetBranchId,
    p_is_active: true,
    p_actor_id: access.user.id,
  });

  if (error) {
    const mapped = mapRpcErrorToHttpStatus(error.message);
    return NextResponse.json({ error: mapped.error }, { status: mapped.status });
  }

  await Promise.all([
    evictRbacCache({ userId: targetUserId, shopId: access.shopId }),
    recordAuditLog({
      shopId: access.shopId,
      branchId: targetBranchId,
      actorUserId: access.user.id,
      actorRole: access.role,
      action: "member_updated",
      entityType: "shop_member",
      entityId: targetUserId,
      after: { role: parsed.data.role, is_active: true, event: "created" },
    }),
  ]);
  return NextResponse.json({ member: data }, { status: 201 });
}

export async function PATCH(req: Request) {
  const preGuard = await requireStaffAccess(req, ["staff:manage_branch", "staff:manage_admins"]);
  if (!preGuard.ok) return preGuard.response;

  const body = await req.json().catch(() => ({}));
  const parsed = patchMemberSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const guard = await requireStaffAccess(req, ["staff:manage_branch", "staff:manage_admins"], {
    shopId: parsed.data.shop_id,
    branchId: parsed.data.branch_id,
  });
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const { data: existing } = await access.supabase
    .from("shop_members")
    .select("id, user_id, role, staff_code, branch_id, shop_id, is_active, recruitment_status")
    .eq("id", parsed.data.member_id)
    .eq("shop_id", access.shopId)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: "Member not found" }, { status: 404 });
  }

  const existingBranchId = (existing.branch_id as string | null) ?? access.shopId;
  if (access.role === "admin" && existingBranchId !== access.branchId) {
    return NextResponse.json(
      { error: "Forbidden: Admins can only manage staff in their assigned branch." },
      { status: 403 }
    );
  }

  if (
    access.role !== "owner" &&
    (existing.recruitment_status === "pending_owner_approval" ||
      existing.recruitment_status === "rejected")
  ) {
    return NextResponse.json(
      {
        error:
          "Forbidden: Only Shop Owner can modify or reactivate pending or rejected staff accounts.",
      },
      { status: 403 }
    );
  }

  if (!canManageTargetRole(access.role, existing.role as Parameters<typeof canManageTargetRole>[1])) {
    return NextResponse.json(
      { error: "Forbidden: Admins cannot modify Owner or Admin accounts." },
      { status: 403 }
    );
  }

  if (parsed.data.role && !canManageTargetRole(access.role, parsed.data.role)) {
    return NextResponse.json(
      { error: "Forbidden: Admins cannot promote members to Owner or Admin." },
      { status: 403 }
    );
  }

  if (parsed.data.action === "clear_pin_lock") {
    await Promise.all([
      clearPinFailures(access.shopId, existing.user_id as string),
      evictRbacCache({ userId: existing.user_id as string, shopId: access.shopId }),
      recordAuditLog({
        shopId: access.shopId,
        branchId: access.branchId,
        actorUserId: access.user.id,
        actorRole: access.role,
        action: "pin.unlock",
        entityType: "shop_member",
        entityId: existing.user_id as string,
        displayCode: (existing.staff_code as string | null) ?? null,
        summary: "Cleared PIN lockout",
      }),
    ]);
    return NextResponse.json({ cleared: true });
  }

  const { data, error } = await access.supabase.rpc("manage_staff_member", {
    p_shop_id: access.shopId,
    p_action: "update",
    p_member_id: parsed.data.member_id,
    p_role: parsed.data.role ?? null,
    p_branch_id: access.role === "owner" ? parsed.data.branch_id ?? null : null,
    p_is_active: parsed.data.is_active ?? null,
    p_actor_id: access.user.id,
  });

  if (error) {
    const mapped = mapRpcErrorToHttpStatus(error.message);
    return NextResponse.json({ error: mapped.error }, { status: mapped.status });
  }

  // Persist optional custom_role_label via service_role (shop_members has RLS write lockdown)
  if (parsed.data.custom_role_label !== undefined) {
    const adminClient = createAdminSupabaseClient();
    await adminClient
      .from("shop_members")
      .update({ custom_role_label: parsed.data.custom_role_label?.trim() || null })
      .eq("id", parsed.data.member_id)
      .eq("shop_id", access.shopId);
  }

  // Instant Redis RBAC cache eviction on role/branch/active change + audit logs
  await evictRbacCache({ userId: existing.user_id as string, shopId: access.shopId });
  if (parsed.data.role && parsed.data.role !== existing.role) {
    await recordPermissionLog({
      shopId: access.shopId,
      branchId: access.branchId,
      targetUserId: existing.user_id as string,
      targetStaffCode: (existing.staff_code as string | null) ?? null,
      permissionKey: "staff_role",
      oldValue: existing.role as string,
      newValue: parsed.data.role,
      changedBy: access.user.id,
      changedByRole: access.role,
    });
  } else {
    await recordAuditLog({
      shopId: access.shopId,
      branchId: access.branchId,
      actorUserId: access.user.id,
      actorRole: access.role,
      action: "member_updated",
      entityType: "shop_member",
      entityId: existing.user_id as string,
      displayCode: (existing.staff_code as string | null) ?? null,
      before: { role: existing.role, is_active: existing.is_active },
      after: {
        role: parsed.data.role ?? existing.role,
        is_active: parsed.data.is_active ?? existing.is_active,
      },
    });
  }

  // Instant session revocation when disabled
  if (parsed.data.is_active === false) {
    try {
      const admin = createAdminSupabaseClient();
      await admin.auth.admin.signOut(existing.user_id as string);
    } catch {
      // Non-fatal; Redis eviction + DB check already block next API call with 403
    }
  }

  return NextResponse.json({ member: data });
}

export async function DELETE(req: Request) {
  const preGuard = await requireStaffAccess(req, ["staff:manage_branch", "staff:manage_admins"]);
  if (!preGuard.ok) return preGuard.response;

  const body = await req.json().catch(() => ({}));
  const parsed = deleteMemberSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const guard = await requireStaffAccess(req, ["staff:manage_branch", "staff:manage_admins"], {
    shopId: parsed.data.shop_id,
  });
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const { data: existing } = await access.supabase
    .from("shop_members")
    .select("id, user_id, role, branch_id, recruitment_status")
    .eq("id", parsed.data.member_id)
    .eq("shop_id", access.shopId)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: "Member not found" }, { status: 404 });
  }

  const existingBranchId = (existing.branch_id as string | null) ?? access.shopId;
  if (access.role === "admin" && existingBranchId !== access.branchId) {
    return NextResponse.json(
      { error: "Forbidden: Admins can only remove staff in their assigned branch." },
      { status: 403 }
    );
  }

  if (
    access.role !== "owner" &&
    (existing.recruitment_status === "pending_owner_approval" ||
      existing.recruitment_status === "rejected")
  ) {
    return NextResponse.json(
      { error: "Forbidden: Only Shop Owner can manage pending or rejected staff accounts." },
      { status: 403 }
    );
  }

  if (!canManageTargetRole(access.role, existing.role as Parameters<typeof canManageTargetRole>[1])) {
    return NextResponse.json(
      { error: "Forbidden: Admins cannot remove Owner or Admin accounts." },
      { status: 403 }
    );
  }

  const { error } = await access.supabase.rpc("manage_staff_member", {
    p_shop_id: access.shopId,
    p_action: "delete",
    p_member_id: parsed.data.member_id,
    p_actor_id: access.user.id,
  });

  if (error) {
    const mapped = mapRpcErrorToHttpStatus(error.message);
    return NextResponse.json({ error: mapped.error }, { status: mapped.status });
  }

  await evictRbacCache({ userId: existing.user_id as string, shopId: access.shopId });
  try {
    const admin = createAdminSupabaseClient();
    await admin.auth.admin.signOut(existing.user_id as string);
  } catch {
    // non-fatal
  }

  return NextResponse.json({ deleted: true });
}
