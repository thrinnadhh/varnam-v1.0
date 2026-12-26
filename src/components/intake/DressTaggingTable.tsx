"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Camera,
  ExternalLink,
  Hash,
  Loader2,
  MapPin,
  QrCode,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api/client";
import { formatInr } from "@/lib/billing-math";
import { formatBytesCompact } from "@/lib/media/compressImage";
import { optimizeImageForUpload } from "@/lib/media/optimize-image";
import { useToast } from "@/components/layout/ToastProvider";
import { QrScannerModal } from "@/components/floor/QrScannerModal";

interface IntakeRow {
  id: string;
  variant_id: string;
  group_code: string;
  group_title: string;
  color_label: string;
  size_code: string;
  sale_price: number;
  shelf_note: string | null;
  primary_photo_url: string | null;
  photo_count: number;
  max_photos_per_dress: number;
  qr_tag: {
    id: string;
    display_code: string;
    short_token: string;
    needs_print: boolean;
  } | null;
}

interface Counts {
  total: number;
  needs_photo: number;
  needs_qr: number;
  needs_location: number;
}

export function DressTaggingTable() {
  const { pushToast } = useToast();
  const [rows, setRows] = useState<IntakeRow[]>([]);
  const [counts, setCounts] = useState<Counts>({ total: 0, needs_photo: 0, needs_qr: 0, needs_location: 0 });
  const [quota, setQuota] = useState({ active_dresses_count: 0, max_active_dresses: 600, max_photos_per_dress: 5 });
  const [shopCode, setShopCode] = useState("VRN");
  const [presets, setPresets] = useState<string[]>([]);

  const [filter, setFilter] = useState<"all" | "needs_photo" | "needs_qr" | "needs_location">("all");
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Modals
  const [scanItemId, setScanItemId] = useState<string | null>(null);
  const [manualItem, setManualItem] = useState<IntakeRow | null>(null);
  const [manualCode, setManualCode] = useState("");
  const [lookupStatus, setLookupStatus] = useState<string | null>(null);
  const [lookupTone, setLookupTone] = useState<"ok" | "err" | "muted">("muted");

  const [locItem, setLocItem] = useState<IntakeRow | null>(null);
  const [locInput, setLocInput] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [itemsRes, presetsRes] = await Promise.all([
        apiFetch<{
          items: IntakeRow[];
          counts: Counts;
          quota: typeof quota;
          shop_code: string;
        }>(`/api/intake/items?filter=${filter}&q=${encodeURIComponent(q)}`),
        apiFetch<{ presets: string[] }>("/api/intake/location-presets"),
      ]);
      setRows(itemsRes.items ?? []);
      if (itemsRes.counts) setCounts(itemsRes.counts);
      if (itemsRes.quota) setQuota(itemsRes.quota);
      if (itemsRes.shop_code) setShopCode(itemsRes.shop_code);
      if (presetsRes.presets) setPresets(presetsRes.presets);
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Failed to load intake table", "err");
    } finally {
      setLoading(false);
    }
  }, [filter, pushToast, q]);

  useEffect(() => {
    void load();
  }, [load]);

  async function bindQr(itemId: string, mode: "scan" | "manual_id" | "auto_assign", value?: string) {
    setBusyId(itemId);
    try {
      const res = await apiFetch<{ new_display_code: string; needs_print?: boolean }>(
        `/api/intake/items/${itemId}/bind-qr`,
        {
          method: "POST",
          body: JSON.stringify({ mode, value }),
        }
      );
      pushToast(
        `Paired ${res.new_display_code}${res.needs_print ? " (marked Needs Print)" : ""}`
      );
      setManualItem(null);
      setManualCode("");
      await load();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Tag binding failed", "err");
    } finally {
      setBusyId(null);
    }
  }

  async function checkManualLookup(raw: string) {
    setManualCode(raw);
    if (!raw.trim()) {
      setLookupStatus(null);
      return;
    }
    try {
      const d = await apiFetch<{
        status: string;
        tag?: { display_code: string };
        owner_item?: { title: string; size_code: string } | null;
      }>(`/api/intake/qr-lookup?code=${encodeURIComponent(raw.trim())}`);
      if (d.status === "free") {
        setLookupStatus(`Free — Ready (${d.tag?.display_code})`);
        setLookupTone("ok");
      } else if (d.status === "active_on_floor") {
        setLookupStatus(
          `In use by ${d.owner_item?.title ?? "another dress"} (${d.owner_item?.size_code ?? ""})`
        );
        setLookupTone("err");
      } else if (d.status === "pending_unclip") {
        setLookupStatus("Pending Unclip at Billing");
        setLookupTone("err");
      } else {
        setLookupStatus(`Status: ${d.status}`);
        setLookupTone("err");
      }
    } catch {
      setLookupStatus(null);
    }
  }

  async function saveLocation() {
    if (!locItem) return;
    setBusyId(locItem.id);
    try {
      await apiFetch(`/api/intake/items/${locItem.id}/location`, {
        method: "PATCH",
        body: JSON.stringify({ shelfNote: locInput }),
      });
      pushToast("Shelf location saved");
      setLocItem(null);
      await load();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Failed to save location", "err");
    } finally {
      setBusyId(null);
    }
  }

  async function handleInlinePhoto(row: IntakeRow, file: File) {
    if (row.photo_count >= row.max_photos_per_dress) {
      pushToast(`Photo limit reached (${row.photo_count}/${row.max_photos_per_dress})`, "warn");
      return;
    }
    setBusyId(row.id);
    try {
      const optimized = await optimizeImageForUpload(file);
      const fd = new FormData();
      fd.append("file", optimized.file);
      fd.append("variant_id", row.variant_id);
      await apiFetch("/api/media/upload", { method: "POST", body: fd });
      pushToast(
        `Uploaded (${formatBytesCompact(optimized.stats.originalBytes)} → ${formatBytesCompact(optimized.stats.optimizedBytes)})`
      );
      await load();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : "Upload failed", "err");
    } finally {
      setBusyId(null);
    }
  }

  const pct = Math.min(100, Math.round((quota.active_dresses_count / Math.max(1, quota.max_active_dresses)) * 100));

  return (
    <div className="space-y-4">
      {/* Top Workspace Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--line)] bg-white p-3.5">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold tabular-nums ${
            pct >= 100
              ? "bg-rose-100 text-rose-800"
              : pct >= 80
              ? "bg-amber-100 text-amber-900"
              : "bg-emerald-50 text-emerald-800"
          }`}
        >
          {quota.active_dresses_count} / {quota.max_active_dresses} dresses ({pct}%)
        </span>

        <div className="relative flex-1 min-w-[200px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted)]" />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search dress, VRN-0104, or rack..."
            className="min-h-[38px] w-full rounded-xl border border-[var(--line)] pl-8 pr-3 text-xs outline-none focus:border-[var(--accent)]"
          />
        </div>
      </div>

      {/* Filter Chips */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            ["all", `All (${counts.total})`],
            ["needs_photo", `Needs Photo (${counts.needs_photo})`],
            ["needs_qr", `Needs QR (${counts.needs_qr})`],
            ["needs_location", `Needs Location (${counts.needs_location})`],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setFilter(k)}
            className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
              filter === k
                ? "bg-[var(--ink)] text-white"
                : "border border-[var(--line)] bg-white text-[var(--muted)] hover:text-[var(--ink)]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Table */}
      <div className="overflow-x-auto rounded-2xl border border-[var(--line)] bg-white">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-[var(--muted)]">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading dresses...
          </div>
        ) : rows.length === 0 ? (
          <div className="py-12 text-center text-xs text-[var(--muted)]">
            No matching dresses yet. Use <strong>Rapid Pair</strong> to add stock.
          </div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--bg)] text-[11px] uppercase text-[var(--muted)]">
              <tr>
                <th className="px-3 py-2.5">Photo</th>
                <th className="px-3 py-2.5">Dress &amp; Size</th>
                <th className="px-3 py-2.5">QR Tag ID</th>
                <th className="px-3 py-2.5">Shelf Location</th>
                <th className="px-3 py-2.5 text-right">Preview</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className="px-3 py-2.5">
                    <label className="relative flex h-12 w-12 cursor-pointer items-center justify-center overflow-hidden rounded-xl border border-dashed border-[var(--line)] bg-[var(--bg)]">
                      {row.primary_photo_url ? (
                        <img src={row.primary_photo_url} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <Camera className="h-4 w-4 text-[var(--muted)]" />
                      )}
                      <span className="absolute bottom-0 right-0 rounded-tl bg-black/70 px-1 text-[9px] font-bold text-white tabular-nums">
                        {row.photo_count}/{row.max_photos_per_dress}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        disabled={busyId === row.id || row.photo_count >= row.max_photos_per_dress}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleInlinePhoto(row, f);
                        }}
                      />
                    </label>
                  </td>
                  <td className="px-3 py-2.5">
                    <p className="font-semibold text-[var(--ink)]">{row.color_label}</p>
                    <p className="text-[11px] text-[var(--muted)]">
                      {row.group_code} · <span className="font-semibold">{row.size_code}</span> ·{" "}
                      <span className="tabular-nums">{formatInr(row.sale_price)}</span>
                    </p>
                  </td>
                  <td className="px-3 py-2.5">
                    {row.qr_tag ? (
                      <div className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-mono text-xs font-bold text-emerald-900">
                        {row.qr_tag.display_code}
                        {row.qr_tag.needs_print && (
                          <span className="h-2 w-2 rounded-full bg-amber-500" title="Needs Print" />
                        )}
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        <button
                          type="button"
                          onClick={() => setScanItemId(row.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-[var(--ink)] px-2 py-1 text-[10px] font-semibold text-white"
                        >
                          <QrCode className="h-3 w-3" /> Scan
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setManualItem(row);
                            setManualCode("");
                            setLookupStatus(null);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] px-2 py-1 text-[10px] font-semibold"
                        >
                          <Hash className="h-3 w-3" /> Enter ID
                        </button>
                        <button
                          type="button"
                          disabled={busyId === row.id}
                          onClick={() => void bindQr(row.id, "auto_assign")}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-[10px] font-semibold text-white"
                        >
                          <Sparkles className="h-3 w-3" /> Auto
                        </button>
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setLocItem(row);
                        setLocInput(row.shelf_note ?? "");
                      }}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium ${
                        row.shelf_note
                          ? "bg-[var(--bg)] text-[var(--ink)]"
                          : "border border-dashed border-[var(--line)] text-[var(--muted)]"
                      }`}
                    >
                      <MapPin className="h-3 w-3" />
                      {row.shelf_note || "+ Set Location"}
                    </button>
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    {row.qr_tag ? (
                      <Link
                        href={`/q/${row.qr_tag.short_token}`}
                        target="_blank"
                        className="inline-flex items-center gap-1 text-[var(--accent)] hover:underline"
                      >
                        /q/ <ExternalLink className="h-3 w-3" />
                      </Link>
                    ) : (
                      <span className="text-[var(--muted)]">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Camera Scan Modal */}
      <QrScannerModal
        open={Boolean(scanItemId)}
        onClose={() => setScanItemId(null)}
        onScan={(val) => {
          const id = scanItemId;
          setScanItemId(null);
          if (id) void bindQr(id, "scan", val);
        }}
      />

      {/* Manual ID Modal */}
      {manualItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-3xl bg-white p-5 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">Enter QR Tag ID</h3>
              <button type="button" onClick={() => setManualItem(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-[var(--muted)]">
              Type digits (e.g. <code>104</code> → <code>{shopCode}-0104</code>)
            </p>
            <div className="flex items-center rounded-xl border border-[var(--line)] px-3">
              <span className="font-mono text-xs font-bold text-[var(--muted)]">{shopCode}-</span>
              <input
                autoFocus
                value={manualCode}
                onChange={(e) => void checkManualLookup(e.target.value)}
                placeholder="0042"
                className="min-h-[44px] flex-1 bg-transparent pl-1 font-mono text-sm outline-none"
              />
            </div>
            {lookupStatus && (
              <p
                className={`rounded-xl px-3 py-2 text-xs font-semibold ${
                  lookupTone === "ok"
                    ? "bg-emerald-50 text-emerald-800"
                    : "bg-rose-50 text-rose-700"
                }`}
              >
                {lookupStatus}
              </p>
            )}
            <button
              type="button"
              disabled={!manualCode.trim() || busyId === manualItem.id}
              onClick={() => void bindQr(manualItem.id, "manual_id", manualCode)}
              className="flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[var(--ink)] text-xs font-bold text-white disabled:opacity-50"
            >
              Bind Tag
            </button>
          </div>
        </div>
      )}

      {/* Hybrid Shelf Location Picker */}
      {locItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-3xl bg-white p-5 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">Shelf / Storage Location</h3>
              <button type="button" onClick={() => setLocItem(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {presets.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setLocInput(p)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium ${
                    locInput === p
                      ? "border-[var(--ink)] bg-[var(--ink)] text-white"
                      : "border-[var(--line)] bg-[var(--bg)]"
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={locInput}
              onChange={(e) => setLocInput(e.target.value)}
              placeholder="Or type custom rack/shelf..."
              className="min-h-[44px] w-full rounded-xl border border-[var(--line)] px-3 text-xs"
            />
            <button
              type="button"
              disabled={busyId === locItem.id}
              onClick={() => void saveLocation()}
              className="flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[var(--ink)] text-xs font-bold text-white"
            >
              Save Location
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
