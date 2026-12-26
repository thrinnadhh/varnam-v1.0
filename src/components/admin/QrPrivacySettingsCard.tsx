"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Eye, EyeOff, Loader2, Lock, ShieldAlert } from "lucide-react";
import { extractApiError } from "@/lib/api/client";

export function QrPrivacySettingsCard({ isOwner }: { isOwner: boolean }) {
  const [mode, setMode] = useState<"public" | "staff_only">("public");
  const [showPrice, setShowPrice] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const load = useCallback(async () => {
    if (!isOwner) return;
    setLoading(true);
    try {
      const res = await fetch("/api/admin/settings", { cache: "no-store" });
      if (res.ok) {
        const json = (await res.json()) as {
          shop?: { qr_visibility_mode?: string; qr_public_show_price?: boolean; show_public_prices?: boolean };
        };
        const s = json.shop;
        setMode(s?.qr_visibility_mode === "staff_only" ? "staff_only" : "public");
        setShowPrice(Boolean(s?.qr_public_show_price ?? s?.show_public_prices ?? true));
      }
    } catch {
      // Non-fatal
    } finally {
      setLoading(false);
    }
  }, [isOwner]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!isOwner) return null;

  async function save(patch: { qr_visibility_mode?: "public" | "staff_only"; qr_public_show_price?: boolean }) {
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setNotice({ type: "err", text: extractApiError(body, "Failed to update QR privacy settings.").message });
        return;
      }
      if (patch.qr_visibility_mode !== undefined) setMode(patch.qr_visibility_mode);
      if (patch.qr_public_show_price !== undefined) setShowPrice(patch.qr_public_show_price);
      setNotice({ type: "ok", text: "QR tag privacy settings saved." });
    } catch {
      setNotice({ type: "err", text: "Network error while saving QR privacy settings." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rounded-2xl border border-[var(--line)] bg-white p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Lock className="h-4 w-4 text-[#B45309]" />
          <h2 className="text-sm font-bold text-[var(--ink)]">QR Tag Privacy &amp; Pricing</h2>
        </div>
        {loading && <Loader2 className="h-4 w-4 animate-spin text-[var(--muted)]" />}
      </div>

      {notice && (
        <div
          className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${
            notice.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          {notice.type === "ok" ? (
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          ) : (
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      <div>
        <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-[var(--muted)]">
          Tag Access for Outsiders
        </p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            disabled={saving}
            onClick={() => void save({ qr_visibility_mode: "public" })}
            className={`rounded-xl border px-3.5 py-3 text-left text-xs transition ${
              mode === "public"
                ? "border-emerald-600 bg-emerald-50 text-emerald-950"
                : "border-[var(--line)] bg-white text-[var(--muted)]"
            }`}
          >
            <p className="flex items-center gap-1.5 font-bold">
              <Eye className="h-3.5 w-3.5" /> Public (Customers &amp; Staff)
            </p>
            <p className="mt-1 text-[11px] opacity-85">
              Walk-in customers scanning a tag can view dress photos and available sizes.
            </p>
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={() => void save({ qr_visibility_mode: "staff_only" })}
            className={`rounded-xl border px-3.5 py-3 text-left text-xs transition ${
              mode === "staff_only"
                ? "border-[#B45309] bg-amber-50 text-amber-950"
                : "border-[var(--line)] bg-white text-[var(--muted)]"
            }`}
          >
            <p className="flex items-center gap-1.5 font-bold">
              <EyeOff className="h-3.5 w-3.5" /> Staff Only (Private Showroom)
            </p>
            <p className="mt-1 text-[11px] opacity-85">
              Only logged-in staff of your shop can view dress photos and details. Outsiders and other shops see a locked screen.
            </p>
          </button>
        </div>
      </div>

      {mode === "public" && (
        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-[#FAF7F2] px-3.5 py-3 text-xs">
          <div>
            <p className="font-bold text-[var(--ink)]">Show Price to Outsiders</p>
            <p className="mt-0.5 text-[11px] text-[var(--muted)]">
              {showPrice
                ? "Show selling price / MRP on scanned tags (cost price is always hidden)."
                : "Hide price from outsiders and display 'Ask Staff for Price' (your logged-in staff still see selling price)."}
            </p>
          </div>
          <input
            type="checkbox"
            checked={showPrice}
            disabled={saving}
            onChange={(e) => void save({ qr_public_show_price: e.target.checked })}
            className="h-4 w-4 shrink-0 accent-[#B45309]"
          />
        </label>
      )}
    </section>
  );
}
