import { NextResponse } from "next/server";
import { requirePlatformSuperAdmin } from "@/lib/super-admin-guard";
import { getRedis, safeGet } from "@/lib/redis";

export async function GET() {
  const guard = await requirePlatformSuperAdmin();
  if (!guard.ok) return guard.response;

  const { admin } = guard;

  // 1. Redis probe
  const redis = getRedis();
  let redisStatus = "disabled";
  let redisLatencyMs: number | null = null;
  if (redis) {
    const start = Date.now();
    try {
      await redis.ping();
      redisStatus = "ok";
      redisLatencyMs = Date.now() - start;
    } catch {
      redisStatus = "degraded";
    }
  }

  // 2. Supabase Postgres probe
  const dbStart = Date.now();
  const { count: totalShops, error: dbErr } = await admin
    .from("shops")
    .select("id", { count: "exact", head: true });
  const dbLatencyMs = Date.now() - dbStart;
  const dbStatus = dbErr ? "down" : dbLatencyMs > 1200 ? "degraded" : "ok";

  // 3. Cron heartbeats
  const [lastFlush, lastReminders, topStorageRes, deploysRes] = await Promise.all([
    safeGet<{ status: string; flushed: number; ran_at: string }>("cron:last_flush_scans"),
    safeGet<{ status: string; created: number; ran_at: string }>("cron:last_subscription_reminders"),
    admin
      .from("shops")
      .select("id, shop_code, name, city, r2_bytes_used, r2_object_count")
      .order("r2_bytes_used", { ascending: false })
      .limit(10),
    admin
      .from("platform_deployment_events")
      .select("id, version_id, environment, status, commit_sha, notes, deployed_at")
      .order("deployed_at", { ascending: false })
      .limit(10),
  ]);

  const storageRows = topStorageRes.data ?? [];
  const totalBytes = storageRows.reduce((acc, r) => acc + Number(r.r2_bytes_used ?? 0), 0);
  const totalObjects = storageRows.reduce((acc, r) => acc + Number(r.r2_object_count ?? 0), 0);
  const freeTierLimitBytes = 10 * 1024 * 1024 * 1024; // 10 GB Cloudflare R2 free tier

  return NextResponse.json({
    supabase: {
      status: dbStatus,
      latency_ms: dbLatencyMs,
    },
    redis: {
      status: redisStatus,
      latency_ms: redisLatencyMs,
    },
    r2: {
      bucket: process.env.R2_BUCKET_NAME || "varnam-media",
      media_base_url: process.env.NEXT_PUBLIC_MEDIA_BASE_URL || null,
      status: process.env.NEXT_PUBLIC_MEDIA_BASE_URL ? "ok" : "degraded",
      total_bytes_used: totalBytes,
      total_object_count: totalObjects,
      quota_bytes: freeTierLimitBytes,
      usage_pct: Number(((totalBytes / freeTierLimitBytes) * 100).toFixed(2)),
      top_boutiques: storageRows,
    },
    cron_flush_scans: lastFlush ?? { status: "no_heartbeat_yet", flushed: 0, ran_at: null },
    cron_subscription_reminders:
      lastReminders ?? { status: "no_heartbeat_yet", created: 0, ran_at: null },
    deployments: deploysRes.data ?? [],
    tenants_total: totalShops ?? 0,
    checked_at: new Date().toISOString(),
  });
}
