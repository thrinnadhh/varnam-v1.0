"use client";

import { useCallback, useEffect, useState } from "react";
import { QrCode, Printer, AlertTriangle, Loader2, Ban } from "lucide-react";
import { RouteGuard } from "@/components/rbac/RouteGuard";
import { extractApiError } from "@/lib/api/client";
import { QrBatchGeneratorModal } from "@/components/admin/QrBatchGeneratorModal";

interface QrStudioData {
  shop_code: string;
  health: {
    active_on_floor?: number;
    pending_unclip?: number;
    free_reusable?: number;
    lost_or_damaged?: number;
    total_tags?: number;
  };
  batches: Array<{
    id: string;
    batch_no: number | null;
    layout: string;
    tag_count: number;
    prefix: string;
    start_code: string | null;
    end_code: string | null;
    created_at: string;
  }>;
  recent_tags: Array<{
    id: string;
    tag_code: string;
    short_token: string;
    batch_no: number;
    status: string;
  }>;
}

function QrStudioInner() {
  const [data, setData] = useState<QrStudioData | null>(null);
  const [loading, setLoading] = useState(true);
  const [genOpen, setGenOpen] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/qr-studio", { cache: "no-store" });
      if (res.ok) {
        setData((await res.json()) as QrStudioData);
      } else {
        const body = await res.json().catch(() => null);
        setError(extractApiError(body, "Failed to load QR Studio").message);
      }
    } catch {
      setError("Network error while loading QR Studio");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function retireTag(id: string, code: string) {
    const status = confirm(`Mark ${code} as LOST? (Cancel to skip)`) ? "lost" : null;
    if (!status) return;
    setError(null);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/qr-studio", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ qr_tag_id: id, status, reason: "Retired from QR Studio" }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(extractApiError(body, `Failed to retire tag ${code}`).message);
        return;
      }
      setMsg(`Tag ${code} marked ${status}.`);
      await load();
    } catch {
      setError(`Network error while retiring tag ${code}`);
    }
  }

  const freeCount = data?.health.free_reusable ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-[var(--ink)]">
            QR Sticker Studio
          </h1>
          <p className="text-xs text-[var(--muted)]">
            50-up / 65-up / 96-up A4 sticker sheets, pool health &amp; damaged/lost tag retirement.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setGenOpen(true)}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--ink)] px-4 text-xs font-semibold text-white"
        >
          <Printer className="h-4 w-4 text-amber-300" />
          Generate A4 Sheet
        </button>
      </div>
      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700">
          {error}
        </div>
      )}

      {freeCount < 20 && !loading && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900">
          <AlertTriangle className="h-4 w-4 text-amber-600" />
          Low free reusable QR tag pool ({freeCount} left). Generate a fresh A4 batch before peak hours.
        </div>
      )}

      {msg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
          {msg}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-[var(--line)] bg-white p-4">
          <p className="text-[11px] font-semibold uppercase text-[var(--muted)]">Active on Floor</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-emerald-700">{data?.health.active_on_floor ?? 0}</p>
        </div>
        <div className="rounded-2xl border border-[var(--line)] bg-white p-4">
          <p className="text-[11px] font-semibold uppercase text-[var(--muted)]">Pending Unclip</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-amber-700">{data?.health.pending_unclip ?? 0}</p>
        </div>
        <div className="rounded-2xl border border-[var(--line)] bg-white p-4">
          <p className="text-[11px] font-semibold uppercase text-[var(--muted)]">Free Reusable</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-[var(--ink)]">{data?.health.free_reusable ?? 0}</p>
        </div>
        <div className="rounded-2xl border border-[var(--line)] bg-white p-4">
          <p className="text-[11px] font-semibold uppercase text-[var(--muted)]">Lost / Damaged</p>
          <p className="mt-1 text-2xl font-bold tabular-nums text-rose-700">{data?.health.lost_or_damaged ?? 0}</p>
        </div>
      </div>

      {/* Recent Tags Table */}
      <div className="overflow-hidden rounded-2xl border border-[var(--line)] bg-white">
        <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3">
          <h2 className="flex items-center gap-1.5 text-xs font-bold uppercase text-[var(--ink)]">
            <QrCode className="h-4 w-4 text-[var(--accent)]" />
            QR Tag Registry
          </h2>
        </div>
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-[var(--muted)]">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading QR pool...
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--bg)] text-[11px] uppercase text-[var(--muted)]">
                <tr>
                  <th className="px-4 py-2.5">Tag Code</th>
                  <th className="px-4 py-2.5">Token</th>
                  <th className="px-4 py-2.5">Batch</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {(data?.recent_tags ?? []).slice(0, 40).map((t) => (
                  <tr key={t.id}>
                    <td className="px-4 py-2.5 font-mono font-bold">{t.tag_code}</td>
                    <td className="px-4 py-2.5 font-mono text-[var(--muted)]">{t.short_token}</td>
                    <td className="px-4 py-2.5 tabular-nums">#{t.batch_no}</td>
                    <td className="px-4 py-2.5">
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase">
                        {t.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {t.status !== "lost" && t.status !== "retired" && (
                        <button
                          type="button"
                          onClick={() => void retireTag(t.id, t.tag_code)}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50"
                        >
                          <Ban className="h-3 w-3" /> Retire
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <QrBatchGeneratorModal open={genOpen} onClose={() => setGenOpen(false)} onGenerated={() => void load()} />
    </div>
  );
}

export default function AdminQrStudioPage() {
  return (
    <RouteGuard requiredPermission="inventory:print_qr_pdf">
      <QrStudioInner />
    </RouteGuard>
  );
}
