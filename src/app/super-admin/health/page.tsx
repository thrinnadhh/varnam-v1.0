"use client";

import { useEffect, useState } from "react";
import { Activity, Database, HardDrive, Loader2, Server, Zap } from "lucide-react";

interface HealthData {
  supabase: { status: string; latency_ms: number };
  redis: { status: string; latency_ms: number | null };
  r2: {
    bucket: string;
    status: string;
    total_bytes_used: number;
    total_object_count: number;
    quota_bytes: number;
    usage_pct: number;
    top_boutiques: Array<{
      id: string;
      shop_code: string;
      name: string;
      city: string | null;
      r2_bytes_used: number;
      r2_object_count: number;
    }>;
  };
  cron_flush_scans: { status: string; flushed: number; ran_at: string | null };
  cron_subscription_reminders: { status: string; created: number; ran_at: string | null };
  deployments: Array<{
    id: string;
    version_id: string;
    environment: string;
    status: string;
    commit_sha: string | null;
    deployed_at: string;
  }>;
  checked_at: string;
}

function fmtBytes(b: number) {
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(2)} MB`;
  return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export default function SuperAdminHealthPage() {
  const [data, setData] = useState<HealthData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/super-admin/health", { cache: "no-store" })
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error((j as { error?: string }).error || "Health check failed");
        setData(j as HealthData);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Failed"));
  }, []);

  if (error) {
    return <div className="rounded-2xl border border-[#C2410C]/30 bg-white p-6 text-sm text-[#C2410C]">{error}</div>;
  }

  if (!data) {
    return (
      <div className="flex items-center justify-center gap-2 py-20 text-xs text-[#78716C]">
        <Loader2 className="h-4 w-4 animate-spin" /> Running infrastructure probes...
      </div>
    );
  }

  const probes = [
    { label: "Supabase Postgres", status: data.supabase.status, detail: `${data.supabase.latency_ms} ms`, icon: Database },
    { label: "Upstash Redis", status: data.redis.status, detail: data.redis.latency_ms != null ? `${data.redis.latency_ms} ms` : "n/a", icon: Zap },
    { label: "Cloudflare R2", status: data.r2.status, detail: data.r2.bucket, icon: HardDrive },
    { label: "Cron: flush-scans", status: data.cron_flush_scans.status, detail: data.cron_flush_scans.ran_at?.slice(0, 16) || "awaiting run", icon: Server },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="font-serif text-3xl font-semibold text-[#0B1B3D]">
            Cloudflare R2 &amp; Node Health
          </h1>
          <p className="text-xs text-[#78716C]">
            Checked at <span className="font-mono">{data.checked_at.slice(0, 19)}Z</span>
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700 border border-emerald-200">
          <Activity className="h-3.5 w-3.5" /> Live Probes
        </span>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {probes.map((p) => (
          <div key={p.label} className="rounded-2xl border border-[#E6DDD0] bg-white p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#78716C]">{p.label}</span>
              <p.icon className="h-4 w-4 text-[#D97706]" />
            </div>
            <p className={`mt-2 text-lg font-bold uppercase ${p.status === "ok" || p.status === "healthy" ? "text-emerald-700" : "text-[#D97706]"}`}>
              {p.status}
            </p>
            <p className="font-mono text-[11px] text-[#78716C]">{p.detail}</p>
          </div>
        ))}
      </div>

      {/* R2 Storage Breakdown */}
      <div className="rounded-2xl border border-[#E6DDD0] bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-serif text-xl font-semibold">Cloudflare R2 Storage Usage</h2>
            <p className="text-xs text-[#78716C]">
              {fmtBytes(data.r2.total_bytes_used)} of {fmtBytes(data.r2.quota_bytes)} ({data.r2.usage_pct}%) · {data.r2.total_object_count} objects
            </p>
          </div>
        </div>
        <div className="h-3 rounded-full bg-[#FAF8F5] border border-[#E6DDD0] overflow-hidden">
          <div
            className={`h-full rounded-full ${data.r2.usage_pct > 80 ? "bg-[#C2410C]" : "bg-[#D97706]"}`}
            style={{ width: `${Math.min(100, Math.max(2, data.r2.usage_pct))}%` }}
          />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E6DDD0] text-[10px] uppercase tracking-wider text-[#78716C]">
              <tr>
                <th className="py-2 pr-3">Boutique</th>
                <th className="py-2 pr-3">City</th>
                <th className="py-2 pr-3">Objects</th>
                <th className="py-2">Storage Used</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6DDD0]/60">
              {data.r2.top_boutiques.map((b) => (
                <tr key={b.id}>
                  <td className="py-2.5 pr-3">
                    <span className="font-semibold">{b.name}</span>{" "}
                    <span className="font-mono text-[10px] text-[#78716C]">({b.shop_code})</span>
                  </td>
                  <td className="py-2.5 pr-3 text-[#78716C]">{b.city || "—"}</td>
                  <td className="py-2.5 pr-3 font-mono">{b.r2_object_count}</td>
                  <td className="py-2.5 font-mono font-bold">{fmtBytes(Number(b.r2_bytes_used || 0))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Deployments */}
      <div className="rounded-2xl border border-[#E6DDD0] bg-white p-5">
        <h2 className="mb-3 font-serif text-xl font-semibold">Recent Deployments</h2>
        {data.deployments.length === 0 ? (
          <p className="text-xs text-[#78716C]">No deployment events logged in `platform_deployment_events` yet.</p>
        ) : (
          <div className="space-y-2 text-xs">
            {data.deployments.map((d) => (
              <div key={d.id} className="flex items-center justify-between rounded-xl border border-[#E6DDD0] px-3.5 py-2">
                <span className="font-mono font-bold">{d.version_id}</span>
                <span className="uppercase text-[10px] font-bold text-emerald-700">{d.status}</span>
                <span className="font-mono text-[#78716C]">{d.deployed_at.slice(0, 16)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
