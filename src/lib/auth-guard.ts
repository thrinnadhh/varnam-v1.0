import { NextResponse } from "next/server";
import type { User } from "@supabase/supabase-js";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  cacheKeys,
  evictRbacCache,
  TTL,
} from "@/lib/cache";
import { safeGet, safeSet } from "@/lib/redis";
import {
  getDefaultHomeRoute,
  getPermissionsForRole,
  hasAnyPermission,
  hasPermission,
  normalizeStaffRole,
  type Permission,
  type StaffRole,
} from "@/lib/rbac/permissions";
import type { BillingMode } from "@/types/database";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface GuardedShopInfo {
  id: string;
  shop_code: string;
  name: string;
  billing_mode: BillingMode;
  is_tax_inclusive: boolean;
  show_public_prices: boolean;
  max_discount_pct?: number;
}

export interface CachedRbacMember {
  user_id: string;
  shop_id: string;
  branch_id: string;
  role: StaffRole;
  is_active: boolean;
  must_change_password?: boolean;
  can_approve_prices?: boolean;
  password_reset_at?: string | null;
  shop: GuardedShopInfo;
}

export interface StaffAccessContext {
  user: User;
  member: CachedRbacMember;
  role: StaffRole;
  shop: GuardedShopInfo;
  shopId: string;
  shopCode: string;
  branchId: string;
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>;
}

export function getClientIp(req: Request): string {
  const cfIp = req.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;

  if (process.env.NODE_ENV !== "production") {
    const xff = req.headers.get("x-forwarded-for");
    if (xff) return xff.split(",")[0].trim() || "127.0.0.1";
    return "127.0.0.1";
  }

  return "unknown";
}

/**
 * Extracts `iat` (issued-at epoch seconds) from the already-verified Supabase session JWT
 * in the request cookies. Only used to compare against `shop_members.password_reset_at`
 * AFTER `supabase.auth.getUser()` has cryptographically verified the user.
 */
export function extractSessionIatFromRequest(req: Request): number | null {
  try {
    const cookieHeader = req.headers.get("cookie") || "";
    const parts = cookieHeader.split(";").map((p) => p.trim());
    const authPairs: Array<{ name: string; value: string }> = [];
    for (const part of parts) {
      const eq = part.indexOf("=");
      if (eq === -1) continue;
      const name = part.slice(0, eq).trim();
      const value = part.slice(eq + 1).trim();
      if (name.startsWith("sb-") && name.includes("-auth-token")) {
        authPairs.push({ name, value });
      }
    }
    if (authPairs.length === 0) return null;

    const exact = authPairs.find((c) => !/\.\d+$/.test(c.name));
    let raw = exact?.value || "";
    if (!raw) {
      const chunks = authPairs
        .filter((c) => /\.\d+$/.test(c.name))
        .sort((a, b) => Number(a.name.split(".").pop()) - Number(b.name.split(".").pop()));
      raw = chunks.map((c) => c.value).join("");
    }
    if (!raw) return null;

    const sessionJson = raw.startsWith("base64-")
      ? JSON.parse(Buffer.from(raw.slice(7), "base64url").toString("utf8"))
      : JSON.parse(decodeURIComponent(raw));
    const accessToken = sessionJson?.access_token;
    if (typeof accessToken !== "string") return null;
    const jwtParts = accessToken.split(".");
    if (jwtParts.length !== 3) return null;
    const payload = JSON.parse(Buffer.from(jwtParts[1], "base64url").toString("utf8"));
    return typeof payload?.iat === "number" ? payload.iat : null;
  } catch {
    return null;
  }
}

export async function getAuthenticatedUser(): Promise<
  | { ok: true; user: User; supabase: Awaited<ReturnType<typeof createServerSupabaseClient>> }
  | { ok: false; response: NextResponse }
> {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();

    if (error || !user) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: { code: "UNAUTHORIZED", message: "Invalid or expired session." } },
          { status: 401 }
        ),
      };
    }

    return { ok: true, user, supabase };
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { error: { code: "UNAUTHORIZED", message: "Invalid or expired session." } },
        { status: 401 }
      ),
    };
  }
}

