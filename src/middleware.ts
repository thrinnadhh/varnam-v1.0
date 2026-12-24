import { NextResponse, type NextRequest } from "next/server";
import { createServerClient, type CookieOptions } from "@supabase/ssr";

const PROTECTED_PREFIXES = [
  "/scan",
  "/intake",
  "/billing",
  "/admin",
  "/sales",
  "/super-admin",
  "/change-password",
];

const PW_ALLOWED_PATHS = new Set([
  "/change-password",
  "/login",
  "/api/auth/me",
  "/api/auth/first-login-password",
  "/api/auth/logout",
]);

const PUBLIC_EXACT_PATHS = new Set([
  "/",
  "/login",
  "/register",
  "/pricing",
  "/contact",
  "/privacy",
  "/terms",
]);

const PUBLIC_PREFIXES = [
  "/api/public",
  "/api/webhooks",
  "/q",
  "/r",
  "/shop",
  "/v",
];

function isPublicRoute(pathname: string): boolean {
  if (PUBLIC_EXACT_PATHS.has(pathname)) return true;
  return PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

function applySecurityHeaders(res: NextResponse, request: NextRequest): NextResponse {
  res.headers.set("X-Frame-Options", "DENY");
  res.headers.set("Content-Security-Policy", "frame-ancestors 'none'");
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  if (process.env.NODE_ENV === "production" || request.nextUrl.protocol === "https:") {
    res.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  return res;
}

function sanitizeAuthCookies(rawCookies: Array<{ name: string; value: string }>) {
  return rawCookies.filter((c) => {
    if (!c.name.startsWith("sb-") || !c.name.includes("-auth-token")) return true;
    if (/\.\d+$/.test(c.name)) return true;
    if (c.value.startsWith("base64-")) {
      try {
        JSON.parse(Buffer.from(c.value.slice(7), "base64url").toString("utf8"));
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

export async function middleware(request: NextRequest) {
  let response = NextResponse.next({ request });

  const pathname = request.nextUrl.pathname;
  const isProtected = PROTECTED_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  const isPublic = isPublicRoute(pathname);

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseAnonKey) {
    if (isProtected) {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("next", pathname);
      return applySecurityHeaders(NextResponse.redirect(loginUrl), request);
    }
    return applySecurityHeaders(response, request);
  }

  let user: { app_metadata?: Record<string, unknown> } | null = null;
  try {
    const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
      cookies: {
        getAll() {
          return sanitizeAuthCookies(request.cookies.getAll());
        },
        setAll(cookiesToSet: Array<{ name: string; value: string; options: CookieOptions }>) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    });

    const { data } = await supabase.auth.getUser();
    user = data.user;
  } catch {
    if (isPublic) {
      return applySecurityHeaders(response, request);
    }
    if (pathname.startsWith("/api/")) {
      return applySecurityHeaders(
        NextResponse.json(
          { error: { code: "UNAUTHORIZED", message: "Invalid or expired session." } },
          { status: 401 }
        ),
        request
      );
    }
    if (isProtected) {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("next", pathname);
      return applySecurityHeaders(NextResponse.redirect(loginUrl), request);
    }
    return applySecurityHeaders(response, request);
  }

  if (isProtected && !user) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("next", pathname);
    return applySecurityHeaders(NextResponse.redirect(loginUrl), request);
  }

  // Hard force first-login password change using server-controlled app_metadata
  if (user && user.app_metadata?.must_change_password === true && !PW_ALLOWED_PATHS.has(pathname)) {
    if (pathname.startsWith("/api/")) {
      return applySecurityHeaders(
        NextResponse.json(
          {
            error: {
              code: "PASSWORD_CHANGE_REQUIRED",
              message: "You must change your temporary password before continuing.",
            },
          },
          { status: 403 }
        ),
        request
      );
    }
    if (isProtected) {
      return applySecurityHeaders(
        NextResponse.redirect(new URL("/change-password", request.url)),
        request
      );
    }
  }

  return applySecurityHeaders(response, request);
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|mock-garments|.*\\.(?:svg|png|jpg|jpeg|webp|ico)$).*)",
  ],
};
