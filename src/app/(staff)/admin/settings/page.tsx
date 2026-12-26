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
import { WhatsAppSettingsCard } from "@/components/admin/WhatsAppSettingsCard";
import { QrPrivacySettingsCard } from "@/components/admin/QrPrivacySettingsCard";
import { optimizeImageForUpload } from "@/lib/media/optimize-image";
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
  receipt_paper_width?: "58mm" | "80mm" | "a4";
  shop_state_code?: string | null;
  allow_partial_payments?: boolean;
  partial_payment_min_pct?: number;
  default_due_days?: number;
  max_cash_out_without_pin?: number;
  whatsapp_template?: string | null;
  low_qr_threshold?: number;
  require_price_approval?: boolean;
  require_salesperson_on_bill?: boolean;
  default_qr_layout?: "50-up" | "65-up" | "96-up";
  auto_lock_minutes?: number;
  alert_prefs?: ShopAlertPrefs;
}

const GST_STATE_CODES: Array<[string, string]> = [
  ["01", "01 - Jammu & Kashmir"],
  ["02", "02 - Himachal Pradesh"],
  ["03", "03 - Punjab"],
  ["04", "04 - Chandigarh"],
  ["05", "05 - Uttarakhand"],
  ["06", "06 - Haryana"],
  ["07", "07 - Delhi"],
  ["08", "08 - Rajasthan"],
  ["09", "09 - Uttar Pradesh"],
  ["10", "10 - Bihar"],
  ["11", "11 - Sikkim"],
  ["12", "12 - Arunachal Pradesh"],
  ["13", "13 - Nagaland"],
  ["14", "14 - Manipur"],
  ["15", "15 - Mizoram"],
  ["16", "16 - Tripura"],
  ["17", "17 - Meghalaya"],
  ["18", "18 - Assam"],
  ["19", "19 - West Bengal"],
  ["20", "20 - Jharkhand"],
  ["21", "21 - Odisha"],
  ["22", "22 - Chhattisgarh"],
  ["23", "23 - Madhya Pradesh"],
  ["24", "24 - Gujarat"],
  ["26", "26 - Dadra & Nagar Haveli and Daman & Diu"],
  ["27", "27 - Maharashtra"],
  ["29", "29 - Karnataka"],
  ["30", "30 - Goa"],
  ["31", "31 - Lakshadweep"],
  ["32", "32 - Kerala"],
  ["33", "33 - Tamil Nadu"],
  ["34", "34 - Puducherry"],
  ["35", "35 - Andaman & Nicobar Islands"],
  ["36", "36 - Telangana"],
  ["37", "37 - Andhra Pradesh"],
  ["38", "38 - Ladakh"],
];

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
  const [receiptPaperWidth, setReceiptPaperWidth] = useState<"58mm" | "80mm" | "a4">("80mm");
  const [shopStateCode, setShopStateCode] = useState("");
  const [allowPartialPayments, setAllowPartialPayments] = useState(false);
  const [partialPaymentMinPct, setPartialPaymentMinPct] = useState("0");
  const [defaultDueDays, setDefaultDueDays] = useState("7");
  const [maxCashOutWithoutPin, setMaxCashOutWithoutPin] = useState("1000");
  const [whatsappTemplate, setWhatsappTemplate] = useState("");

  // Quick Counter Services manager
  const [services, setServices] = useState<Array<{
    id: string;
    name: string;
    default_price: number;
    hsn_code: string;
    gst_rate: number;
    is_active: boolean;
  }>>([]);
  const [newSvcName, setNewSvcName] = useState("");
  const [newSvcPrice, setNewSvcPrice] = useState("");
  const [newSvcHsn, setNewSvcHsn] = useState("998822");
  const [newSvcGst, setNewSvcGst] = useState("5");
  const [savingSvc, setSavingSvc] = useState(false);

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
      setReceiptPaperWidth(s.receipt_paper_width ?? "80mm");
      setShopStateCode(s.shop_state_code ?? "");
      setAllowPartialPayments(Boolean(s.allow_partial_payments ?? false));
      setPartialPaymentMinPct(String(s.partial_payment_min_pct ?? 0));
      setDefaultDueDays(String(s.default_due_days ?? 7));
      setMaxCashOutWithoutPin(String(s.max_cash_out_without_pin ?? 1000));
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

  const loadServices = useCallback(async () => {
    try {
      const res = await fetch("/api/billing/services", { cache: "no-store" });
      if (res.ok) {
        const d = (await res.json()) as { services?: typeof services };
        setServices(d.services ?? []);
      }
    } catch {
      // non-fatal until backend route is live
    }
  }, []);

  useEffect(() => {
    void load();
    void loadServices();
  }, [load, loadServices]);

  async function addQuickService() {
    const price = Number(newSvcPrice || 0);
    if (!newSvcName.trim() || !Number.isFinite(price) || price < 0) return;
    setSavingSvc(true);
    setError(null);
    setMsg(null);
    try {
      const res = await fetch("/api/billing/services", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newSvcName.trim(),
          default_price: price,
          hsn_code: newSvcHsn.trim() || "998822",
          gst_rate: Number(newSvcGst || 5),
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(extractApiError(body, "Failed to add quick service").message);
        return;
      }
      setNewSvcName("");
      setNewSvcPrice("");
      setMsg("Quick counter service added.");
      await loadServices();
    } catch {
      setError("Network error while adding quick service");
    } finally {
      setSavingSvc(false);
    }
  }

  async function toggleQuickService(svc: { id: string; is_active: boolean }) {
    setError(null);
    try {
      const res = await fetch("/api/billing/services", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: svc.id, is_active: !svc.is_active }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(extractApiError(body, "Failed to update quick service").message);
        return;
      }
      await loadServices();
    } catch {
      setError("Network error while updating quick service");
    }
  }

  async function handleLogoUpload(file: File | null) {
    if (!file) return;
    setUploadingLogo(true);
    setError(null);
    setMsg(null);
    try {
      const optimized = await optimizeImageForUpload(file);
      const fd = new FormData();
      fd.append("file", optimized.file);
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
    const minPctNum = Number(partialPaymentMinPct);
    if (isOwner && (!Number.isFinite(minPctNum) || minPctNum < 0 || minPctNum > 100)) {
      setError("Minimum advance % must be between 0 and 100.");
      return;
    }
    const dueDaysNum = Number(defaultDueDays);
    if (isOwner && (!Number.isInteger(dueDaysNum) || dueDaysNum < 1 || dueDaysNum > 90)) {
      setError("Default due window must be a whole number between 1 and 90 days.");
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
          receipt_paper_width: receiptPaperWidth,
          shop_state_code: shopStateCode || null,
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
                allow_partial_payments: allowPartialPayments,
                partial_payment_min_pct: minPctNum,
                default_due_days: dueDaysNum,
                max_cash_out_without_pin: Math.max(0, Number(maxCashOutWithoutPin || 0)),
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

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="font-semibold">Receipt Printer Format</label>
                  <select
                    value={receiptPaperWidth}
                    onChange={(e) => setReceiptPaperWidth(e.target.value as "58mm" | "80mm" | "a4")}
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--card-border)] bg-white px-3"
                  >
                    <option value="58mm">58mm Thermal</option>
                    <option value="80mm">80mm Thermal</option>
                    <option value="a4">A4 Standard</option>
                  </select>
                </div>
                <div>
                  <label className="font-semibold">Shop State Code (GST)</label>
                  <select
                    value={shopStateCode}
                    onChange={(e) => setShopStateCode(e.target.value)}
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--card-border)] bg-white px-3 font-mono"
                  >
                    <option value="">— Select State Code —</option>
                    {GST_STATE_CODES.map(([code, label]) => (
                      <option key={code} value={code}>
                        {label}
                      </option>
                    ))}
                  </select>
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
                <div>
                  <label className="font-semibold">
                    Max Cash-Out Without Owner PIN (₹)
                    {!isOwner && <span className="ml-1.5 text-[10px] font-medium text-[#78716C]">(Owner only)</span>}
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="50"
                    disabled={!isOwner}
                    value={maxCashOutWithoutPin}
                    onChange={(e) => setMaxCashOutWithoutPin(e.target.value)}
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--card-border)] bg-white px-3 font-mono disabled:bg-neutral-100 disabled:opacity-70"
                  />
                  <p className="mt-1 text-[10px] text-[var(--muted)]">
                    Cash drawer withdrawals above this amount require Owner PIN.
                  </p>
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

              <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-[#1C1917]">
                      Partial / Advance Payments
                    </h3>
                    <p className="text-[11px] text-[#78716C]">
                      Allow customers to pay an advance now and settle the balance later.
                    </p>
                  </div>
                  <span className="rounded-full border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-900">
                    Owner Only
                  </span>
                </div>

                <label className={`flex items-center gap-2 font-semibold ${!isOwner ? "opacity-60" : ""}`}>
                  <input
                    type="checkbox"
                    disabled={!isOwner}
                    checked={allowPartialPayments}
                    onChange={(e) => setAllowPartialPayments(e.target.checked)}
                  />
                  Allow Partial / Advance Payments
                </label>

                {allowPartialPayments && (
                  <div className="grid gap-3 sm:grid-cols-2 pt-1">
                    <div>
                      <label className="font-semibold">Minimum Advance (%)</label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step="1"
                        disabled={!isOwner}
                        value={partialPaymentMinPct}
                        onChange={(e) => setPartialPaymentMinPct(e.target.value)}
                        className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--card-border)] bg-white px-3 font-mono disabled:bg-neutral-100 disabled:opacity-70"
                      />
                      <p className="mt-1 text-[10px] text-[var(--muted)]">
                        0–100%. Customers must pay at least this % upfront.
                      </p>
                    </div>
                    <div>
                      <label className="font-semibold">Default Due Window (Days)</label>
                      <input
                        type="number"
                        min={1}
                        max={90}
                        step="1"
                        disabled={!isOwner}
                        value={defaultDueDays}
                        onChange={(e) => setDefaultDueDays(e.target.value)}
                        className="mt-1 min-h-[42px] w-full rounded-xl border border-[var(--card-border)] bg-white px-3 font-mono disabled:bg-neutral-100 disabled:opacity-70"
                      />
                      <p className="mt-1 text-[10px] text-[var(--muted)]">
                        Default balance due date at checkout (1–90 days).
                      </p>
                    </div>
                  </div>
                )}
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

              <div className="rounded-xl border border-[var(--card-border)] bg-[var(--bg-canvas)] p-4 space-y-3">
                <div>
                  <h3 className="text-xs font-bold text-[var(--primary-text)]">
                    Quick Counter Services (Falls, Pico, Alteration)
                  </h3>
                  <p className="text-[11px] text-[var(--muted)]">
                    One-tap service add-on chips shown at the counter billing desk.
                  </p>
                </div>

                <div className="grid gap-2 sm:grid-cols-5">
                  <input
                    type="text"
                    value={newSvcName}
                    onChange={(e) => setNewSvcName(e.target.value)}
                    placeholder="Service name (e.g. Falls & Pico)"
                    className="min-h-[38px] rounded-xl border border-[var(--card-border)] bg-white px-3 sm:col-span-2"
                  />
                  <input
                    type="number"
                    min="0"
                    value={newSvcPrice}
                    onChange={(e) => setNewSvcPrice(e.target.value)}
                    placeholder="₹ Price"
                    className="min-h-[38px] rounded-xl border border-[var(--card-border)] bg-white px-3"
                  />
                  <input
                    type="text"
                    value={newSvcHsn}
                    onChange={(e) => setNewSvcHsn(e.target.value)}
                    placeholder="HSN (998822)"
                    className="min-h-[38px] rounded-xl border border-[var(--card-border)] bg-white px-3 font-mono"
                  />
                  <button
                    type="button"
                    disabled={savingSvc || !newSvcName.trim()}
                    onClick={() => void addQuickService()}
                    className="min-h-[38px] rounded-xl bg-[var(--bg-sidebar,#0B1B3D)] px-3 text-xs font-semibold text-white disabled:opacity-50"
                  >
                    {savingSvc ? "Adding..." : "+ Add"}
                  </button>
                </div>

                {services.length === 0 ? (
                  <p className="text-[11px] text-[var(--muted)]">No quick counter services configured yet.</p>
                ) : (
                  <div className="space-y-1.5">
                    {services.map((svc) => (
                      <div
                        key={svc.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-[var(--card-border)] bg-white px-3 py-2"
                      >
                        <div className="min-w-0">
                          <span className={`font-semibold ${svc.is_active ? "text-[var(--primary-text)]" : "text-[var(--muted)] line-through"}`}>
                            {svc.name}
                          </span>
                          <span className="ml-2 font-mono text-[10px] text-[var(--muted)]">
                            ₹{svc.default_price} · HSN {svc.hsn_code} · GST {svc.gst_rate}%
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => void toggleQuickService(svc)}
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                            svc.is_active
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-neutral-200 text-neutral-700"
                          }`}
                        >
                          {svc.is_active ? "Active" : "Paused"}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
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
      <QrPrivacySettingsCard isOwner={isOwner} />
      <WhatsAppSettingsCard isOwner={isOwner} />
    </div>
  );
}
