import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import { evictRbacCache } from "@/lib/cache";
import { recordAuditLog } from "@/lib/audit/logger";
import { normalizeIndianPhone } from "@/lib/departments/constants";
import { createAdminSupabaseClient, resolveAdminUsersByIds } from "@/lib/supabase/admin";

const addStaffSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("roster"),
    fullName: z.string().trim().min(1, "Full name is required").max(100),
    roleTitle: z.string().trim().min(1, "Role title is required").max(80),
    phone: z.string().trim().max(24).nullable().optional(),
    branchId: z.string().uuid().nullable().optional(),
    shiftNote: z.string().trim().max(120).nullable().optional(),
    compensationNote: z.string().trim().max(160).nullable().optional(),
    joinedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  }),
  z.object({
    mode: z.literal("assign_existing"),
    memberId: z.string().uuid(),
  }),
]);

export async function GET(
  req: Request,
  context: { params: Promise<{ departmentId: string }> }
) {
  const guard = await requireStaffAccess(req, ["staff:manage_branch", "staff:manage_admins"]);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  if (access.role !== "owner" && access.role !== "admin") {
    return NextResponse.json(
      { error: { code: "FORBIDDEN", message: "Forbidden." } },
      { status: 403 }
    );
  }

  const { departmentId } = await context.params;
  const admin = createAdminSupabaseClient();

  const { data: dept } = await admin
    .from("shop_departments")
    .select("id, name, branch_id, color_token, description")
    .eq("id", departmentId)
    .eq("shop_id", access.shopId)
    .maybeSingle();

  if (!dept) {
    return NextResponse.json({ error: { code: "NOT_FOUND", message: "Department not found." } }, { status: 404 });
  }

  if (access.role === "admin" && dept.branch_id && dept.branch_id !== access.branchId) {
    return NextResponse.json(
      { error: { code: "BRANCH_FORBIDDEN", message: "Department belongs to another branch." } },
      { status: 403 }
    );
  }

  let memQuery = admin
    .from("shop_members")
    .select("id, user_id, branch_id, role, staff_code, display_name, phone, is_active, department_id")
    .eq("shop_id", access.shopId)
    .eq("department_id", departmentId)
    .order("created_at", { ascending: true });

  let rosterQuery = admin
    .from("department_staff")
    .select(
      access.role === "owner"
        ? "id, department_id, branch_id, full_name, phone, role_title, shift_note, compensation_note, status, joined_on, created_at"
        : "id, department_id, branch_id, full_name, phone, role_title, shift_note, status, joined_on, created_at"
    )
    .eq("shop_id", access.shopId)
    .eq("department_id", departmentId)
    .order("full_name", { ascending: true });

  if (access.role === "admin") {
    memQuery = memQuery.or(`branch_id.eq.${access.branchId},branch_id.is.null`);
    rosterQuery = rosterQuery.or(`branch_id.eq.${access.branchId},branch_id.is.null`);
  }

  const [{ data: members }, { data: roster }] = await Promise.all([memQuery, rosterQuery]);
  const userMap = await resolveAdminUsersByIds(
    admin,
    (members ?? []).map((m) => m.user_id as string)
  );

  return NextResponse.json({
    department: dept,
    appStaff: (members ?? []).map((m) => {
      const meta = userMap.get(m.user_id as string);
      return {
        ...m,
        email: meta?.email ?? null,
        name: (m.display_name as string | null) || meta?.name || "Staff",
      };
    }),
    rosterStaff: roster ?? [],
  });
}

