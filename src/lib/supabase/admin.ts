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
