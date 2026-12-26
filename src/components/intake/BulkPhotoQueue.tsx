"use client";

import { useEffect, useState } from "react";
import { Upload, QrCode, CheckCircle2, Loader2 } from "lucide-react";
import { formatBytesCompact } from "@/lib/media/compressImage";
import { optimizeImageForUpload } from "@/lib/media/optimize-image";
import { QrScannerModal } from "@/components/floor/QrScannerModal";
import type { DressGroupWithCounts } from "@/types/database";

interface StagedPhoto {
  id: string;
  previewUrl: string;
  uploadedUrl: string | null;
  compressionNote?: string;
  color_label: string;
  size_code: string;
  tag_code: string;
  qr_tag_id: string | null;
  status: "staged" | "paired" | "error";
  error?: string;
}

export function BulkPhotoQueue({
  groups,
  onComplete,
}: {
  groups: DressGroupWithCounts[];
  onComplete: () => void;
}) {
  const [groupId, setGroupId] = useState(groups[0]?.id ?? "");

  useEffect(() => {
    if (!groupId && groups.length > 0) {
      setGroupId(groups[0].id);
    }
  }, [groupId, groups]);
  const [photos, setPhotos] = useState<StagedPhoto[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [loading, setLoading] = useState(false);

  const selectedGroup = groups.find((g) => g.id === groupId);

  async function handleFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []).slice(0, 30);
    if (files.length === 0) return;
    setLoading(true);
    const next: StagedPhoto[] = [];

    for (const f of files) {
      let optimized;
      try {
        optimized = await optimizeImageForUpload(f);
      } catch (err) {
        next.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          previewUrl: "",
          uploadedUrl: null,
          color_label: f.name.replace(/\.[^.]+$/, "").slice(0, 30),
          size_code: "M",
          tag_code: "",
          qr_tag_id: null,
          status: "error",
          error: err instanceof Error ? err.message : "Invalid image",
        });
        continue;
      }

      const fd = new FormData();
      fd.append("file", optimized.file);
      const compressionNote = `${formatBytesCompact(optimized.stats.originalBytes)} → ${formatBytesCompact(optimized.stats.optimizedBytes)} ${optimized.stats.mimeType === "image/webp" ? "WebP" : "JPEG"}`;
      const previewUrl = URL.createObjectURL(optimized.blob);
      let uploadedUrl: string | null = null;
      let uploadError: string | undefined;
      try {
        const res = await fetch("/api/media/upload", { method: "POST", body: fd });
        const d = (await res.json().catch(() => ({}))) as {
          url?: string;
          error?: string | { message?: string };
        };
        if (res.ok && d.url) {
          uploadedUrl = d.url;
        } else {
          uploadError =
            (typeof d.error === "object" ? d.error?.message : d.error) || "R2 upload failed";
        }
      } catch {
        uploadError = "Network error uploading to R2";
      }

      next.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        previewUrl,
        uploadedUrl,
        compressionNote,
        color_label: f.name.replace(/\.[^.]+$/, "").slice(0, 30),
        size_code: "M",
        tag_code: "",
        qr_tag_id: null,
        status: uploadedUrl ? "staged" : "error",
        error: uploadError,
      });
    }

    setPhotos((prev) => [...prev, ...next]);
    setLoading(false);
  }

  async function pairPhotoWithTag(photoId: string, rawTag: string) {
    const photo = photos.find((p) => p.id === photoId);
    if (!photo || !groupId) return;
    if (!photo.uploadedUrl) {
      setPhotos((prev) =>
        prev.map((p) =>
          p.id === photoId ? { ...p, status: "error", error: "Photo was not uploaded to R2." } : p
        )
      );
      return;
    }

    const lookup = await fetch(`/api/qr/lookup?q=${encodeURIComponent(rawTag.trim())}`);
    const lookupData = (await lookup.json()) as {
      error?: string;
      tag?: { id: string; tag_code: string; status: string };
    };

    if (!lookup.ok || !lookupData.tag) {
      setPhotos((prev) =>
        prev.map((p) =>
          p.id === photoId ? { ...p, status: "error", error: lookupData.error || "Tag not found" } : p
        )
      );
      return;
    }

    const tag = lookupData.tag;
    if (tag.status !== "available") {
      setPhotos((prev) =>
        prev.map((p) =>
          p.id === photoId
            ? {
                ...p,
                status: "error",
                error: `Tag ${tag.tag_code} is ${tag.status}!`,
              }
            : p
        )
      );
      return;
    }

    const res = await fetch("/api/inventory/intake/pair", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        group_id: groupId,
        color_label: photo.color_label || "Design",
        image_urls: [photo.uploadedUrl || photo.previewUrl],
        retail_price: selectedGroup?.base_price ?? 0,
        pieces: [
          {
            qr_tag_id: tag.id,
            size_code: photo.size_code,
          },
        ],
      }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setPhotos((prev) =>
        prev.map((p) =>
          p.id === photoId ? { ...p, status: "error", error: data.error || "Pair failed" } : p
        )
      );
      return;
    }

    setPhotos((prev) =>
      prev.map((p) =>
        p.id === photoId
          ? {
              ...p,
              status: "paired",
              tag_code: tag.tag_code,
              qr_tag_id: tag.id,
              error: undefined,
            }
          : p
      )
    );
    onComplete();
  }

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-[var(--line)] bg-white p-4 space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <select
            value={groupId}
            onChange={(e) => setGroupId(e.target.value)}
            className="rounded-xl border border-[var(--line)] px-3 py-2.5 text-sm"
          >
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.group_code} — {g.title} (₹{g.base_price})
              </option>
            ))}
          </select>

          <label className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-semibold text-white">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            Select 10–30 Photos
            <input type="file" accept="image/*" multiple onChange={handleFiles} className="hidden" />
          </label>
        </div>
        <p className="text-[11px] text-[var(--muted)]">
          Tap any thumbnail below and scan its matching QR sticker (instant warning if already assigned or deactivated).
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
        {photos.map((p) => (
          <div
            key={p.id}
            className={`overflow-hidden rounded-2xl border bg-white ${
              p.status === "paired"
                ? "border-emerald-300"
                : p.status === "error"
                ? "border-red-300"
                : "border-[var(--line)]"
            }`}
          >
            <div className="relative aspect-[3/4] bg-neutral-100">
              {p.previewUrl ? (
                <img src={p.previewUrl} alt="" className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-[10px] font-medium text-[#78716C]">
                  No preview
                </div>
              )}
              {p.status === "paired" && (
                <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                  <CheckCircle2 className="h-3 w-3" />
                  {p.tag_code}
                </span>
              )}
            </div>
            <div className="space-y-1.5 p-2.5">
              <input
                type="text"
                value={p.color_label}
                disabled={p.status === "paired"}
                onChange={(e) =>
                  setPhotos((prev) =>
                    prev.map((x) => (x.id === p.id ? { ...x, color_label: e.target.value } : x))
                  )
                }
                className="w-full rounded-lg border border-[var(--line)] px-2 py-1 text-[11px]"
              />
              {p.compressionNote && (
                <p className="font-mono text-[9px] text-emerald-700">{p.compressionNote}</p>
              )}
              {p.error && <p className="text-[10px] text-red-600">{p.error}</p>}
              {p.status !== "paired" && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveId(p.id);
                    setScannerOpen(true);
                  }}
                  className="w-full inline-flex items-center justify-center gap-1 rounded-lg bg-[var(--ink)] py-1.5 text-[11px] font-semibold text-white"
                >
                  <QrCode className="h-3.5 w-3.5" />
                  Scan &amp; Pair
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      <QrScannerModal
        open={scannerOpen}
        onClose={() => {
          setScannerOpen(false);
          setActiveId(null);
        }}
        onScan={(val) => {
          const id = activeId;
          setScannerOpen(false);
          setActiveId(null);
          if (id) pairPhotoWithTag(id, val);
        }}
      />
    </div>
  );
}