export async function POST(
  req: Request,
  context: { params: Promise<{ departmentId: string }> }
) {
  const guard = await requireStaffAccess(req, "staff:manage_admins");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  if (access.role !== "owner") {
    return NextResponse.json(
      { error: { code: "OWNER_ONLY_ACTION", message: "Only the Shop Owner can add or assign department staff." } },
      { status: 403 }
    );
  }

  const subCheck = await requireActiveSubscription(access.shopId);
  if (!subCheck.ok) return subCheck.response;

  const { departmentId } = await context.params;
  const parsed = addStaffSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "INVALID_PAYLOAD", message: parsed.error.issues[0]?.message || "Invalid staff payload." } },
      { status: 400 }
    );
  }

  const admin = createAdminSupabaseClient();
  const { data: dept } = await admin
    .from("shop_departments")
    .select("id, name, branch_id")
    .eq("id", departmentId)
    .eq("shop_id", access.shopId)
    .maybeSingle();

  if (!dept) {
    return NextResponse.json({ error: { code: "NOT_FOUND", message: "Department not found." } }, { status: 404 });
  }

  if (parsed.data.mode === "assign_existing") {
    const { data: member } = await admin
      .from("shop_members")
      .select("id, user_id, display_name")
      .eq("id", parsed.data.memberId)
      .eq("shop_id", access.shopId)
      .maybeSingle();

    if (!member) {
      return NextResponse.json({ error: { code: "NOT_FOUND", message: "Staff member not found." } }, { status: 404 });
    }

    const { error: updErr } = await admin
      .from("shop_members")
      .update({ department_id: departmentId })
      .eq("id", member.id)
      .eq("shop_id", access.shopId);

    if (updErr) {
      return NextResponse.json({ error: { code: "UPDATE_FAILED", message: updErr.message } }, { status: 400 });
    }

    await Promise.all([
      evictRbacCache({ userId: member.user_id as string, shopId: access.shopId }),
      recordAuditLog({
        shopId: access.shopId,
        branchId: access.branchId,
        actorUserId: access.user.id,
        actorRole: access.role,
        action: "staff_department_assigned",
        entityType: "shop_member",
        entityId: member.id as string,
        after: { department_id: departmentId, department_name: dept.name },
        summary: `Assigned ${member.display_name || "staff"} to "${dept.name}"`,
      }),
    ]);

    return NextResponse.json({ ok: true, mode: "assign_existing" });
  }

  // mode: "roster" (non-login operational staff — does NOT consume max_staff seat quota)
  let normalizedPhone: string | null = null;
  if (parsed.data.phone && parsed.data.phone.trim()) {
    normalizedPhone = normalizeIndianPhone(parsed.data.phone);
    if (!normalizedPhone) {
      return NextResponse.json(
        { error: { code: "INVALID_PHONE", message: "Enter a valid 10-digit Indian mobile number." } },
        { status: 400 }
      );
    }
  }

  const { data: created, error } = await admin
    .from("department_staff")
    .insert({
      shop_id: access.shopId,
      branch_id: parsed.data.branchId ?? (dept.branch_id as string | null) ?? null,
      department_id: departmentId,
      full_name: parsed.data.fullName,
      role_title: parsed.data.roleTitle,
      phone: normalizedPhone,
      shift_note: parsed.data.shiftNote ?? null,
      compensation_note: parsed.data.compensationNote ?? null,
      joined_on: parsed.data.joinedOn ?? new Date().toISOString().slice(0, 10),
      status: "active",
      created_by: access.user.id,
    })
    .select("id, department_id, branch_id, full_name, phone, role_title, shift_note, compensation_note, status, joined_on, created_at")
    .single();

  if (error) {
    return NextResponse.json({ error: { code: "CREATE_FAILED", message: error.message } }, { status: 400 });
  }

  await recordAuditLog({
    shopId: access.shopId,
    branchId: access.branchId,
    actorUserId: access.user.id,
    actorRole: access.role,
    action: "department_staff_added",
    entityType: "department_staff",
    entityId: created.id as string,
    after: { full_name: created.full_name, role_title: created.role_title, department_name: dept.name },
    summary: `Added roster staff ${created.full_name} (${created.role_title}) to "${dept.name}"`,
  });

  return NextResponse.json({ staff: created }, { status: 201 });
}