async function fetchMembershipFromDb(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  userId: string,
  shopId?: string | null
): Promise<CachedRbacMember | null> {
  let query = supabase
    .from("shop_members")
    .select(
      "user_id, shop_id, branch_id, role, is_active, must_change_password, can_approve_prices, password_reset_at, shops(id, shop_code, name, billing_mode, is_tax_inclusive, show_public_prices, max_discount_pct)"
    )
    .eq("user_id", userId)
    .order("created_at", { ascending: true })
    .limit(1);

  if (shopId && UUID_RE.test(shopId)) {
    query = query.eq("shop_id", shopId);
  }

  const { data: row, error } = await query.maybeSingle();
  if (error || !row) return null;

  const role = normalizeStaffRole(row.role as string);
  if (!role) return null;

  const shopRel = row.shops as GuardedShopInfo | GuardedShopInfo[] | null;
  const shop = Array.isArray(shopRel) ? shopRel[0] : shopRel;
  if (!shop) return null;

  return {
    user_id: row.user_id as string,
    shop_id: row.shop_id as string,
    branch_id: ((row as { branch_id?: string | null }).branch_id ?? row.shop_id) as string,
    role,
    is_active: Boolean(row.is_active),
    must_change_password: Boolean((row as { must_change_password?: boolean }).must_change_password),
    can_approve_prices:
      role === "owner"
        ? true
        : role === "admin"
        ? (row as { can_approve_prices?: boolean | null }).can_approve_prices !== false
        : false,
    password_reset_at: (row as { password_reset_at?: string | null }).password_reset_at ?? null,
    shop,
  };
}

/**
 * Central RBAC middleware for every protected Worker / Route Handler endpoint.
 * - Verifies Supabase JWT (401 if missing/invalid)
 * - Reads active membership from Upstash Redis (`rbac:*`, 300s TTL) with fail-open DB fallback
 * - Rejects inactive or missing memberships (403)
 * - Enforces branch pinning against `x-branch-id` header or explicit `branchId` (403 unless `branch:switch_all`)
 * - Enforces exact Permission or any-of Permissions (403 if denied)
 */
