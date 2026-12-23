import { NextResponse } from "next/server";
import { z } from "zod";
import { evictRbacCache, getAuthenticatedUser } from "@/lib/auth-guard";
import { getDefaultHomeRoute, normalizeStaffRole } from "@/lib/rbac/permissions";
import { recordAuditLog } from "@/lib/audit/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const resetSchema = z
  .object({
    new_password: z.string().min(8, "New password must be at least 8 characters").max(128),
    confirm_password: z.string().min(8).max(128),
  })
  .refine((d) => d.new_password === d.confirm_password, {
    message: "Passwords do not match",
    path: ["confirm_password"],
  });

export async function POST(req: Request) {
  const auth = await getAuthenticatedUser();
  if (!auth.ok) return auth.response;

  const parsed = resetSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid password payload" },
      { status: 400 }
    );
  }

  const admin = createAdminSupabaseClient();
  const existingMeta = (auth.user.user_metadata ?? {}) as Record<string, unknown>;

  const { error: updateAuthErr } = await admin.auth.admin.updateUserById(auth.user.id, {
    password: parsed.data.new_password,
    user_metadata: {
      ...existingMeta,
      must_change_password: false,
    },
  });

  if (updateAuthErr) {
    return NextResponse.json(
      { error: updateAuthErr.message || "Failed to update password" },
      { status: 400 }
    );
  }

  const nowIso = new Date().toISOString();
  const { data: memberships } = await admin
    .from("shop_members")
    .update({
      must_change_password: false,
      password_changed_at: nowIso,
    })
    .eq("user_id", auth.user.id)
    .select("shop_id, branch_id, role, staff_code");

  const primary = memberships?.[0];
  const role = normalizeStaffRole(primary?.role as string | undefined) ?? "salesperson";

  await Promise.all([
    ...(memberships ?? []).map((m) =>
      evictRbacCache({ userId: auth.user.id, shopId: m.shop_id as string })
    ),
    ...(primary
      ? [
          recordAuditLog({
            shopId: primary.shop_id as string,
            branchId: (primary.branch_id as string | null) ?? null,
            actorUserId: auth.user.id,
            actorRole: role,
            action: "password_changed_first_login",
            entityType: "shop_member",
            entityId: auth.user.id,
            displayCode: (primary.staff_code as string | null) ?? null,
            summary: "Completed forced first-login password change",
          }),
        ]
      : []),
  ]);

  return NextResponse.json({
    ok: true,
    defaultHome: getDefaultHomeRoute(role),
  });
}
