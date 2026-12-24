"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Loader2,
  Save,
  CheckCircle2,
  AlertCircle,
  Palette,
  Store,
  ReceiptIndianRupee,
  QrCode,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { apiFetch, ApiError, extractApiError } from "@/lib/api/client";
import { useStaffSession } from "@/hooks/useStaffSession";
import { RouteGuard } from "@/components/rbac/RouteGuard";
import { useShopTheme } from "@/components/theme/ThemeProvider";
import { ThemeSettingsPanel } from "@/components/theme/ThemeSettingsPanel";
import { DEFAULT_ALERT_PREFS, type ShopAlertPrefs } from "@/lib/theme/presets";
import type { BillingMode } from "@/types/database";

type SettingsTab = "theme" | "identity" | "billing" | "qr" | "security";

interface ShopSettingsDto {
  id: string;
  shop_code: string;
  name: string;
  phone: string | null;
  address: string | null;
  logo_url: string | null;
  upi_id: string | null;
  billing_mode: BillingMode;
  is_tax_inclusive?: boolean;
  gstin: string | null;
  show_public_prices: boolean;
  max_discount_pct?: number;
  discount_pin_required?: boolean;
  auto_unclip_on_checkout?: boolean;
  receipt_footer?: string | null;
  whatsapp_template?: string | null;
  low_qr_threshold?: number;
  require_price_approval?: boolean;
  require_salesperson_on_bill?: boolean;
  default_qr_layout?: "50-up" | "65-up" | "96-up";
  auto_lock_minutes?: number;
  alert_prefs?: ShopAlertPrefs;
}

const TABS: Array<{ id: SettingsTab; label: string; icon: typeof Palette }> = [
  { id: "theme", label: "Theme & Typography", icon: Palette },
  { id: "identity", label: "Store Identity & Print", icon: Store },
  { id: "billing", label: "Billing & Guardrails", icon: ReceiptIndianRupee },
  { id: "qr", label: "QR & Inventory Rules", icon: QrCode },
  { id: "security", label: "Notifications & Security", icon: ShieldCheck },
];

export default function AdminSettingsPage() {
  return (
    <RouteGuard requiredPermission={["settings:shop_ops_edit", "settings:shop_edit"]}>
      <AdminSettingsInner />
    </RouteGuard>
  );
}

