import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import { recordAuditLog } from "@/lib/audit/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const patchSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(240).nullable().optional(),
  branchId: z.string().uuid().nullable().optional(),
  colorToken: z.enum(["indigo", "gold", "emerald", "coral", "sand"]).optional(),
  isActive: z.boolean().optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ departmentId: string }> }
) {
  const guard = await requireStaffAccess(req, "staff:manage_admins");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  if (access.role !== "owner") {
    return NextResponse.json(
      { error: { code: "OWNER_ONLY_ACTION", message: "Only the Shop Owner can update departments." } },
      { status: 403 }
    );
  }

  const subCheck = await requireActiveSubscription(access.shopId);
  if (!subCheck.ok) return subCheck.response;

  const { departmentId } = await context.params;
  const parsed = patchSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "INVALID_PAYLOAD", message: parsed.error.issues[0]?.message || "Invalid update." } },
      { status: 400 }
    );
  }

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (parsed.data.name !== undefined) patch.name = parsed.data.name;
  if (parsed.data.description !== undefined) patch.description = parsed.data.description;
  if (parsed.data.branchId !== undefined) patch.branch_id = parsed.data.branchId;
  if (parsed.data.colorToken !== undefined) patch.color_token = parsed.data.colorToken;
  if (parsed.data.isActive !== undefined) patch.is_active = parsed.data.isActive;

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin
    .from("shop_departments")
    .update(patch)
    .eq("id", departmentId)
    .eq("shop_id", access.shopId)
    .select("id, shop_id, branch_id, name, description, color_token, is_active, created_at, updated_at")
    .single();

  if (error) {
    const isDup = error.code === "23505";
    return NextResponse.json(
      {
        error: {
          code: isDup ? "DUPLICATE_DEPARTMENT" : "UPDATE_FAILED",
          message: isDup ? "A department with this name already exists." : error.message,
        },
      },
      { status: isDup ? 409 : 400 }
    );
  }

  await recordAuditLog({
    shopId: access.shopId,
    branchId: access.branchId,
    actorUserId: access.user.id,
    actorRole: access.role,
    action: "department_updated",
    entityType: "shop_department",
    entityId: departmentId,
    after: patch,
    summary: `Updated department "${data.name}"`,
  });

  return NextResponse.json({ department: data });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ departmentId: string }> }
) {
  const guard = await requireStaffAccess(req, "staff:manage_admins");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  if (access.role !== "owner") {
    return NextResponse.json(
      { error: { code: "OWNER_ONLY_ACTION", message: "Only the Shop Owner can delete departments." } },
      { status: 403 }
    );
  }

  const subCheck = await requireActiveSubscription(access.shopId);
  if (!subCheck.ok) return subCheck.response;

  const { departmentId } = await context.params;
  const force = new URL(req.url).searchParams.get("force") === "true";

  const admin = createAdminSupabaseClient();
  const { data: dept } = await admin
    .from("shop_departments")
    .select("id, name")
    .eq("id", departmentId)
    .eq("shop_id", access.shopId)
    .maybeSingle();

  if (!dept) {
    return NextResponse.json(
      { error: { code: "NOT_FOUND", message: "Department not found." } },
      { status: 404 }
    );
  }

  if (!force) {
    const { count } = await admin
      .from("department_staff")
      .select("id", { count: "exact", head: true })
      .eq("shop_id", access.shopId)
      .eq("department_id", departmentId)
      .eq("status", "active");

    if ((count ?? 0) > 0) {
      return NextResponse.json(
        {
          error: {
            code: "DEPARTMENT_HAS_STAFF",
            message: `This department has ${count} active operational staff member(s). Reassign them or confirm forced deletion.`,
          },
          active_staff_count: count,
        },
        { status: 409 }
      );
    }
  }

  const { error: delErr } = await admin
    .from("shop_departments")
    .delete()
    .eq("id", departmentId)
    .eq("shop_id", access.shopId);

  if (delErr) {
    return NextResponse.json({ error: { code: "DELETE_FAILED", message: delErr.message } }, { status: 400 });
  }

  await recordAuditLog({
    shopId: access.shopId,
    branchId: access.branchId,
    actorUserId: access.user.id,
    actorRole: access.role,
    action: "department_deleted",
    entityType: "shop_department",
    entityId: departmentId,
    after: { name: dept.name, forced: force },
    summary: `Deleted department "${dept.name}"`,
  });

  return NextResponse.json({ ok: true });
}
