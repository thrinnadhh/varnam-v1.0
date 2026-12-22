import { NextResponse } from "next/server";
import type { User } from "@supabase/supabase-js";
import { getAuthenticatedUser } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

/**
 * Isolated Platform Super Admin Guard.
 * Verifies Supabase JWT AND checks `public.platform_admins` directly.
 * Boutique Owners (`shop_members.role = 'owner'`) ALWAYS receive 403 unless listed here.
 */
export async function requirePlatformSuperAdmin(): Promise<
  | {
      ok: true;
      user: User;
      admin: ReturnType<typeof createAdminSupabaseClient>;
    }
  | { ok: false; response: NextResponse }
> {
  const auth = await getAuthenticatedUser();
  if (!auth.ok) return auth;

  const admin = createAdminSupabaseClient();
  const { data: row, error } = await admin
    .from("platform_admins")
    .select("user_id, email")
    .eq("user_id", auth.user.id)
    .maybeSingle();

  if (error || !row) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Forbidden: Platform Super Admin access required." },
        { status: 403 }
      ),
    };
  }

  return { ok: true, user: auth.user, admin };
}
