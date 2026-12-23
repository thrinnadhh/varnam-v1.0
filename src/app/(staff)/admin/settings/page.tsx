"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Save, CheckCircle2, Palette, Settings } from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api/client";
import { useStaffSession } from "@/hooks/useStaffSession";
import { ThemeSettingsPanel } from "@/components/theme/ThemeSettingsPanel";
import type { BillingMode } from "@/types/database";

export default function AdminSettingsPage() {
  const { user } = useStaffSession();
  const [tab, setTab] = useState<"general" | "theme">("general");
  const [name, setName] = useState("");
  const [shopCode, setShopCode] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [gstin, setGstin] = useState("");
  const [billingMode, setBillingMode] = useState<BillingMode>("simple_receipt");
  const [showPublicPrices, setShowPublicPrices] = useState(true);
  const [isTaxInclusive, setIsTaxInclusive] = useState(true);
  const [newPin, setNewPin] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user?.shopId) return;
    setLoading(true);
    try {
      const d = await apiFetch<{
        shop: {
          name: string;
          shop_code: string;
          phone: string | null;
          address: string | null;
          gstin: string | null;
          billing_mode: BillingMode;
          show_public_prices: boolean;
          is_tax_inclusive?: boolean;
        };
      }>(`/api/admin/settings?shop_id=${encodeURIComponent(user.shopId)}`);
      setName(d.shop.name);
      setShopCode(d.shop.shop_code);
      setPhone(d.shop.phone ?? "");
      setAddress(d.shop.address ?? "");
      setGstin(d.shop.gstin ?? "");
      setBillingMode(d.shop.billing_mode);
      setShowPublicPrices(d.shop.show_public_prices);
      setIsTaxInclusive(Boolean(d.shop.is_tax_inclusive ?? true));
    } finally {
      setLoading(false);
    }
  }, [user?.shopId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!user?.shopId) return;
    setSaving(true);
    setMsg(null);
    setError(null);
    try {
      await apiFetch("/api/admin/settings", {
        method: "PATCH",
        body: JSON.stringify({
          shop_id: user.shopId,
          name,
          phone: phone || null,
          address: address || null,
          gstin: gstin || null,
          billing_mode: billingMode,
          show_public_prices: showPublicPrices,
          is_tax_inclusive: isTaxInclusive,
          ...(newPin.length === 4 ? { new_staff_pin: newPin } : {}),
        }),
      });
      setNewPin("");
      setMsg("Settings saved cleanly.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save settings");
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-xs text-[var(--muted)]">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading shop settings...
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-[var(--primary-text,#1C1917)]">Shop Settings</h1>
          <p className="text-xs text-[var(--muted)]">
            Shop code <span className="font-mono font-bold">{shopCode}</span> is immutable after QR tags are generated.
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-[var(--card-border,#E6DDD0)] bg-[var(--card-bg,#FFFFFF)] p-1 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setTab("general")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 transition ${
              tab === "general"
                ? "bg-[var(--bg-sidebar,#0B1B3D)] text-white"
                : "text-[var(--muted)] hover:text-[var(--primary-text,#1C1917)]"
            }`}
          >
            <Settings className="h-3.5 w-3.5" />
            General Settings
          </button>
          <button
            type="button"
            onClick={() => setTab("theme")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 transition ${
              tab === "theme"
                ? "bg-[var(--bg-sidebar,#0B1B3D)] text-white"
                : "text-[var(--muted)] hover:text-[var(--primary-text,#1C1917)]"
            }`}
          >
            <Palette className="h-3.5 w-3.5" />
            Theme &amp; Appearance
          </button>
        </div>
      </div>

      {tab === "theme" ? (
        <ThemeSettingsPanel />
      ) : (
        <form onSubmit={save} className="max-w-2xl space-y-5">
          {msg && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
              <CheckCircle2 className="h-4 w-4" /> {msg}
            </div>
          )}
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700">
              {error}
            </div>
          )}

          <div className="rounded-2xl border border-[var(--card-border,#E6DDD0)] bg-[var(--card-bg,#FFFFFF)] p-5 space-y-3 text-xs">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="font-semibold">Boutique Name</label>
                <input value={name} onChange={(e) => setName(e.target.value)} className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--line)] px-3" />
              </div>
              <div>
                <label className="font-semibold">Phone</label>
                <input value={phone} onChange={(e) => setPhone(e.target.value)} className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--line)] px-3" />
              </div>
            </div>
            <div>
              <label className="font-semibold">Address</label>
              <input value={address} onChange={(e) => setAddress(e.target.value)} className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--line)] px-3" />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="font-semibold">Billing Mode</label>
                <select value={billingMode} onChange={(e) => setBillingMode(e.target.value as BillingMode)} className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--line)] bg-white px-3">
                  <option value="simple_receipt">Simple Receipt</option>
                  <option value="tax_invoice">GST Tax Invoice</option>
                </select>
              </div>
              <div>
                <label className="font-semibold">GSTIN</label>
                <input value={gstin} onChange={(e) => setGstin(e.target.value)} placeholder="36ABCDE1234F1Z5" className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--line)] px-3 font-mono" />
              </div>
            </div>
            <div className="flex flex-wrap gap-6 pt-2">
              <label className="inline-flex items-center gap-2 font-medium">
                <input type="checkbox" checked={showPublicPrices} onChange={(e) => setShowPublicPrices(e.target.checked)} />
                Show prices on public /q/ &amp; /v/ pages
              </label>
              <label className="inline-flex items-center gap-2 font-medium">
                <input type="checkbox" checked={isTaxInclusive} onChange={(e) => setIsTaxInclusive(e.target.checked)} />
                MRP includes GST
              </label>
            </div>
            <div className="pt-2">
              <label className="font-semibold">Reset 4-Digit Handover PIN (optional)</label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                value={newPin}
                onChange={(e) => setNewPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                placeholder="Leave blank to keep current PIN"
                className="mt-1 min-h-[42px] w-48 rounded-xl border border-[var(--line)] px-3 font-mono"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[var(--accent-action,#B45309)] px-5 text-xs font-bold text-white"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Save Settings
          </button>
        </form>
      )}
    </div>
  );
}
