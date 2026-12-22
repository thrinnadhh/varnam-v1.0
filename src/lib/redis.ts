import { Redis } from "@upstash/redis";

const REDIS_TIMEOUT_MS = 600;

let client: Redis | null | undefined;

function readRuntimeEnv(key: string): string | undefined {
  const cfEnv = (globalThis as Record<string, unknown>).__CF_ENV__ as
    | Record<string, unknown>
    | undefined;
  if (cfEnv && typeof cfEnv[key] === "string" && (cfEnv[key] as string).length > 0) {
    return cfEnv[key] as string;
  }
  return typeof process !== "undefined" ? process.env?.[key] : undefined;
}

function normalizeSecret(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let val = raw.trim();
  while (
    val.length >= 2 &&
    ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))
  ) {
    val = val.slice(1, -1).trim();
  }
  return val.length > 0 ? val : undefined;
}

export function getRedis(): Redis | null {
  if (client !== undefined) return client;

  const url = normalizeSecret(readRuntimeEnv("UPSTASH_REDIS_REST_URL"));
  const token = normalizeSecret(readRuntimeEnv("UPSTASH_REDIS_REST_TOKEN"));

  if (!url || !token || !url.startsWith("https://")) {
    client = null;
    return null;
  }

  client = new Redis({ url, token });
  return client;
}

/**
 * Factory for explicit credentials (e.g. Cloudflare Workers `env` binding).
 */
export function createRedisClient(url: string, token: string): Redis {
  return new Redis({
    url,
    token,
    automaticDeserialization: true,
    enableAutoPipelining: true,
  });
}

async function withTimeout<T>(promise: Promise<T>, label: string): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<null>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Redis timeout: ${label}`)), REDIS_TIMEOUT_MS);
      }),
    ]);
  } catch (err) {
    console.warn(`[redis] fail-open on ${label}:`, err instanceof Error ? err.message : err);
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function safeGet<T>(key: string): Promise<T | null> {
  const redis = getRedis();
  if (!redis) return null;
  return withTimeout(redis.get<T>(key), `GET ${key}`);
}

export async function safeSet<T>(key: string, value: T, ttlSec: number): Promise<boolean> {
  const redis = getRedis();
  if (!redis) return false;
  const res = await withTimeout(redis.set(key, value, { ex: ttlSec }), `SET ${key}`);
  return res === "OK";
}

export async function safeDel(...keys: string[]): Promise<void> {
  const redis = getRedis();
  const unique = Array.from(new Set(keys.filter(Boolean)));
  if (!redis || unique.length === 0) return;
  await withTimeout(redis.del(...unique), `DEL (${unique.length} keys)`);
}

export async function safeIncrWithTtl(key: string, ttlSec: number): Promise<number | null> {
  const redis = getRedis();
  if (!redis) return null;

  const res = await withTimeout(
    redis.pipeline().incr(key).expire(key, ttlSec, "NX").exec<[number, number]>(),
    `INCR ${key}`
  );
  return res ? Number(res[0]) : null;
}

export async function safeGetTtl(key: string): Promise<number | null> {
  const redis = getRedis();
  if (!redis) return null;
  return withTimeout(redis.ttl(key), `TTL ${key}`);
}

/**
 * Atomically reads & deletes scan counter keys via pipeline for cron flushing.
 */
export async function scanAndPopByPattern(
  pattern: string,
  batchSize = 200
): Promise<Array<{ key: string; count: number }>> {
  const redis = getRedis();
  if (!redis) return [];

  const keys: string[] = [];
  let cursor: string | number = 0;

  try {
    do {
      const scanRes: [string, string[]] = await redis.scan(cursor, {
        match: pattern,
        count: batchSize,
      });
      cursor = scanRes[0];
      keys.push(...scanRes[1]);
    } while (cursor !== "0" && keys.length < 1000);

    if (keys.length === 0) return [];

    const pipeline = redis.pipeline();
    for (const k of keys) {
      pipeline.getdel(k);
    }
    const vals = await pipeline.exec<Array<number | string | null>>();

    return keys
      .map((key, i) => ({ key, count: Number(vals[i] ?? 0) }))
      .filter((entry) => Number.isFinite(entry.count) && entry.count > 0);
  } catch (err) {
    console.warn("[redis] scanAndPop failed:", err instanceof Error ? err.message : err);
    return [];
  }
}
