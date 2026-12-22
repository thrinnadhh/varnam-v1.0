import { NextResponse } from "next/server";
import { requirePlatformSuperAdmin } from "@/lib/super-admin-guard";
import { getRedis, safeGet } from "@/lib/redis";

export async function GET() {
  const guard = await requirePlatformSuperAdmin();
  if (!guard.ok) return guard.response;

  const redis = getRedis();
  let redisStatus = "disabled";
  let redisLatencyMs: number | null = null;
  if (redis) {
    const start = Date.now();
    try {
      await redis.ping();
      redisStatus = "healthy";
      redisLatencyMs = Date.now() - start;
    } catch {
      redisStatus = "degraded";
    }
  }

  const lastCron = await safeGet<{ status: string; flushed: number; ran_at: string }>(
    "cron:last_flush_scans"
  );

  const { count: totalShops } = await guard.admin
    .from("shops")
    .select("id", { count: "exact", head: true });

  return NextResponse.json({
    redis: {
      status: redisStatus,
      latency_ms: redisLatencyMs,
    },
    cron_flush_scans: lastCron ?? { status: "no_heartbeat_yet", flushed: 0, ran_at: null },
    r2: {
      bucket: process.env.R2_BUCKET_NAME || "varnam-media",
      media_base_url: process.env.NEXT_PUBLIC_MEDIA_BASE_URL || null,
      status: process.env.NEXT_PUBLIC_MEDIA_BASE_URL ? "configured" : "missing",
    },
    tenants_total: totalShops ?? 0,
    checked_at: new Date().toISOString(),
  });
}
