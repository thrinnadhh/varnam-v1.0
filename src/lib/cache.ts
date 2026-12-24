import type { CacheInvalidationTarget } from "@/types/database";
import { getRedis, safeDel, safeGetTtl, safeIncrWithTtl } from "@/lib/redis";

const PREFIX = (process.env.REDIS_KEY_PREFIX?.trim() || "btq").replace(/:+$/, "");

export const TTL = {
  QR_TOKEN: 120,          // 2 min (explicitly busted on every mutation)
  VARIANT_PUBLIC: 300,    // 5 min
  GROUP_PUBLIC: 300,      // 5 min
  SHOP_CATALOG: 180,      // 3 min
  SHOP_KPI: 60,           // 1 min
  PIN_LOCKOUT: 900,       // 15 min
  RATE_LIMIT: 60,         // 1 min
  SCAN_COUNTER: 172800,   // 48 h buffer before cron flush
  CART_DRAFT: 1800,       // 30 min
  RBAC_MEMBER: 300,       // 5 min (explicitly evicted on role/branch/active change)
} as const;

export const MAX_PIN_ATTEMPTS = 5;

export function getIstDateString(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export const cacheKeys = {
  qrToken: (shortToken: string) => `${PREFIX}:qr:tok:${shortToken.toUpperCase()}`,
  variantPub: (variantId: string) => `${PREFIX}:var:${variantId}:pub`,
  groupPub: (groupId: string) => `${PREFIX}:grp:${groupId}:pub`,
  shopCat: (shopCode: string) => `${PREFIX}:shop:${shopCode.toUpperCase()}:cat`,
  shopKpi: (shopId: string, dateStr = getIstDateString()) =>
    `${PREFIX}:shop:${shopId}:kpi:${dateStr}`,
  pinFail: (shopId: string, userId: string) => `${PREFIX}:pin:fail:${shopId}:${userId}`,
  rateLimit: (bucket: string, ip: string) => `${PREFIX}:rl:${bucket}:${ip}`,
  scanCount: (shopId: string, variantId: string, dateStr = getIstDateString()) =>
    `${PREFIX}:scans:${shopId}:${variantId}:${dateStr}`,
  scanPattern: () => `${PREFIX}:scans:*:*:*`,
  cartDraft: (shopId: string, deviceId: string) => `${PREFIX}:cart:${shopId}:${deviceId}`,
  rbacMember: (shopId: string, userId: string) => `rbac:member:${shopId}:${userId}`,
  rbacUser: (userId: string) => `rbac:user:${userId}`,
  subShop: (shopId: string) => `sub:shop:${shopId}`,
};

export async function evictSubscriptionCache(shopId: string): Promise<void> {
  await safeDel(cacheKeys.subShop(shopId));
}

export async function evictRbacCache({
  userId,
  shopId,
}: {
  userId: string;
  shopId?: string | null;
}): Promise<void> {
  const keys = [cacheKeys.rbacUser(userId)];
  if (shopId) {
    keys.push(cacheKeys.rbacMember(shopId, userId));
  }
  await safeDel(...keys);
}

/**
 * Call immediately after pair, replace, move, checkout, unclip, return, or settings changes.
 */
export async function invalidateInventoryCache(target: CacheInvalidationTarget): Promise<void> {
  const keys: string[] = [cacheKeys.shopKpi(target.shopId, target.dateStr)];

  if (target.shopCode) {
    keys.push(cacheKeys.shopCat(target.shopCode));
  }
  for (const tok of target.shortTokens ?? []) {
    keys.push(cacheKeys.qrToken(tok));
  }
  for (const varId of target.variantIds ?? []) {
    keys.push(cacheKeys.variantPub(varId));
  }
  for (const grpId of target.groupIds ?? []) {
    keys.push(cacheKeys.groupPub(grpId));
  }

  await safeDel(...keys);
}

const PIN_REDIS_TIMEOUT_MS = 600;

async function pinRedisGetWithTimeout<T>(key: string): Promise<{ ok: true; value: T | null } | { ok: false }> {
  const redis = getRedis();
  if (!redis) return { ok: false };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const value = await Promise.race([
      redis.get<T>(key),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Redis timeout: GET ${key}`)), PIN_REDIS_TIMEOUT_MS);
      }),
    ]);
    return { ok: true, value };
  } catch (err) {
    console.warn(`[redis] fail-closed on PIN lockout GET ${key}:`, err instanceof Error ? err.message : err);
    return { ok: false };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function checkPinLockout(
  shopId: string,
  userId: string
): Promise<{ locked: boolean; retryAfterSec: number; attempts: number }> {
  const key = cacheKeys.pinFail(shopId, userId);
  const res = await pinRedisGetWithTimeout<number>(key);

  if (!res.ok) {
    // Fail closed so 4-digit PINs cannot be brute-forced during Redis outages
    return { locked: true, retryAfterSec: TTL.PIN_LOCKOUT, attempts: MAX_PIN_ATTEMPTS };
  }

  const attempts = res.value ?? 0;

  if (attempts >= MAX_PIN_ATTEMPTS) {
    const ttl = await safeGetTtl(key);
    return { locked: true, retryAfterSec: ttl && ttl > 0 ? ttl : TTL.PIN_LOCKOUT, attempts };
  }
  return { locked: false, retryAfterSec: 0, attempts };
}

export async function recordPinFailure(
  shopId: string,
  userId: string
): Promise<{ attempts: number; locked: boolean }> {
  const count = await safeIncrWithTtl(cacheKeys.pinFail(shopId, userId), TTL.PIN_LOCKOUT);
  if (count === null) {
    // Fail closed when Redis is unavailable or times out
    return { attempts: MAX_PIN_ATTEMPTS, locked: true };
  }
  return { attempts: count, locked: count >= MAX_PIN_ATTEMPTS };
}

export async function clearPinFailures(shopId: string, userId: string): Promise<void> {
  await safeDel(cacheKeys.pinFail(shopId, userId));
}

export async function checkRateLimit(params: {
  bucket: string;
  ip: string;
  limit: number;
  windowSec?: number;
}): Promise<{ allowed: boolean; remaining: number }> {
  const windowSec = params.windowSec ?? TTL.RATE_LIMIT;
  const count = await safeIncrWithTtl(cacheKeys.rateLimit(params.bucket, params.ip), windowSec);

  // Fail-open if Redis is unavailable
  if (count === null) return { allowed: true, remaining: params.limit };

  return {
    allowed: count <= params.limit,
    remaining: Math.max(0, params.limit - count),
  };
}

export async function recordVariantScan(shopId: string, variantId: string): Promise<void> {
  await safeIncrWithTtl(cacheKeys.scanCount(shopId, variantId), TTL.SCAN_COUNTER);
}

export function parseScanKey(key: string): {
  shop_id: string;
  variant_id: string;
  scan_date: string;
} | null {
  const expectedPrefix = `${PREFIX}:scans:`;
  if (!key.startsWith(expectedPrefix)) return null;
  const parts = key.slice(expectedPrefix.length).split(":");
  if (parts.length !== 3) return null;
  return {
    shop_id: parts[0],
    variant_id: parts[1],
    scan_date: parts[2],
  };
}
