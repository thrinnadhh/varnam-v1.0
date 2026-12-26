"use client";

import { useEffect, useState } from "react";
import { useStaffSession } from "@/hooks/useStaffSession";
import { hasPermission } from "@/lib/rbac/permissions";
import { Camera, QrCode, Plus, Trash2, CheckCircle2, Loader2, Copy, X } from "lucide-react";
import { compressImageFile } from "@/lib/image-compress";
import {
  APPAREL_HSN_PRESETS,
  computeProfitAfterGst,
  suggestApparelGstRateFromTagPrice,
} from "@/lib/gst-hsn";
import { QrScannerModal } from "@/components/floor/QrScannerModal";
import type { DressGroupWithCounts } from "@/types/database";

const MAX_PHOTOS = 4;

interface TagSlot {
  qr_tag_id: string;
  tag_code: string;
  size_code: string;
  shelf_note: string;
}

const SIZE_OPTIONS = ["XS", "S", "M", "L", "XL", "XXL", "3XL", "FREE"];

export function RapidPairWorkflow({
  groups,
  initialTag,
  onGroupCreated,
}: {
  groups: DressGroupWithCounts[];
  initialTag?: string;
  onGroupCreated: () => void;
}) {
  const { role: staffRole } = useStaffSession();
  const canViewCost = staffRole ? hasPermission(staffRole, "pricing:view_cost") : false;
  const [groupId, setGroupId] = useState(groups[0]?.id ?? "");
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [newGroupTitle, setNewGroupTitle] = useState("");
  const [newGroupFabric, setNewGroupFabric] = useState("");
  const [creatingGroup, setCreatingGroup] = useState(false);

  const [colorLabel, setColorLabel] = useState("");
  const [retailPrice, setRetailPrice] = useState("");
  const [costPrice, setCostPrice] = useState("");
  const [hsnCode, setHsnCode] = useState("6204");
  const [taxRate, setTaxRate] = useState("5");
  const [taxRateManual, setTaxRateManual] = useState(false);
  const [isTaxInclusive, setIsTaxInclusive] = useState(true);

  useEffect(() => {
    if (!staffRole || !hasPermission(staffRole, "billing:checkout")) return;
    let active = true;
    fetch("/api/billing/config", { cache: "no-store" })
      .then(async (r) =>
        r.ok ? ((await r.json()) as { is_tax_inclusive?: boolean }) : null
      )
      .then((cfg) => {
        if (active && typeof cfg?.is_tax_inclusive === "boolean") {
          setIsTaxInclusive(cfg.is_tax_inclusive);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [staffRole]);

  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);

  const [slots, setSlots] = useState<TagSlot[]>([]);
  const [tagInput, setTagInput] = useState(initialTag || "");
  const [selectedSizes, setSelectedSizes] = useState<string[]>(["M"]);
  const [shelfInput, setShelfInput] = useState("");
  const [assigningQr, setAssigningQr] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    if (!groupId && groups.length > 0) {
      setGroupId(groups[0].id);
    }
  }, [groupId, groups]);

  useEffect(() => {
    const grp = groups.find((g) => g.id === groupId);
    if (grp && grp.base_price > 0 && !retailPrice) {
      setRetailPrice(String(grp.base_price));
    }
  }, [groupId, groups, retailPrice]);

  useEffect(() => {
    if (initialTag) {
      addTagByQuery(initialTag);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTag]);

  async function handleCreateGroup() {
    if (!newGroupTitle.trim()) {
      setFeedback({ type: "err", text: "Enter a group title." });
      return;
    }
    setFeedback(null);
    setCreatingGroup(true);
    try {
      const res = await fetch("/api/inventory/groups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: newGroupTitle.trim(),
          fabric_note: newGroupFabric.trim() || null,
          base_price: 0,
        }),
      });
      const data = (await res.json()) as {
        error?: string | { message?: string };
        group?: { id: string; base_price: number };
      };
      if (!res.ok || !data.group) {
        const msg =
          typeof data.error === "object" ? data.error?.message : data.error;
        setFeedback({ type: "err", text: msg || "Failed to create group" });
        return;
      }
      setGroupId(data.group.id);
      setNewGroupOpen(false);
      setNewGroupTitle("");
      setNewGroupFabric("");
      setFeedback({ type: "ok", text: "Group created!" });
      onGroupCreated();
    } catch (err) {
      setFeedback({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to create group",
      });
    } finally {
      setCreatingGroup(false);
    }
  }

  function toggleSizeSelection(sz: string) {
    setSelectedSizes((prev) => {
      if (prev.includes(sz)) {
        return prev.length === 1 ? prev : prev.filter((s) => s !== sz);
      }
      return [...prev, sz];
    });
  }

  async function handleAutoAssignSelectedSizes() {
    if (selectedSizes.length === 0) {
      setFeedback({ type: "err", text: "Select at least 1 size." });
      return;
    }
    setAssigningQr(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/qr/pool?status=available", { cache: "no-store" });
      const data = (await res.json().catch(() => null)) as {
        tags?: Array<{ id: string; tag_code: string; status: string }>;
        error?: string | { message?: string };
      } | null;
      if (!res.ok || !data?.tags) {
        const msg =
          typeof data?.error === "object" ? data?.error?.message : data?.error;
        setFeedback({
          type: "err",
          text: msg || "Could not load available QR tags. Ask Owner/Admin to generate a QR batch.",
        });
        return;
      }
      const usedIds = new Set(slots.map((s) => s.qr_tag_id));
      const available = data.tags.filter((t) => t.status === "available" && !usedIds.has(t.id));
      if (available.length < selectedSizes.length) {
        setFeedback({
          type: "err",
          text: `Only ${available.length} available QR tag(s) left, but ${selectedSizes.length} size(s) selected. Generate more QR tags or select fewer sizes.`,
        });
        return;
      }
      const newSlots: TagSlot[] = selectedSizes.map((sz, idx) => ({
        qr_tag_id: available[idx].id,
        tag_code: available[idx].tag_code,
        size_code: sz,
        shelf_note: shelfInput.trim(),
      }));
      setSlots((prev) => [...prev, ...newSlots]);
      setFeedback({
        type: "ok",
        text: `Assigned ${newSlots.length} QR tag(s) for sizes: ${selectedSizes.join(", ")}.`,
      });
    } catch (err) {
      setFeedback({
        type: "err",
        text: err instanceof Error ? err.message : "Failed to auto-assign QR tags",
      });
    } finally {
      setAssigningQr(false);
    }
  }

  async function handlePhotoSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (selected.length === 0) return;

    const remainingSlots = MAX_PHOTOS - imageUrls.length;
    if (remainingSlots <= 0) {
      setFeedback({ type: "err", text: `Maximum ${MAX_PHOTOS} photos allowed per dress.` });
      return;
    }

    const toUpload = selected.slice(0, remainingSlots);
    setUploading(true);
    setFeedback(null);
    try {
      const uploaded: string[] = [];
      for (const file of toUpload) {
        const compressed = await compressImageFile(file, { maxWidth: 1400, quality: 0.8 });
        const fd = new FormData();
        fd.append("file", compressed.blob, "dress.webp");
        const res = await fetch("/api/media/upload", { method: "POST", body: fd });
        const data = (await res.json()) as { url?: string; error?: string | { message?: string } };
        if (!res.ok || !data?.url) {
          setFeedback({
            type: "err",
            text:
              (typeof data?.error === "object" ? data.error?.message : data?.error) ||
              "Image upload to Cloudflare R2 failed. Please try again.",
          });
          break;
        }
        uploaded.push(data.url);
      }
      if (uploaded.length > 0) {
        setImageUrls((prev) => [...prev, ...uploaded].slice(0, MAX_PHOTOS));
      }
    } catch (err) {
      setFeedback({ type: "err", text: err instanceof Error ? err.message : "Upload failed" });
    } finally {
      setUploading(false);
    }
  }

  async function addTagByQuery(raw: string) {
    setFeedback(null);
    const res = await fetch(`/api/qr/lookup?q=${encodeURIComponent(raw.trim())}`);
    const data = (await res.json()) as {
      error?: string;
      tag?: { id: string; tag_code: string; status: string };
    };
    if (!res.ok || !data.tag) {
      setFeedback({ type: "err", text: data.error || "Tag not found" });
      return;
    }
    const tag = data.tag;
    if (tag.status !== "available") {
      setFeedback({
        type: "err",
        text: `Tag ${tag.tag_code} is currently "${tag.status}" and cannot be paired.`,
      });
      return;
    }
    if (slots.some((s) => s.qr_tag_id === tag.id)) {
      setFeedback({ type: "err", text: `Tag ${tag.tag_code} is already in this list.` });
      return;
    }
    const nextSize =
      selectedSizes.find((sz) => !slots.some((s) => s.size_code === sz)) ??
      selectedSizes[0] ??
      "M";
    setSlots((prev) => [
      ...prev,
      {
        qr_tag_id: tag.id,
        tag_code: tag.tag_code,
        size_code: nextSize,
        shelf_note: shelfInput.trim(),
      },
    ]);
    setTagInput("");
  }

  async function handleSavePair() {
    const missing: string[] = [];
    if (!groupId) missing.push("select a Style Group");
    if (imageUrls.length === 0) missing.push("upload at least 1 photo");
    if (!colorLabel.trim()) missing.push("enter a color label");
    if (slots.length === 0) {
      missing.push(
        `tap "Generate / Assign QR for ${selectedSizes.length} Selected Size${
          selectedSizes.length === 1 ? "" : "s"
        }" or scan a QR tag`
      );
    }
    if (missing.length > 0) {
      setFeedback({
        type: "err",
        text: `Still needed: ${missing.join(", ")}.`,
      });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/inventory/intake/pair", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          group_id: groupId,
          color_label: colorLabel.trim(),
          image_urls: imageUrls,
          retail_price: Number(retailPrice || 0),
          cost_price: costPrice ? Number(costPrice) : null,
          hsn_code: hsnCode.trim() || null,
          tax_rate: Number(taxRate || 0),
          pieces: slots.map((s) => ({
            qr_tag_id: s.qr_tag_id,
            size_code: s.size_code,
            shelf_note: s.shelf_note || null,
          })),
        }),
      });
      const data = (await res.json()) as { error?: string; permanent_url?: string };
      if (!res.ok) throw new Error(data.error || "Failed to save intake pair");

      setFeedback({
        type: "ok",
        text: `Saved ${slots.length} piece(s) under ${colorLabel}! Permanent URL: ${data.permanent_url}`,
      });
      setSlots([]);
      setColorLabel("");
      setImageUrls([]);
      onGroupCreated();
    } catch (err) {
      setFeedback({ type: "err", text: err instanceof Error ? err.message : "Save failed" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Group Selector */}
      <div className="rounded-2xl border border-[var(--line)] bg-white p-4">
        <div className="flex items-center justify-between">
          <label className="text-xs font-semibold text-[var(--ink)]">1. Style Group</label>
          <button
            type="button"
            onClick={() => setNewGroupOpen((v) => !v)}
            className="text-xs font-semibold text-[var(--accent)]"
          >
            {newGroupOpen ? "Cancel" : "+ New Group"}
          </button>
        </div>

        {!newGroupOpen ? (
          <select
            value={groupId}
            onChange={(e) => setGroupId(e.target.value)}
            className="mt-2 w-full rounded-xl border border-[var(--line)] px-3 py-2.5 text-sm"
          >
            <option value="">Choose group...</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.group_code} — {g.title}
                {g.base_price > 0 ? ` (₹${g.base_price})` : ""}
              </option>
            ))}
          </select>
        ) : (
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <input
              type="text"
              placeholder="Group Title (e.g. Chanderi Festive Set) *"
              value={newGroupTitle}
              onChange={(e) => setNewGroupTitle(e.target.value)}
              className="min-h-[44px] rounded-xl border border-[var(--line)] px-3 py-2 text-xs"
            />
            <div className="flex gap-2">
              <input
                type="text"
                placeholder="Fabric (optional, e.g. Cotton Silk)"
                value={newGroupFabric}
                onChange={(e) => setNewGroupFabric(e.target.value)}
                className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[var(--line)] px-3 py-2 text-xs"
              />
              <button
                type="button"
                disabled={creatingGroup}
                onClick={handleCreateGroup}
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl bg-[var(--ink)] px-4 py-2 text-xs font-semibold text-white disabled:opacity-60"
              >
                {creatingGroup && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Create
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Photo & Design Details */}
      <div className="rounded-2xl border border-[var(--line)] bg-white p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <label className="text-xs font-semibold text-[var(--ink)]">
            2. Dress Photos &amp; Details ({imageUrls.length}/{MAX_PHOTOS})
          </label>
          <span className="text-[11px] text-[var(--muted)]">Upload up to {MAX_PHOTOS} photos</span>
        </div>

        {/* Up to 4 Photo Thumbnails (upload one at a time or multiple) */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {imageUrls.map((url, idx) => (
            <div
              key={`${url}-${idx}`}
              className="group relative aspect-[3/4] overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--bg)]"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url} alt={`Dress photo ${idx + 1}`} className="h-full w-full object-cover" />
              <span className="absolute left-1.5 top-1.5 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-bold text-white">
                {idx === 0 ? "Cover" : `#${idx + 1}`}
              </span>
              <button
                type="button"
                aria-label={`Remove photo ${idx + 1}`}
                onClick={() => setImageUrls((prev) => prev.filter((_, i) => i !== idx))}
                className="absolute right-1.5 top-1.5 inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/65 text-white hover:bg-rose-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ))}

          {imageUrls.length < MAX_PHOTOS && (
            <label className="flex aspect-[3/4] cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-[var(--line)] bg-[var(--bg)] p-2 text-center text-[11px] font-medium text-[var(--muted)] hover:border-[var(--accent)]">
              {uploading ? (
                <Loader2 className="h-5 w-5 animate-spin text-[var(--accent)]" />
              ) : (
                <>
                  <Camera className="h-5 w-5 text-[var(--accent)]" />
                  <span>{imageUrls.length === 0 ? "Snap / Upload" : `+ Add Photo (${imageUrls.length}/${MAX_PHOTOS})`}</span>
                </>
              )}
              <input
                type="file"
                accept="image/*"
                multiple
                disabled={uploading}
                onChange={handlePhotoSelect}
                className="hidden"
              />
            </label>
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              placeholder="Color label (e.g. Mustard Floral)"
              value={colorLabel}
              onChange={(e) => setColorLabel(e.target.value)}
              className="col-span-2 rounded-xl border border-[var(--line)] px-3 py-2 text-xs"
            />
            <input
              type="number"
              placeholder="Retail Price ₹"
              value={retailPrice}
              onChange={(e) => {
                const nextPrice = e.target.value;
                setRetailPrice(nextPrice);
                if (!taxRateManual && hsnCode.trim()) {
                  setTaxRate(String(suggestApparelGstRateFromTagPrice(hsnCode, Number(nextPrice || 0), isTaxInclusive)));
                }
              }}
              className="rounded-xl border border-[var(--line)] px-3 py-2 text-xs"
            />
            {canViewCost && (
              <input
                type="number"
                placeholder="Cost Price ₹ (Owner/Admin)"
                value={costPrice}
                onChange={(e) => setCostPrice(e.target.value)}
                className="rounded-xl border border-[var(--line)] px-3 py-2 text-xs"
              />
            )}
            <div className="col-span-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div className="sm:col-span-2 space-y-1">
                <label className="text-[10px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                  HSN Code (Sep 2025+ Apparel GST)
                </label>
                <div className="flex gap-1.5">
                  <select
                    aria-label="HSN Preset"
                    value={APPAREL_HSN_PRESETS.some((p) => p.code === hsnCode.trim()) ? hsnCode.trim() : ""}
                    onChange={(e) => {
                      const code = e.target.value;
                      if (!code) return;
                      setHsnCode(code);
                      setTaxRateManual(false);
                      setTaxRate(String(suggestApparelGstRateFromTagPrice(code, Number(retailPrice || 0), isTaxInclusive)));
                    }}
                    className="min-w-0 flex-1 rounded-xl border border-[var(--line)] bg-white px-2.5 py-2 text-xs"
                  >
                    <option value="">Custom HSN…</option>
                    {APPAREL_HSN_PRESETS.map((p) => (
                      <option key={p.code} value={p.code}>
                        {p.code} — {p.label} ({p.category === "unstitched" ? "5% flat" : "5% ≤₹2.5k / 18%"})
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    placeholder="HSN"
                    value={hsnCode}
                    onChange={(e) => {
                      const code = e.target.value;
                      setHsnCode(code);
                      if (!taxRateManual && code.trim().length >= 2) {
                        setTaxRate(String(suggestApparelGstRateFromTagPrice(code, Number(retailPrice || 0), isTaxInclusive)));
                      }
                    }}
                    className="w-20 rounded-xl border border-[var(--line)] px-2.5 py-2 font-mono text-xs"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                  GST % {taxRateManual ? "(Manual)" : "(Auto)"}
                </label>
                <input
                  type="number"
                  min="0"
                  max="28"
                  step="0.5"
                  placeholder="GST %"
                  value={taxRate}
                  onChange={(e) => {
                    setTaxRate(e.target.value);
                    setTaxRateManual(true);
                  }}
                  className="w-full rounded-xl border border-[var(--line)] px-3 py-2 text-xs tabular-nums"
                />
              </div>
            </div>
            {canViewCost && Number(costPrice) > 0 && Number(retailPrice) > 0 && (() => {
              const p = computeProfitAfterGst({
                costPrice: Number(costPrice),
                sellingPrice: Number(retailPrice),
                taxRate: Number(taxRate || 0),
                isTaxInclusive,
                targetMarginPct: 20,
              });
              const isLoss = p.profitAfterGst < 0;
              return (
                <div
                  className={`col-span-2 rounded-xl border px-3 py-2 text-[11px] tabular-nums ${
                    isLoss
                      ? "border-red-200 bg-red-50 text-red-900"
                      : "border-emerald-200 bg-emerald-50 text-emerald-900"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                    <span>
                      Profit after {Number(taxRate || 0)}% GST (incl.): ₹{p.profitAfterGst.toFixed(2)}
                    </span>
                    <span className="font-normal">
                      Taxable ₹{p.taxableValue.toFixed(2)} · GST ₹{p.gstAmount.toFixed(2)}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[10px] opacity-85">
                    Break-even incl. MRP: ₹{p.minInclusivePriceForCost.toFixed(2)} · Min MRP for 20% margin: ₹{p.minInclusivePriceForTargetMargin.toFixed(2)}
                  </p>
                </div>
              );
            })()}
          </div>
      </div>

      {/* Scan Tags (Multi-Size & Rack Placement) */}
      <div className="rounded-2xl border border-[var(--line)] bg-white p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <label className="text-xs font-semibold text-[var(--ink)]">
            3. Sizes, Rack Location &amp; QR Tag(s)
          </label>
          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
            <Copy className="h-3 w-3" />
            Clone Photo × {slots.length || selectedSizes.length || 1}
          </span>
        </div>

        {/* Multi-Select Sizes */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-[var(--ink)]">
              Select Sizes ({selectedSizes.length} selected)
            </span>
            <span className="text-[var(--muted)]">Tap multiple to generate a QR for each</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {SIZE_OPTIONS.map((sz) => {
              const active = selectedSizes.includes(sz);
              return (
                <button
                  key={sz}
                  type="button"
                  onClick={() => toggleSizeSelection(sz)}
                  className={`min-h-[40px] min-w-[46px] rounded-xl border px-3 text-xs font-bold transition ${
                    active
                      ? "border-[#1C1917] bg-[#1C1917] text-white"
                      : "border-[var(--line)] bg-[var(--bg)] text-[var(--ink)] hover:border-[var(--accent)]"
                  }`}
                >
                  {sz}
                </button>
              );
            })}
          </div>
        </div>

        {/* Rack / Shelf Location */}
        <div className="space-y-1">
          <label className="text-[11px] font-semibold text-[var(--ink)]">
            Rack / Shelf to be Placed
          </label>
          <input
            type="text"
            placeholder="e.g. Rack B2 · Shelf 1 · Bridal Section"
            value={shelfInput}
            onChange={(e) => {
              const val = e.target.value;
              setShelfInput(val);
              setSlots((prev) => prev.map((s) => ({ ...s, shelf_note: val })));
            }}
            className="min-h-[44px] w-full rounded-xl border border-[var(--line)] px-3 py-2 text-xs"
          />
        </div>

        {/* Auto-Assign QR for Selected Sizes */}
        <button
          type="button"
          disabled={assigningQr || selectedSizes.length === 0}
          onClick={() => void handleAutoAssignSelectedSizes()}
          className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#B45309] bg-[#FFFBEB] px-3.5 text-xs font-bold text-[#B45309] hover:bg-amber-100 disabled:opacity-55"
        >
          {assigningQr ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <QrCode className="h-4 w-4" />
          )}
          Generate / Assign QR for {selectedSizes.length} Selected Size{selectedSizes.length === 1 ? "" : "s"} ({selectedSizes.join(", ")})
        </button>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-2.5 text-xs font-semibold text-white"
          >
            <QrCode className="h-4 w-4" />
            Scan Tag
          </button>
          <input
            type="text"
            placeholder="Or type suffix (0412)"
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[var(--line)] px-3 py-2 text-xs"
          />
          <button
            type="button"
            aria-label="Add tag code"
            onClick={() => tagInput.trim() && addTagByQuery(tagInput)}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl bg-[var(--ink)] px-3.5 py-2 text-xs font-semibold text-white"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>

        {slots.length > 0 && (
          <div className="space-y-1.5">
            {slots.map((s, idx) => (
              <div
                key={s.qr_tag_id}
                className="flex items-center justify-between rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-bold text-[var(--ink)]">{s.tag_code}</span>
                  <span className="ml-2 rounded-full bg-white px-2 py-0.5 text-[10px] font-medium">
                    {s.size_code}
                  </span>
                  {s.shelf_note && (
                    <span className="ml-2 text-[var(--muted)]">{s.shelf_note}</span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSlots((prev) => prev.filter((_, i) => i !== idx))}
                  className="text-[var(--muted)] hover:text-red-600"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {feedback && (
        <div
          className={`flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
            feedback.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-red-200 bg-red-50 text-red-700"
          }`}
        >
          {feedback.type === "ok" && <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}

      <button
        type="button"
        disabled={saving}
        onClick={handleSavePair}
        className="w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-[var(--ok)] py-3.5 text-sm font-semibold text-white shadow-sm disabled:opacity-60"
      >
        {saving && <Loader2 className="h-4 w-4 animate-spin" />}
        Save &amp; Pair {slots.length || ""} Piece(s)
      </button>

      <QrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onScan={(val) => {
          setScannerOpen(false);
          addTagByQuery(val);
        }}
      />
    </div>
  );
}
