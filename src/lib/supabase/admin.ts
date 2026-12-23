import { createClient } from "@supabase/supabase-js";

function readRuntimeEnv(key: string): string | undefined {
  const cfEnv = (globalThis as Record<string, unknown>).__CF_ENV__ as
    | Record<string, unknown>
    | undefined;
  if (cfEnv && typeof cfEnv[key] === "string" && (cfEnv[key] as string).length > 0) {
    return cfEnv[key] as string;
  }
  return typeof process !== "undefined" ? process.env?.[key] : undefined;
}

/**
 * Strictly server-only Supabase service-role client.
 * Used for sanitized public API endpoints (/api/public/*) so we never grant anon SELECT
 * on tables containing staff-only fields (cost_price, shelf_note).
 */
export function createAdminSupabaseClient() {
  const url = readRuntimeEnv("NEXT_PUBLIC_SUPABASE_URL");
  const serviceKey = readRuntimeEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) {
    throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  }

  return createClient(url, serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

export interface ResolvedAdminUser {
  id: string;
  email: string | null;
  name: string;
}

/**
 * Resolves auth user metadata ONLY for an explicit list of tenant-scoped user IDs.
 * Replaces global `admin.auth.admin.listUsers()` calls (CWE-200).
 */
export async function resolveAdminUsersByIds(
  admin: ReturnType<typeof createAdminSupabaseClient>,
  userIds: Array<string | null | undefined>
): Promise<Map<string, ResolvedAdminUser>> {
  const uniqueIds = Array.from(
    new Set(userIds.filter((id): id is string => typeof id === "string" && id.length > 0))
  );
  const map = new Map<string, ResolvedAdminUser>();
  if (uniqueIds.length === 0) return map;

  const results = await Promise.allSettled(
    uniqueIds.map((uid) => admin.auth.admin.getUserById(uid))
  );

  for (const res of results) {
    if (res.status !== "fulfilled") continue;
    const u = res.value.data?.user;
    if (!u) continue;
    map.set(u.id, {
      id: u.id,
      email: u.email ?? null,
      name:
        (u.user_metadata?.full_name as string | undefined) ||
        (u.user_metadata?.name as string | undefined) ||
        u.email?.split("@")[0] ||
        "Staff",
    });
  }

  return map;
}
