import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@supabase/supabase-js";
import { evictRbacCache, extractSessionIatFromRequest, getAuthenticatedUser } from "@/lib/auth-guard";
import { getDefaultHomeRoute, normalizeStaffRole } from "@/lib/rbac/permissions";
import { recordAuditLog } from "@/lib/audit/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const resetSchema = z
  .object({
    current_password: z.string().min(1, "Current temporary password is required").max(128),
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
      { error: { code: "INVALID_PAYLOAD", message: parsed.error.issues[0]?.message || "Invalid password payload" } },
      { status: 400 }
    );
  }

  const admin = createAdminSupabaseClient();

  // Verify user actually has must_change_password = true and JWT was NOT issued before a reset
  const { data: activeMemberships } = await admin
    .from("shop_members")
    .select("shop_id, must_change_password, password_reset_at")
    .eq("user_id", auth.user.id)
    .eq("is_active", true);

  const iat = extractSessionIatFromRequest(req);
  for (const m of activeMemberships ?? []) {
    const resetAt = (m as { password_reset_at?: string | null }).password_reset_at;
    if (resetAt && iat !== null) {
      const resetEpoch = Math.floor(new Date(resetAt).getTime() / 1000);
      if (iat < resetEpoch) {
        return NextResponse.json(
          { error: { code: "SESSION_REVOKED", message: "Session expired after password reset. Please sign in again." } },
          { status: 401 }
        );
      }
    }
  }

  const requiresChange = (activeMemberships ?? []).some((m) => Boolean(m.must_change_password));
  if (!requiresChange) {
    return NextResponse.json(
      {
        error: {
          code: "PASSWORD_CHANGE_NOT_REQUIRED",
          message: "First-login password change is not required for this account.",
        },
      },
      { status: 403 }
    );
  }

  // Re-verify the temporary password via Supabase Auth before overwriting password
  if (!auth.user.email) {
    return NextResponse.json(
      { error: { code: "UNAUTHORIZED", message: "Account email unavailable." } },
      { status: 401 }
    );
  }
  const verifyClient = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } }
  );
  const { error: signInErr } = await verifyClient.auth.signInWithPassword({
    email: auth.user.email,
    password: parsed.data.current_password,
  });
  if (signInErr) {
    return NextResponse.json(
      { error: { code: "INVALID_CURRENT_PASSWORD", message: "Current temporary password is incorrect." } },
      { status: 401 }
    );
  }

  const existingAppMeta = (auth.user.app_metadata ?? {}) as Record<string, unknown>;

  const { error: updateAuthErr } = await admin.auth.admin.updateUserById(auth.user.id, {
    password: parsed.data.new_password,
    app_metadata: {
      ...existingAppMeta,
      must_change_password: false,
    },
  });

  if (updateAuthErr) {
    return NextResponse.json(
      { error: { code: "UPDATE_FAILED", message: updateAuthErr.message || "Failed to update password" } },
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