export async function requireStaffAccess(
  req: Request,
  requiredPermission?: Permission | readonly Permission[],
  options?: { shopId?: string | null; branchId?: string | null }
): Promise<{ ok: true; access: StaffAccessContext } | { ok: false; response: NextResponse }> {
  const auth = await getAuthenticatedUser();
  if (!auth.ok) return auth;

  const url = new URL(req.url);
  const requestedShopId = options?.shopId || url.searchParams.get("shop_id") || null;
  const requestedBranchId =
    options?.branchId ||
    req.headers.get("x-branch-id")?.trim() ||
    url.searchParams.get("branch_id") ||
    null;

  const cacheKey = requestedShopId && UUID_RE.test(requestedShopId)
    ? cacheKeys.rbacMember(requestedShopId, auth.user.id)
    : cacheKeys.rbacUser(auth.user.id);

  // Fail-open Redis cache lookup
  let member: CachedRbacMember | null = null;
  const cached = await safeGet<CachedRbacMember>(cacheKey);
  if (cached && cached.user_id === auth.user.id && cached.shop) {
    member = cached;
  } else {
    member = await fetchMembershipFromDb(auth.supabase, auth.user.id, requestedShopId);
    if (member) {
      await safeSet(cacheKey, member, TTL.RBAC_MEMBER);
      if (cacheKey !== cacheKeys.rbacMember(member.shop_id, auth.user.id)) {
        await safeSet(cacheKeys.rbacMember(member.shop_id, auth.user.id), member, TTL.RBAC_MEMBER);
      }
    }
  }

  if (!member || !member.is_active) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Access revoked or no active staff membership found." },
        { status: 403 }
      ),
    };
  }

  // Immediate pre-reset JWT rejection (does not wait for JWT expiry)
  if (member.password_reset_at) {
    const iat = extractSessionIatFromRequest(req);
    const resetEpoch = Math.floor(new Date(member.password_reset_at).getTime() / 1000);
    if (iat !== null && iat < resetEpoch) {
      return {
        ok: false,
        response: NextResponse.json(
          {
            error: {
              code: "SESSION_REVOKED",
              message: "Session expired after password reset. Please sign in again.",
            },
          },
          { status: 401 }
        ),
      };
    }
  }

  // Hard enforcement: block all API access until first-login temporary password is changed
  const allowWhilePwPending =
    url.pathname === "/api/auth/me" ||
    url.pathname === "/api/auth/first-login-password" ||
    url.pathname === "/api/auth/logout";

  if (member.must_change_password && !allowWhilePwPending) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: {
            code: "PASSWORD_CHANGE_REQUIRED",
            message: "You must set a new permanent password before continuing.",
          },
        },
        { status: 403 }
      ),
    };
  }

  // Branch pinning check
  if (
    requestedBranchId &&
    requestedBranchId !== member.branch_id &&
    !hasPermission(member.role, "branch:switch_all")
  ) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Forbidden: You are restricted to your assigned branch." },
        { status: 403 }
      ),
    };
  }

  // Permission check
  if (requiredPermission) {
    const allowed = Array.isArray(requiredPermission)
      ? hasAnyPermission(member.role, requiredPermission)
      : hasPermission(member.role, requiredPermission as Permission);

    if (!allowed) {
      const label = Array.isArray(requiredPermission)
        ? requiredPermission.join(" | ")
        : requiredPermission;
      return {
        ok: false,
        response: NextResponse.json(
          { error: `Forbidden: Missing required permission (${label}).` },
          { status: 403 }
        ),
      };
    }
  }

  return {
    ok: true,
    access: {
      user: auth.user,
      member,
      role: member.role,
      shop: member.shop,
      shopId: member.shop_id,
      shopCode: member.shop.shop_code,
      branchId: member.branch_id,
      supabase: auth.supabase,
    },
  };
}

/**
 * Legacy helper kept for existing routes; delegates to fail-open RBAC logic.
 */
export async function requireShopRole(
  shopId: string,
  allowedRoles: StaffRole[]
): Promise<
  | {
      ok: true;
      user: User;
      role: StaffRole;
      shop: GuardedShopInfo;
      supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>;
    }
  | { ok: false; response: NextResponse }
> {
  if (!UUID_RE.test(shopId)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Invalid shop_id UUID" }, { status: 400 }),
    };
  }

  const fakeReq = new Request(`https://internal.local/?shop_id=${encodeURIComponent(shopId)}`);
  const guard = await requireStaffAccess(fakeReq, undefined, { shopId });
  if (!guard.ok) return guard;

  if (!allowedRoles.includes(guard.access.role)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Insufficient role permissions" }, { status: 403 }),
    };
  }

  return {
    ok: true,
    user: guard.access.user,
    role: guard.access.role,
    shop: guard.access.shop,
    supabase: guard.access.supabase,
  };
}

export function buildAuthMePayload(access: StaffAccessContext) {
  return {
    userId: access.user.id,
    email: access.user.email ?? null,
    name:
      (access.user.user_metadata?.full_name as string | undefined) ||
      (access.user.user_metadata?.name as string | undefined) ||
      access.user.email?.split("@")[0] ||
      "Staff",
    shopId: access.shopId,
    shopCode: access.shopCode,
    shopName: access.shop.name,
    branchId: access.branchId,
    role: access.role,
    isActive: access.member.is_active,
    mustChangePassword: Boolean(access.member.must_change_password),
    canApprovePrices:
      access.role === "owner"
        ? true
        : access.role === "admin"
        ? access.member.can_approve_prices !== false
        : false,
    permissions: getPermissionsForRole(access.role),
    defaultHome: access.member.must_change_password
      ? "/change-password"
      : getDefaultHomeRoute(access.role),
  };
}

export { evictRbacCache };
