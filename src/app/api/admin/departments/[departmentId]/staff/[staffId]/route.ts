import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import { evictRbacCache } from "@/lib/cache";
import { recordAuditLog } from "@/lib/audit/logger";
import { normalizeIndianPhone } from "@/lib/departments/constants";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const patchSchema = z.object({
  kind: z.enum(["roster", "app"]).optional().default("roster"),
  fullName: z.string().trim().min(1).max(100).optional(),
  roleTitle: z.string().trim().min(1).max(80).optional(),
  phone: z.string().trim().max(24).nullable().optional(),
  shiftNote: z.string().trim().max(120).nullable().optional(),
  compensationNote: z.string().trim().max(160).nullable().optional(),
  status: z.enum(["active", "inactive"]).optional(),
  departmentId: z.string().uuid().nullable().optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ departmentId: string; staffId: string }> }
) {
  const guard = await requireStaffAccess(req, "staff:manage_admins");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  if (access.role !== "owner") {
    return NextResponse.json(
      { error: { code: "OWNER_ONLY_ACTION", message: "Only the Shop Owner can edit department staff." } },
      { status: 403 }
    );
  }

  const subCheck = await requireActiveSubscription(access.shopId);
  if (!subCheck.ok) return subCheck.response;

  const { staffId } = await context.params;
  const parsed = patchSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "INVALID_PAYLOAD", message: parsed.error.issues[0]?.message || "Invalid update." } },
      { status: 400 }
    );
  }

  const admin = createAdminSupabaseClient();

  if (parsed.data.departmentId) {
    const { data: destDept } = await admin
      .from("shop_departments")
      .select("id")
      .eq("id", parsed.data.departmentId)
      .eq("shop_id", access.shopId)
      .maybeSingle();
    if (!destDept) {
      return NextResponse.json({ error: { code: "NOT_FOUND", message: "Target department not found." } }, { status: 404 });
    }
  }

  if (parsed.data.kind === "app") {
    const { data: mem } = await admin
      .from("shop_members")
      .select("id, user_id")
      .eq("id", staffId)
      .eq("shop_id", access.shopId)
      .maybeSingle();

    if (!mem) {
      return NextResponse.json({ error: { code: "NOT_FOUND", message: "Staff member not found." } }, { status: 404 });
    }

    const { error } = await admin
      .from("shop_members")
      .update({ department_id: parsed.data.departmentId ?? null })
      .eq("id", staffId)
      .eq("shop_id", access.shopId);

    if (error) {
      return NextResponse.json({ error: { code: "UPDATE_FAILED", message: error.message } }, { status: 400 });
    }

    await evictRbacCache({ userId: mem.user_id as string, shopId: access.shopId });
    return NextResponse.json({ ok: true });
  }

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (parsed.data.fullName !== undefined) patch.full_name = parsed.data.fullName;
  if (parsed.data.roleTitle !== undefined) patch.role_title = parsed.data.roleTitle;
  if (parsed.data.shiftNote !== undefined) patch.shift_note = parsed.data.shiftNote;
  if (parsed.data.compensationNote !== undefined) patch.compensation_note = parsed.data.compensationNote;
  if (parsed.data.status !== undefined) patch.status = parsed.data.status;
  if (parsed.data.departmentId !== undefined && parsed.data.departmentId !== null) {
    patch.department_id = parsed.data.departmentId;
  }
  if (parsed.data.phone !== undefined) {
    if (!parsed.data.phone) patch.phone = null;
    else {
      const normalized = normalizeIndianPhone(parsed.data.phone);
      if (!normalized) {
        return NextResponse.json(
          { error: { code: "INVALID_PHONE", message: "Enter a valid 10-digit Indian mobile number." } },
          { status: 400 }
        );
      }
      patch.phone = normalized;
    }
  }

  const { data, error } = await admin
    .from("department_staff")
    .update(patch)
    .eq("id", staffId)
    .eq("shop_id", access.shopId)
    .select("id, department_id, branch_id, full_name, phone, role_title, shift_note, compensation_note, status, joined_on")
    .single();

  if (error) {
    return NextResponse.json({ error: { code: "UPDATE_FAILED", message: error.message } }, { status: 400 });
  }

  return NextResponse.json({ staff: data });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ departmentId: string; staffId: string }> }
) {
  const guard = await requireStaffAccess(req, "staff:manage_admins");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  if (access.role !== "owner") {
    return NextResponse.json(
      { error: { code: "OWNER_ONLY_ACTION", message: "Only the Shop Owner can remove department staff." } },
      { status: 403 }
    );
  }

  const subCheck = await requireActiveSubscription(access.shopId);
  if (!subCheck.ok) return subCheck.response;

  const { staffId } = await context.params;
  const kind = new URL(req.url).searchParams.get("kind") || "roster";
  const admin = createAdminSupabaseClient();

  if (kind === "app") {
    const { data: mem } = await admin
      .from("shop_members")
      .select("id, user_id")
      .eq("id", staffId)
      .eq("shop_id", access.shopId)
      .maybeSingle();

    if (!mem) {
      return NextResponse.json({ error: { code: "NOT_FOUND", message: "Member not found." } }, { status: 404 });
    }

    await admin
      .from("shop_members")
      .update({ department_id: null })
      .eq("id", staffId)
      .eq("shop_id", access.shopId);

    await evictRbacCache({ userId: mem.user_id as string, shopId: access.shopId });
    return NextResponse.json({ ok: true });
  }

  const { error } = await admin
    .from("department_staff")
    .delete()
    .eq("id", staffId)
    .eq("shop_id", access.shopId);

  if (error) {
    return NextResponse.json({ error: { code: "DELETE_FAILED", message: error.message } }, { status: 400 });
  }

  await recordAuditLog({
    shopId: access.shopId,
    branchId: access.branchId,
    actorUserId: access.user.id,
    actorRole: access.role,
    action: "department_staff_deleted",
    entityType: "department_staff",
    entityId: staffId,
  });

  return NextResponse.json({ ok: true });
}
