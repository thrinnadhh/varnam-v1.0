import { NextResponse } from "next/server";
import { cacheKeys, TTL } from "@/lib/cache";
import { safeGet, safeSet } from "@/lib/redis";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export interface ShopSubscriptionSnapshot {
  found: boolean;
  shop_id: string;
  plan_code: string;
  plan_name: string;
  price_inr_monthly: number;
  stored_status: string;
  status: "trial" | "active" | "grace_period" | "expired" | "locked";
  starts_at: string;
  expires_at: string;
  grace_days: number;
  grace_ends_at: string;
  days_remaining: number;
  is_writable: boolean;
  is_locked: boolean;
  lock_reason: string | null;
  max_active_dresses: number;
  max_photos_per_dress: number;
  max_branches: number;
  max_staff: number;
  active_dresses_count: number;
  branches_count: number;
  active_staff_count: number;
  total_photos_count: number;
  total_storage_bytes?: number;
}

type SubscriptionSnapshotResult =
  | { status: "ok"; snapshot: ShopSubscriptionSnapshot }
  | { status: "not_found" }
  | { status: "error"; message: string };

function applyLiveBoundaries(snap: ShopSubscriptionSnapshot): ShopSubscriptionSnapshot {
  // Real-time boundary check against Date.now()
  const nowMs = Date.now();
  const expiresMs = new Date(snap.expires_at).getTime();
  const graceEndsMs = new Date(snap.grace_ends_at).getTime();

  let effectiveStatus = snap.stored_status as ShopSubscriptionSnapshot["status"];
  let isWritable = true;
  let isLocked = false;

  if (snap.stored_status === "locked") {
    effectiveStatus = "locked";
    isWritable = false;
    isLocked = true;
  } else if (nowMs > graceEndsMs) {
    effectiveStatus = "expired";
    isWritable = false;
  } else if (nowMs > expiresMs) {
    effectiveStatus = "grace_period";
    isWritable = true;
  }

  const daysRemaining = Math.max(0, Math.ceil((expiresMs - nowMs) / 86400000));

  return {
    ...snap,
    status: effectiveStatus,
    days_remaining: daysRemaining,
    is_writable: isWritable,
    is_locked: isLocked,
  };
}

/**
 * Fetches shop subscription snapshot via fail-open Redis cache (`sub:shop:{shopId}`, 300s TTL)
 * falling through to the authoritative Supabase RPC, distinguishing transient DB errors from missing snapshots.
 */
async function fetchShopSubscriptionSnapshot(
  shopId: string,
  options?: { bypassCache?: boolean }
): Promise<SubscriptionSnapshotResult> {
  const key = cacheKeys.subShop(shopId);
  let snap: ShopSubscriptionSnapshot | null = null;

  if (!options?.bypassCache) {
    // Redis cache read remains fail-open: cache failure falls through to Supabase.
    snap = await safeGet<ShopSubscriptionSnapshot>(key);
  }

  if (!snap) {
    try {
      const admin = createAdminSupabaseClient();
      const { data, error } = await admin.rpc("get_shop_subscription_status", {
        p_shop_id: shopId,
      });
      if (error) {
        return { status: "error", message: error.message || "Subscription lookup failed." };
      }
      if (!data || !(data as ShopSubscriptionSnapshot).found) {
        return { status: "not_found" };
      }
      snap = data as ShopSubscriptionSnapshot;
      await safeSet(key, snap, TTL.RBAC_MEMBER);
    } catch (err) {
      return {
        status: "error",
        message: err instanceof Error ? err.message : "Subscription lookup failed.",
      };
    }
  }

  return { status: "ok", snapshot: applyLiveBoundaries(snap) };
}

/**
 * Fetches shop subscription snapshot via fail-open Redis cache (`sub:shop:{shopId}`, 300s TTL)
 * and recomputes expiry/grace boundaries against `Date.now()` even on a cache hit.
 */
export async function getShopSubscriptionSnapshot(
  shopId: string,
  options?: { bypassCache?: boolean }
): Promise<ShopSubscriptionSnapshot | null> {
  const result = await fetchShopSubscriptionSnapshot(shopId, options);
  return result.status === "ok" ? result.snapshot : null;
}

function subscriptionCheckFailedResponse(): NextResponse {
  return NextResponse.json(
    {
      error: {
        code: "SUBSCRIPTION_CHECK_FAILED",
        message: "Unable to verify subscription status right now. Please try again shortly.",
      },
    },
    { status: 503 }
  );
}

