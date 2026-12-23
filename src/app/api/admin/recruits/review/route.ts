import { NextResponse } from "next/server";
import { z } from "zod";
import { evictRbacCache, requireStaffAccess } from "@/lib/auth-guard";
import { recordAuditLog, recordPermissionLog } from "@/lib/audit/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const reviewSchema = z.object({
  member_id: z.string().uuid(),
  decision: z.enum(["approved", "rejected"]),
  note: z.string().trim().max(240).optional(),
});

/**
 * POST /api/admin/recruits/review
 * Owner-ONLY approval or rejection of Admin-recruited Salesperson / Cash Manager.
 */
export async function POST(req: Request) {
  const guard = await requireStaffAccess(req, "staff:manage_admins");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  if (access.role !== "owner") {
    return NextResponse.json(
      { error: "Forbidden: Only Shop Owner can approve or reject staff recruits." },
      { status: 403 }
    );
  }

  const parsed = reviewSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid review payload" }, { status: 400 });
  }

  const admin = createAdminSupabaseClient();
  const { data: recruit } = await admin
    .from("shop_members")
    .select("id, user_id, role, staff_code, display_name, recruitment_status")
    .eq("id", parsed.data.member_id)
    .eq("shop_id", access.shopId)
    .maybeSingle();

  if (!recruit) {
    return NextResponse.json({ error: "Recruit record not found" }, { status: 404 });
  }

  const approved = parsed.data.decision === "approved";
  const nowIso = new Date().toISOString();

  const { data: updated, error } = await admin
    .from("shop_members")
    .update({
      recruitment_status: parsed.data.decision,
      is_active: approved,
      recruitment_reviewed_by: access.user.id,
      recruitment_reviewed_at: nowIso,
      recruitment_note: parsed.data.note ?? null,
    })
    .eq("id", recruit.id as string)
    .eq("shop_id", access.shopId)
    .select("id, user_id, role, staff_code, display_name, recruitment_status, is_active")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  await Promise.all([
    evictRbacCache({ userId: recruit.user_id as string, shopId: access.shopId }),
    recordPermissionLog({
      shopId: access.shopId,
      branchId: access.branchId,
      targetUserId: recruit.user_id as string,
      targetStaffCode: (recruit.staff_code as string | null) ?? null,
      permissionKey: "recruitment_approval",
      oldValue: recruit.recruitment_status as string,
      newValue: parsed.data.decision,
      changedBy: access.user.id,
      changedByRole: access.role,
      note: parsed.data.note ?? null,
    }),
    recordAuditLog({
      shopId: access.shopId,
      branchId: access.branchId,
      actorUserId: access.user.id,
      actorRole: access.role,
      action: approved ? "recruit_approved" : "recruit_rejected",
      entityType: "shop_member",
      entityId: recruit.user_id as string,
      displayCode: (recruit.staff_code as string | null) ?? null,
      after: {
        recruitment_status: parsed.data.decision,
        is_active: approved,
        note: parsed.data.note ?? null,
      },
      summary: `${approved ? "Approved" : "Rejected"} recruit ${recruit.display_name || recruit.staff_code || ""}`,
    }),
  ]);

  return NextResponse.json({ ok: true, member: updated });
}
