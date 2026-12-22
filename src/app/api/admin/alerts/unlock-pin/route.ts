import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { writeAuditLog } from "@/lib/audit";
import { clearPinFailures } from "@/lib/cache";
import { hasPermission } from "@/lib/rbac/permissions";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const bodySchema = z.object({
  user_id: z.string().uuid(),
  reason: z.string().trim().max(240).optional(),
});

/**
 * POST /api/admin/alerts/unlock-pin
 * Verifies target user is an active member of caller's shop (and branch if branch-locked),
 * clears their Upstash Redis PIN lockout key, and logs `pin.unlock`.
 */
export async function POST(req: Request) {
  const guard = await requireStaffAccess(req, ["staff:manage_branch", "staff:manage_admins"]);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid user_id" }, { status: 400 });
  }

  const admin = createAdminSupabaseClient();
  const { data: targetMember } = await admin
    .from("shop_members")
    .select("user_id, branch_id, is_active")
    .eq("shop_id", access.shopId)
    .eq("user_id", parsed.data.user_id)
    .eq("is_active", true)
    .maybeSingle();

  if (!targetMember) {
    return NextResponse.json(
      { error: "Target user is not an active member of this shop." },
      { status: 404 }
    );
  }

  if (
    !hasPermission(access.role, "branch:switch_all") &&
    targetMember.branch_id &&
    targetMember.branch_id !== access.branchId
  ) {
    return NextResponse.json(
      { error: "Forbidden: Cannot unlock PIN for staff in another branch." },
      { status: 403 }
    );
  }

  await clearPinFailures(access.shopId, parsed.data.user_id);

  await writeAuditLog({
    shopId: access.shopId,
    branchId: access.branchId,
    actorUserId: access.user.id,
    actorRole: access.role,
    action: "pin.unlock",
    entityType: "staff_pin_lock",
    entityId: parsed.data.user_id,
    reason: parsed.data.reason ?? "Unlocked by admin from dashboard",
  });

  return NextResponse.json({ unlocked: true, user_id: parsed.data.user_id });
}