function subscriptionNotFoundResponse(): NextResponse {
  return NextResponse.json(
    {
      error: {
        code: "SUBSCRIPTION_NOT_FOUND",
        message: "No active subscription record found for this boutique.",
      },
    },
    { status: 403 }
  );
}

/**
 * Fail-closed guard for write routes (`/api/intake/*`, `/api/media/upload`, `/api/billing/checkout`, `/api/qr/batch`).
 * Rejects `locked` / `expired` shops with HTTP 402, missing snapshots with HTTP 403, and transient DB errors with HTTP 503.
 */
export async function requireActiveSubscription(
  shopId: string
): Promise<
  | { ok: true; subscription: ShopSubscriptionSnapshot; warningHeader?: string }
  | { ok: false; response: NextResponse }
> {
  // Check shop-level lifecycle status (frozen / on_hold / grace_until / plan_expires_at)
  try {
    const admin = createAdminSupabaseClient();
    const { data: shop, error: shopError } = await admin
      .from("shops")
      .select("account_status, grace_until, plan_expires_at, status_reason")
      .eq("id", shopId)
      .maybeSingle();

    if (shopError) {
      return { ok: false, response: subscriptionCheckFailedResponse() };
    }

    if (shop) {
      const nowMs = Date.now();
      const graceMs = shop.grace_until ? new Date(shop.grace_until).getTime() : 0;
      const expMs = shop.plan_expires_at ? new Date(shop.plan_expires_at).getTime() : 0;

      if (shop.account_status === "frozen") {
        return {
          ok: false,
          response: NextResponse.json(
            {
              error: {
                code: "ACCOUNT_FROZEN",
                message: shop.status_reason || "This boutique account has been frozen by platform support.",
              },
            },
            { status: 403 }
          ),
        };
      }

      if (shop.account_status === "on_hold") {
        return {
          ok: false,
          response: NextResponse.json(
            {
              error: {
                code: "ACCOUNT_ON_HOLD",
                message: shop.status_reason || "This boutique account is currently on hold (read-only mode).",
              },
            },
            { status: 403 }
          ),
        };
      }

      if (graceMs > nowMs && (shop.account_status === "grace_period" || (expMs > 0 && nowMs > expMs))) {
        const subResult = await fetchShopSubscriptionSnapshot(shopId);
        if (subResult.status === "error") {
          return { ok: false, response: subscriptionCheckFailedResponse() };
        }
        if (subResult.status === "not_found") {
          return { ok: false, response: subscriptionNotFoundResponse() };
        }
        return { ok: true, subscription: subResult.snapshot, warningHeader: "grace_period" };
      }

      if (expMs > 0 && nowMs > expMs && graceMs <= nowMs && shop.account_status === "expired") {
        return {
          ok: false,
          response: NextResponse.json(
            {
              error: {
                code: "SUBSCRIPTION_EXPIRED",
                message: "Your subscription has expired. Please renew to continue creating bills or adding stock.",
              },
            },
            { status: 402 }
          ),
        };
      }
    }
  } catch {
    return { ok: false, response: subscriptionCheckFailedResponse() };
  }

  const subResult = await fetchShopSubscriptionSnapshot(shopId);
  if (subResult.status === "error") {
    return { ok: false, response: subscriptionCheckFailedResponse() };
  }
  if (subResult.status === "not_found") {
    return { ok: false, response: subscriptionNotFoundResponse() };
  }
  const sub = subResult.snapshot;

  if (sub.status === "locked") {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: {
            code: "SUBSCRIPTION_LOCKED",
            message: sub.lock_reason || "This boutique's subscription is currently locked.",
            planCode: sub.plan_code,
            expiresAt: sub.expires_at,
            lockReason: sub.lock_reason,
          },
        },
        { status: 402 }
      ),
    };
  }

  if (sub.status === "expired") {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: {
            code: "SUBSCRIPTION_EXPIRED",
            message: "Your subscription has expired. Please renew to continue creating bills or adding stock.",
            planCode: sub.plan_code,
            expiresAt: sub.expires_at,
            lockReason: null,
          },
        },
        { status: 402 }
      ),
    };
  }

  return {
    ok: true,
    subscription: sub,
    warningHeader: sub.status === "grace_period" ? "grace_period" : undefined,
  };
}
