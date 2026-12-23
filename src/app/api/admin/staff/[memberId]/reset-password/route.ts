import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import { evictRbacCache } from "@/lib/cache";
import { recordAuditLog } from "@/lib/audit/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const resetSchema = z.object({
  temp_password: z.string().min(8, "Temporary password must be at least 8 characters").max(72),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ memberId: string }> }
) {
  const guard = await requireStaffAccess(req, ["staff:manage_branch", "staff:manage_admins"]);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const subCheck = await requireActiveSubscription(access.shopId);
  if (!subCheck.ok) return subCheck.response;

  const { memberId } = await context.params;
  const parsed = resetSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid password" },
      { status: 400 }
    );
  }

  const admin = createAdminSupabaseClient();
  const { data: target, error: targetErr } = await admin
    .from("shop_members")
    .select("id, user_id, role, display_name, staff_code, branch_id")
    .eq("id", memberId)
    .eq("shop_id", access.shopId)
    .maybeSingle();

  if (targetErr || !target) {
    return NextResponse.json({ error: "Staff member not found" }, { status: 404 });
  }

  // Strict hierarchy: admin CANNOT reset owner or admin passwords, nor cross-branch staff
  if (
    access.role === "admin" &&
    (target.role === "owner" || target.role === "admin")
  ) {
    return NextResponse.json(
      { error: "Forbidden: Admins cannot reset Owner or Admin passwords." },
      { status: 403 }
    );
  }
  if (
    access.role === "admin" &&
    target.branch_id &&
    target.branch_id !== access.branchId
  ) {
    return NextResponse.json(
      { error: "Forbidden: Admins can only reset passwords for staff in their assigned branch." },
      { status: 403 }
    );
  }

  const { error: authErr } = await admin.auth.admin.updateUserById(
    target.user_id as string,
    {
      password: parsed.data.temp_password,
      user_metadata: { must_change_password: true },
    }
  );
  if (authErr) {
    return NextResponse.json({ error: authErr.message || "Password reset failed" }, { status: 400 });
  }

  const nowIso = new Date().toISOString();
  await admin
    .from("shop_members")
    .update({ must_change_password: true, password_reset_at: nowIso })
    .eq("id", target.id);

  // Immediately revoke existing refresh tokens and sessions in Supabase Auth
  const { error: revokeErr } = await admin.rpc("revoke_user_sessions", {
    p_user_id: target.user_id as string,
  });
  if (revokeErr) {
    console.warn("revoke_user_sessions failed:", revokeErr.message);
  }

  await Promise.all([
    evictRbacCache({ userId: target.user_id as string, shopId: access.shopId }),
    recordAuditLog({
      shopId: access.shopId,
      branchId: (target.branch_id as string | null) ?? access.branchId,
      actorUserId: access.user.id,
      actorRole: access.role,
      action: "password_reset",
      entityType: "shop_member",
      entityId: target.id as string,
      displayCode: (target.staff_code as string | null) ?? null,
      after: { must_change_password: true, target_role: target.role },
      summary: `Reset password for ${target.display_name || target.staff_code || "staff member"} (forced change on next login)`,
    }),
  ]);

  return NextResponse.json({ ok: true, member_id: target.id, must_change_password: true });
}