function AdminSettingsInner() {
  const { user, role } = useStaffSession();
  const isOwner = role === "owner";
  const { refreshTheme } = useShopTheme();
  const [tab, setTab] = useState<SettingsTab>("theme");

  // Store Identity & Print
  const [name, setName] = useState("");
  const [shopCode, setShopCode] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [logoUrl, setLogoUrl] = useState("");
  const [upiId, setUpiId] = useState("");
  const [gstin, setGstin] = useState("");
  const [billingMode, setBillingMode] = useState<BillingMode>("simple_receipt");
  const [showPublicPrices, setShowPublicPrices] = useState(true);
  const [isTaxInclusive, setIsTaxInclusive] = useState(true);

  // Billing & Guardrails
  const [maxDiscountPct, setMaxDiscountPct] = useState("10");
  const [discountPinRequired, setDiscountPinRequired] = useState(true);
  const [autoUnclipOnCheckout, setAutoUnclipOnCheckout] = useState(true);
  const [receiptFooter, setReceiptFooter] = useState("");
  const [whatsappTemplate, setWhatsappTemplate] = useState("");

  // QR & Inventory Rules
  const [lowQrThreshold, setLowQrThreshold] = useState("20");
  const [requirePriceApproval, setRequirePriceApproval] = useState(true);
  const [requireSalespersonOnBill, setRequireSalespersonOnBill] = useState(false);
  const [defaultQrLayout, setDefaultQrLayout] = useState<"50-up" | "65-up" | "96-up">("65-up");

  // Notifications & Security
  const [autoLockMinutes, setAutoLockMinutes] = useState("15");
  const [alertPrefs, setAlertPrefs] = useState<ShopAlertPrefs>({ ...DEFAULT_ALERT_PREFS });
  const [newPin, setNewPin] = useState("");

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user?.shopId) return;
    setLoading(true);
    try {
      const d = await apiFetch<{ shop: ShopSettingsDto }>(
        `/api/admin/settings?shop_id=${encodeURIComponent(user.shopId)}`
      );
      const s = d.shop;
      setName(s.name);
      setShopCode(s.shop_code);
      setPhone(s.phone ?? "");
      setAddress(s.address ?? "");
      setLogoUrl(s.logo_url ?? "");
      setUpiId(s.upi_id ?? "");
      setGstin(s.gstin ?? "");
      setBillingMode(s.billing_mode);
      setShowPublicPrices(s.show_public_prices);
      setIsTaxInclusive(Boolean(s.is_tax_inclusive ?? true));
      setMaxDiscountPct(String(s.max_discount_pct ?? 10));
      setDiscountPinRequired(Boolean(s.discount_pin_required ?? true));
      setAutoUnclipOnCheckout(Boolean(s.auto_unclip_on_checkout ?? true));
      setReceiptFooter(s.receipt_footer ?? "");
      setWhatsappTemplate(s.whatsapp_template ?? "");
      setLowQrThreshold(String(s.low_qr_threshold ?? 20));
      setRequirePriceApproval(Boolean(s.require_price_approval ?? true));
      setRequireSalespersonOnBill(Boolean(s.require_salesperson_on_bill ?? false));
      setDefaultQrLayout(s.default_qr_layout ?? "65-up");
      setAutoLockMinutes(String(s.auto_lock_minutes ?? 15));
      setAlertPrefs({ ...DEFAULT_ALERT_PREFS, ...(s.alert_prefs ?? {}) });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load shop settings");
    } finally {
      setLoading(false);
    }
  }, [user?.shopId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleLogoUpload(file: File | null) {
    if (!file) return;
    setUploadingLogo(true);
    setError(null);
    setMsg(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/media/upload", {
        method: "POST",
        body: fd,
      });
      const json = (await res.json().catch(() => null)) as { url?: string; error?: unknown } | null;
      if (!res.ok || !json?.url) {
        const parsedErr = extractApiError(json, "Logo upload failed (use WebP or JPEG)");
        setError(parsedErr.message);
        return;
      }
      setLogoUrl(json.url);
      setMsg("Logo uploaded — click Save Settings to apply.");
    } catch {
      setError("Logo upload failed.");
    } finally {
      setUploadingLogo(false);
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!user?.shopId) return;

    const discountNum = Number(maxDiscountPct);
    if (!Number.isFinite(discountNum) || discountNum < 0 || discountNum > 100) {
      setError("Max discount % must be between 0 and 100.");
      return;
    }
    const thresholdNum = Number(lowQrThreshold);
    if (!Number.isInteger(thresholdNum) || thresholdNum < 1 || thresholdNum > 500) {
      setError("Low QR tag threshold must be a whole number between 1 and 500.");
      return;
    }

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
          logo_url: logoUrl || null,
          show_public_prices: showPublicPrices,
          is_tax_inclusive: isTaxInclusive,
          auto_unclip_on_checkout: autoUnclipOnCheckout,
          receipt_footer: receiptFooter || null,
          whatsapp_template: whatsappTemplate || null,
          low_qr_threshold: thresholdNum,
          require_salesperson_on_bill: requireSalespersonOnBill,
          default_qr_layout: defaultQrLayout,
          alert_prefs: alertPrefs,
          ...(isOwner
            ? {
                upi_id: upiId || null,
                gstin: gstin || null,
                billing_mode: billingMode,
                max_discount_pct: discountNum,
                discount_pin_required: discountPinRequired,
                require_price_approval: requirePriceApproval,
                auto_lock_minutes: Number(autoLockMinutes),
                ...(newPin.length === 4 ? { new_staff_pin: newPin } : {}),
              }
            : {}),
        }),
      });
      setNewPin("");
      setMsg("Settings saved & synced across all staff devices.");
      void refreshTheme();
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
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="space-y-3">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-[var(--primary-text,#0B1B3D)]">
            Shop Settings Suite
          </h1>
          <p className="text-xs text-[var(--muted)]">
            Shop prefix <span className="font-mono font-bold">{shopCode}</span> is immutable after QR tags are printed.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5 rounded-2xl border border-[var(--card-border,#E6DDD0)] bg-[var(--card-bg,#FFFFFF)] p-1.5 text-xs font-semibold">
          {TABS.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id);
                  setMsg(null);
                  setError(null);
                }}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 py-2 transition ${
                  active
                    ? "bg-[var(--bg-sidebar,#0B1B3D)] text-white shadow-sm"
                    : "text-[var(--muted)] hover:text-[var(--primary-text,#0B1B3D)]"
                }`}
              >
                <t.icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {tab === "theme" ? (
        <ThemeSettingsPanel />
      ) : (
        <form onSubmit={save} className="max-w-3xl space-y-5">
          {msg && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
              <CheckCircle2 className="h-4 w-4 shrink-0" /> {msg}
            </div>
          )}
          {error && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700">
              <AlertCircle className="h-4 w-4 shrink-0" /> {error}
            </div>
          )}

          {tab === "identity" && (
            <div className="rounded-2xl border border-[var(--card-border,#E6DDD0)] bg-[var(--card-bg,#FFFFFF)] p-5 space-y-4 text-xs">
              <h2 className="text-sm font-bold text-[var(--primary-text)]">Store Identity &amp; Print</h2>

              <div className="flex flex-wrap items-center gap-4">
                <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-2xl border border-[var(--card-border)] bg-[var(--bg-canvas)]">
                  {logoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={logoUrl} alt="Shop Logo" className="h-full w-full object-cover" />
                  ) : (
                    <Store className="h-6 w-6 text-[var(--muted)]" />
                  )}
                </div>
                <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-xl border border-[var(--card-border)] bg-white px-3.5 text-xs font-semibold hover:bg-neutral-50">
                  {uploadingLogo ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                  {uploadingLogo ? "Uploading..." : "Upload Logo (WebP / JPEG)"}
                  <input
                    type="file"
                    accept="image/webp,image/jpeg"
                    className="hidden"
                    onChange={(e) => void handleLogoUpload(e.target.files?.[0] ?? null)}
                  />
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="font-semibold">Boutique Name</label>
                  <input value={name} onChange={(e) => setName(e.target.value)} className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--card-border)] bg-white px-3" />
                </div>
                <div>
                  <label className="font-semibold">Contact Phone</label>
                  <input value={phone} onChange={(e) => setPhone(e.target.value)} className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--card-border)] bg-white px-3" />
                </div>
              </div>

              <div>
                <label className="font-semibold">Address</label>
                <input value={address} onChange={(e) => setAddress(e.target.value)} className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--card-border)] bg-white px-3" />
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="font-semibold">
                    Billing Mode
                    {!isOwner && <span className="ml-1.5 text-[10px] font-medium text-[#78716C]">(Owner only)</span>}
                  </label>
                  <select
                    disabled={!isOwner}
                    value={billingMode}
                    onChange={(e) => setBillingMode(e.target.value as BillingMode)}
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--card-border)] bg-white px-3 disabled:bg-neutral-100 disabled:opacity-70"
                  >
                    <option value="simple_receipt">Simple Receipt</option>
                    <option value="tax_invoice">GST Tax Invoice</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold">
                    GSTIN (15 chars)
                    {!isOwner && <span className="ml-1.5 text-[10px] font-medium text-[#78716C]">(Owner only)</span>}
                  </label>
                  <input
                    disabled={!isOwner}
                    value={gstin}
                    onChange={(e) => setGstin(e.target.value.toUpperCase())}
                    placeholder="36ABCDE1234F1Z5"
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--card-border)] bg-white px-3 font-mono disabled:bg-neutral-100 disabled:opacity-70"
                  />
                </div>
                <div>
                  <label className="font-semibold">
                    UPI ID
                    {!isOwner && <span className="ml-1.5 text-[10px] font-medium text-[#78716C]">(Owner only)</span>}
                  </label>
                  <input
                    disabled={!isOwner}
                    value={upiId}
                    onChange={(e) => setUpiId(e.target.value)}
                    placeholder="varnam@okicici"
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--card-border)] bg-white px-3 font-mono disabled:bg-neutral-100 disabled:opacity-70"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-6 pt-1">
                <label className="inline-flex items-center gap-2 font-medium">
                  <input type="checkbox" checked={showPublicPrices} onChange={(e) => setShowPublicPrices(e.target.checked)} />
                  Show prices on public /q/ &amp; /v/ pages
                </label>
                <label className="inline-flex items-center gap-2 font-medium">
                  <input type="checkbox" checked={isTaxInclusive} onChange={(e) => setIsTaxInclusive(e.target.checked)} />
                  MRP includes GST
                </label>
              </div>
            </div>
          )}

          {tab === "billing" && (
            <div className="rounded-2xl border border-[var(--card-border,#E6DDD0)] bg-[var(--card-bg,#FFFFFF)] p-5 space-y-4 text-xs">
              <h2 className="text-sm font-bold text-[var(--primary-text)]">Billing &amp; Guardrails</h2>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="font-semibold">
                    Cash Manager Max Discount (%)
                    {!isOwner && <span className="ml-1.5 text-[10px] font-medium text-[#78716C]">(Owner only)</span>}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="0.5"
                    disabled={!isOwner}
                    value={maxDiscountPct}
                    onChange={(e) => setMaxDiscountPct(e.target.value)}
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--card-border)] bg-white px-3 font-mono disabled:bg-neutral-100 disabled:opacity-70"
                  />
                  <p className="mt-1 text-[10px] text-[var(--muted)]">Allowed range: 0% to 100%.</p>
                </div>
              </div>

              <div className="space-y-2.5">
                <label className={`flex items-center gap-2 font-medium ${!isOwner ? "opacity-60" : ""}`}>
                  <input type="checkbox" disabled={!isOwner} checked={discountPinRequired} onChange={(e) => setDiscountPinRequired(e.target.checked)} />
                  Require Owner/Admin PIN above max discount % or on voids
                  {!isOwner && <span className="text-[10px] text-[#78716C]">(Owner only)</span>}
                </label>
                <label className="flex items-center gap-2 font-medium">
                  <input type="checkbox" checked={autoUnclipOnCheckout} onChange={(e) => setAutoUnclipOnCheckout(e.target.checked)} />
                  Auto-prompt unclip modal immediately after checkout
                </label>
                <label className="flex items-center gap-2 font-medium">
                  <input type="checkbox" checked={requireSalespersonOnBill} onChange={(e) => setRequireSalespersonOnBill(e.target.checked)} />
                  Require Salesperson selection before completing bill
                </label>
              </div>

              <div>
                <label className="font-semibold">Receipt Footer Note</label>
                <textarea
                  rows={2}
                  value={receiptFooter}
                  onChange={(e) => setReceiptFooter(e.target.value)}
                  placeholder="Thank you for shopping at Varnam! Exchanges within 7 days with tag."
                  className="mt-1 w-full rounded-xl border border-[var(--card-border)] bg-white p-3"
                />
              </div>

              <div>
                <label className="font-semibold">WhatsApp Receipt Message Template</label>
                <textarea
                  rows={3}
                  value={whatsappTemplate}
                  onChange={(e) => setWhatsappTemplate(e.target.value)}
                  placeholder="Hi {name}, thank you for your purchase ({txn_id}) of {total}. View receipt: {url}"
                  className="mt-1 w-full rounded-xl border border-[var(--card-border)] bg-white p-3 font-mono text-[11px]"
                />
              </div>
            </div>
          )}

          {tab === "qr" && (
            <div className="rounded-2xl border border-[var(--card-border,#E6DDD0)] bg-[var(--card-bg,#FFFFFF)] p-5 space-y-4 text-xs">
              <h2 className="text-sm font-bold text-[var(--primary-text)]">QR &amp; Inventory Rules</h2>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="font-semibold">Low Free-Tag Alert Threshold</label>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={lowQrThreshold}
                    onChange={(e) => setLowQrThreshold(e.target.value)}
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--card-border)] bg-white px-3 font-mono"
                  />
                  <p className="mt-1 text-[10px] text-[var(--muted)]">Alert Owner when free QR tags drop below this count (1–500).</p>
                </div>

                <div>
                  <label className="font-semibold">Default A4 Sticker Layout</label>
                  <select
                    value={defaultQrLayout}
                    onChange={(e) => setDefaultQrLayout(e.target.value as "50-up" | "65-up" | "96-up")}
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--card-border)] bg-white px-3 font-mono"
                  >
                    <option value="50-up">50-up (Large Hang-Tags)</option>
                    <option value="65-up">65-up (Standard Boutique)</option>
                    <option value="96-up">96-up (Compact Mini Stickers)</option>
                  </select>
                </div>
              </div>

              <label className={`flex items-center gap-2 font-medium ${!isOwner ? "opacity-60" : ""}`}>
                <input type="checkbox" disabled={!isOwner} checked={requirePriceApproval} onChange={(e) => setRequirePriceApproval(e.target.checked)} />
                Require Admin/Owner approval stamp on Salesperson price edits
                {!isOwner && <span className="text-[10px] text-[#78716C]">(Owner only)</span>}
              </label>

              <div className="rounded-xl border border-[var(--card-border)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-[11px]">
                Tag Prefix: <span className="font-mono font-bold">{shopCode}-0001</span> (locked once tags are generated)
              </div>
            </div>
          )}

          {tab === "security" && (
            <div className="rounded-2xl border border-[var(--card-border,#E6DDD0)] bg-[var(--card-bg,#FFFFFF)] p-5 space-y-4 text-xs">
              <h2 className="text-sm font-bold text-[var(--primary-text)]">Notifications &amp; Security</h2>

              <div>
                <label className="font-semibold">
                  Counter Tablet Auto-Lock Timer
                  {!isOwner && <span className="ml-1.5 text-[10px] font-medium text-[#78716C]">(Owner only)</span>}
                </label>
                <select
                  disabled={!isOwner}
                  value={autoLockMinutes}
                  onChange={(e) => setAutoLockMinutes(e.target.value)}
                  className="mt-1 min-h-[42px] w-full max-w-60 rounded-xl border border-[var(--card-border)] bg-white px-3 disabled:bg-neutral-100 disabled:opacity-70"
                >
                  <option value="0">Off (Never auto-lock)</option>
                  <option value="5">After 5 minutes idle</option>
                  <option value="15">After 15 minutes idle</option>
                  <option value="30">After 30 minutes idle</option>
                  <option value="60">After 60 minutes idle</option>
                </select>
              </div>

              <div className="space-y-2 pt-1">
                <p className="font-semibold">Owner Alert Toggles</p>
                {(
                  [
                    ["voids", "Invoice Voids"],
                    ["returns", "Bill Returns & Refunds"],
                    ["high_discount", "High Discount Overrides"],
                    ["pending_approvals", "Pending Price / Recruit Approvals"],
                  ] as Array<[keyof ShopAlertPrefs, string]>
                ).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      checked={alertPrefs[key]}
                      onChange={(e) =>
                        setAlertPrefs((prev) => ({ ...prev, [key]: e.target.checked }))
                      }
                    />
                    {label}
                  </label>
                ))}
              </div>

              {isOwner && (
                <div className="pt-2 border-t border-[var(--card-border)]">
                  <label className="font-semibold">Reset 4-Digit Handover PIN (optional)</label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    value={newPin}
                    onChange={(e) => setNewPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                    placeholder="Leave blank to keep current PIN"
                    className="mt-1 min-h-[42px] w-full max-w-56 rounded-xl border border-[var(--card-border)] bg-white px-3 font-mono"
                  />
                </div>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[var(--accent-action,#D97706)] px-6 text-xs font-bold text-white shadow-sm disabled:opacity-60"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Save Settings
          </button>
        </form>
      )}
    </div>
  );
}
