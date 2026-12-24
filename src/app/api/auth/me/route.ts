import { NextResponse } from "next/server";
import { buildAuthMePayload, getAuthenticatedUser, requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

/**
 * GET /api/auth/me
 * Returns the authenticated user's authoritative role, branch, permissions,
 * and defaultHome straight from the server.
 * Checks `public.platform_admins` first so Super Admins always land on `/super-admin/tenants`.
 */
export async function GET(req: Request) {
  const auth = await getAuthenticatedUser();
  if (!auth.ok) return auth.response;

  const admin = createAdminSupabaseClient();
  const { data: platformRow } = await admin
    .from("platform_admins")
    .select("user_id")
    .eq("user_id", auth.user.id)
    .maybeSingle();

  const isPlatformAdmin = Boolean(platformRow);

  const guard = await requireStaffAccess(req);
  if (!guard.ok) {
    if (isPlatformAdmin) {
      return NextResponse.json(
        {
          userId: auth.user.id,
          email: auth.user.email ?? null,
          name:
            (auth.user.user_metadata?.full_name as string | undefined) ||
            auth.user.email?.split("@")[0] ||
            "Super Admin",
          isPlatformAdmin: true,
          role: "owner",
          defaultHome: "/super-admin/tenants",
          permissions: [],
        },
        { headers: { "Cache-Control": "private, no-store" } }
      );
    }
    return guard.response;
  }

  const payload = buildAuthMePayload(guard.access);
  return NextResponse.json(
    {
      ...payload,
      isPlatformAdmin,
      defaultHome: isPlatformAdmin ? "/super-admin/tenants" : payload.defaultHome,
    },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}
