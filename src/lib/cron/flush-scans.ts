import { cacheKeys, parseScanKey, TTL } from "@/lib/cache";
import { getRedis, safeSet, scanAndPopByPattern } from "@/lib/redis";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export interface FlushScansResult {
  ok: boolean;
  flushed: number;
  error?: string;
}

/**
 * Shared service function called by both:
 *  - Cloudflare Worker `scheduled()` hourly cron (`0 * * * *`)
 *  - HTTP endpoint `/api/cron/flush-scans` (CRON_SECRET authenticated)
 */
export async function flushScanCountersToPostgres(): Promise<FlushScansResult> {
  const entries = await scanAndPopByPattern(cacheKeys.scanPattern());
  const rows = entries
    .map((entry) => {
      const parsed = parseScanKey(entry.key);
      if (!parsed) return null;
      return {
        ...parsed,
        scan_count: entry.count,
      };
    })
    .filter((r): r is NonNullable<typeof r> => Boolean(r));

  if (rows.length === 0) {
    await safeSet(
      "cron:last_flush_scans",
      { status: "ok", flushed: 0, ran_at: new Date().toISOString() },
      86400 * 7
    );
    return { ok: true, flushed: 0 };
  }

  try {
    const admin = createAdminSupabaseClient();
    const { data, error } = await admin.rpc("flush_variant_daily_scans", {
      p_rows: rows,
    });

    if (error) {
      throw new Error(error.message);
    }

    const flushed = Number(data ?? rows.length);
    await safeSet(
      "cron:last_flush_scans",
      { status: "ok", flushed, ran_at: new Date().toISOString() },
      86400 * 7
    );
    return { ok: true, flushed };
  } catch (err) {
    // Best-effort restore back to Redis so scan counts aren't silently dropped
    const redis = getRedis();
    if (redis) {
      try {
        const pipe = redis.pipeline();
        for (const entry of entries) {
          pipe.incrby(entry.key, entry.count);
          pipe.expire(entry.key, TTL.SCAN_COUNTER, "NX");
        }
        await pipe.exec();
      } catch (restoreErr) {
        console.warn("[cron/flush-scans] failed to restore counters:", restoreErr);
      }
    }

    const message = err instanceof Error ? err.message : "Scan flush failed";
    console.error("flushScanCountersToPostgres error:", message);
    return { ok: false, flushed: 0, error: message };
  }
}
