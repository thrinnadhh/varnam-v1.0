import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { cookies } from "next/headers";

/**
 * Guards against corrupted/malformed Supabase SSR cookies (e.g. `base64-NOTJSON!!!`)
 * so `@supabase/ssr` never throws an unhandled 500 error during session decoding.
 */
function sanitizeSupabaseCookies(rawCookies: Array<{ name: string; value: string }>) {
  return rawCookies.filter((c) => {
    if (!c.name.startsWith("sb-") || !c.name.includes("-auth-token")) return true;
    // Skip chunked reassembly validation here; single cookie check catches obvious corruption
    if (/\.\d+$/.test(c.name)) return true;
    if (c.value.startsWith("base64-")) {
      try {
        const decoded = Buffer.from(c.value.slice(7), "base64url").toString("utf8");
        JSON.parse(decoded);
        return true;
      } catch {
        return false;
      }
    }
    try {
      JSON.parse(decodeURIComponent(c.value));
      return true;
    } catch {
      return false;
    }
  });
}

export async function createServerSupabaseClient() {
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return sanitizeSupabaseCookies(cookieStore.getAll());
        },
        setAll(cookiesToSet: Array<{ name: string; value: string; options: CookieOptions }>) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // Safe to ignore in Server Components where cookies are read-only
          }
        },
      },
    }
  );
}
