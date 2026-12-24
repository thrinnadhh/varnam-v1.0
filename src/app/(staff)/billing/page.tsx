"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  QrCode,
  Plus,
  Trash2,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Printer,
  Share2,
  RotateCcw,
  BarChart3,
  ReceiptIndianRupee,
  Tag,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import { formatInr, round2 } from "@/lib/billing-math";
import { extractApiError } from "@/lib/api/client";
import { useToast } from "@/components/layout/ToastProvider";
import { CashflowPanel } from "@/components/billing/CashflowPanel";
import { ReturnsBillsPanel } from "@/components/billing/ReturnsBillsPanel";
import { PostBillUnclipModal } from "@/components/billing/PostBillUnclipModal";
import { RouteGuard } from "@/components/rbac/RouteGuard";
import { useStaffSession } from "@/hooks/useStaffSession";

interface CartLine {
  id: string;
  dress_item_id: string | null;
  tag_code: string | null;
  description: string;
  material: string | null;
  size_code: string | null;
  thumbnail_url: string | null;
  qty: number;
  unit_price: number;
  tax_rate: number;
  approval_status?: string;
}

interface PendingTag {
  id: string;
  tag_code: string;
  short_token: string;
}

type CounterTab = "desk" | "cashflow" | "returns" | "unclips";
type PayMode = "upi" | "cash" | "upi_cash";

function BillingPageContent() {
  const { pushToast } = useToast();
  const { user } = useStaffSession();
  const scanInputRef = useRef<HTMLInputElement>(null);

  const [tab, setTab] = useState<CounterTab>("desk");
  const [returnsJumpQuery, setReturnsJumpQuery] = useState("");

  // Live Counter Bar stats
  const [todayCash, setTodayCash] = useState(0);
  const [todayUpi, setTodayUpi] = useState(0);
  const [pendingUnclips, setPendingUnclips] = useState<PendingTag[]>([]);

  // Cart & Scan
  const [scanInput, setScanInput] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [addonDesc, setAddonDesc] = useState("");
  const [addonPrice, setAddonPrice] = useState("");

  // Customer Capture & Salesperson Attribution
  const [isWalkIn, setIsWalkIn] = useState(false);
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [customerGstin, setCustomerGstin] = useState("");
  const [customerNotes, setCustomerNotes] = useState("");
  const [salespersonId, setSalespersonId] = useState("");
  const [salespersons, setSalespersons] = useState<Array<{ user_id: string; name: string; staff_code: string | null }>>([]);
  const [returningInfo, setReturningInfo] = useState<{ total_visits: number; total_spent: number; store_credit_balance: number } | null>(null);
  const [applyStoreCredit, setApplyStoreCredit] = useState(false);
  const idempotencyKeyRef = useRef<string>(
    typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `idem-${Date.now()}`
  );
  const [showMoreCustomer, setShowMoreCustomer] = useState(false);

  // Discount, Coupon & Payment Mode
  const [discountType, setDiscountType] = useState<"flat" | "percent">("flat");
  const [discountValue, setDiscountValue] = useState("0");
  const [discountPin, setDiscountPin] = useState("");
  const [couponInput, setCouponInput] = useState("");
  const [appliedCoupon, setAppliedCoupon] = useState<{
    code: string;
    calculated_discount: number;
    allow_stacking: boolean;
  } | null>(null);
  const [couponErr, setCouponErr] = useState<string | null>(null);
  const [payMode, setPayMode] = useState<PayMode>("upi");
  const [upiInput, setUpiInput] = useState("");
  const [cashInput, setCashInput] = useState("");
  const [cashTendered, setCashTendered] = useState("");
  const [unclipImmediately, setUnclipImmediately] = useState(true);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [soldJump, setSoldJump] = useState<{ txnId: string } | null>(null);

  const [completedBill, setCompletedBill] = useState<{
    transaction_id: string;
    invoice_number: string;
    receipt_url: string;
    grand_total: number;
    pending_tags: Array<{ tag_id: string; tag_code: string }>;
  } | null>(null);
  const [showUnclipModal, setShowUnclipModal] = useState(false);

  const subtotal = round2(cart.reduce((s, l) => s + l.unit_price * l.qty, 0));
  const rawDiscVal = Math.max(0, Number(discountValue || 0));
  const manualDiscAllowed = !appliedCoupon || appliedCoupon.allow_stacking;
  const manualDiscountAmount = manualDiscAllowed
    ? discountType === "percent"
      ? round2(subtotal * (Math.min(100, rawDiscVal) / 100))
      : round2(Math.min(subtotal, rawDiscVal))
    : 0;
  const couponDiscountAmount = appliedCoupon
    ? round2(Math.min(subtotal - manualDiscountAmount, appliedCoupon.calculated_discount))
    : 0;
  const discountAmount = round2(manualDiscountAmount + couponDiscountAmount);
  const grandTotal = round2(Math.max(0, subtotal - discountAmount));

  async function applyCoupon() {
    const code = couponInput.trim().toUpperCase();
    if (!code) return;
    setCouponErr(null);
    const res = await fetch("/api/billing/coupons/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, subtotal }),
    });
    const d = (await res.json()) as {
      valid?: boolean;
      code?: string;
      calculated_discount?: number;
      allow_stacking?: boolean;
      reason?: string;
    };
    if (!res.ok || !d.valid || !d.code) {
      setAppliedCoupon(null);
      setCouponErr(d.reason || "Invalid coupon code");
      return;
    }
    setAppliedCoupon({
      code: d.code,
      calculated_discount: Number(d.calculated_discount ?? 0),
      allow_stacking: Boolean(d.allow_stacking),
    });
    if (!d.allow_stacking) setDiscountValue("0");
    pushToast(`Coupon ${d.code} applied!`);
  }

  // Keep split amounts synced cleanly
  useEffect(() => {
    if (payMode === "upi_cash") {
      const u = Number(upiInput);
      const c = Number(cashInput);
      if (!Number.isFinite(u) && !Number.isFinite(c)) {
        setUpiInput(grandTotal > 0 ? String(grandTotal) : "");
        setCashInput("0");
      }
    }
  }, [payMode, grandTotal, upiInput, cashInput]);

  const loadCounterPulse = useCallback(async () => {
    try {
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
      const [cfRes, poolRes] = await Promise.all([
        fetch(`/api/billing/cashflow?period=custom&from=${today}&to=${today}`, { cache: "no-store" }),
        fetch("/api/qr/pool?status=pending_unclip", { cache: "no-store" }),
      ]);
      if (cfRes.ok) {
        const cf = (await cfRes.json()) as { summary?: { net_cash?: number; net_upi?: number } };
        setTodayCash(Number(cf.summary?.net_cash ?? 0));
        setTodayUpi(Number(cf.summary?.net_upi ?? 0));
      }
      if (poolRes.ok) {
        const pool = (await poolRes.json()) as {
          tags?: Array<{ id: string; tag_code: string; display_code?: string; short_token: string }>;
        };
        setPendingUnclips(
          (pool.tags ?? []).map((t) => ({
            id: t.id,
            tag_code: t.display_code || t.tag_code,
            short_token: t.short_token,
          }))
        );
      }
    } catch {
      // non-fatal
    }
  }, []);

  useEffect(() => {
    void loadCounterPulse();
    fetch("/api/billing/salespersons", { cache: "no-store" })
      .then(async (r) => (r.ok ? ((await r.json()) as { salespersons?: typeof salespersons }) : null))
      .then((d) => {
        if (d?.salespersons) setSalespersons(d.salespersons);
      })
      .catch(() => {});
  }, [loadCounterPulse]);

  // Autofill returning customer when 10 digits typed
  useEffect(() => {
    if (isWalkIn) {
      setReturningInfo(null);
      return;
    }
    const digits = customerPhone.replace(/\D/g, "");
    if (digits.length !== 10) {
      setReturningInfo(null);
      return;
    }
    let active = true;
    fetch(`/api/billing/customers/lookup?phone=${digits}`, { cache: "no-store" })
      .then(async (r) =>
        r.ok
          ? ((await r.json()) as {
              customer?: {
                name?: string;
                email?: string;
                gstin?: string;
                notes?: string;
                total_visits: number;
                total_spent: number;
                store_credit_balance?: number;
              } | null;
            })
          : null
      )
      .then((d) => {
        if (!active || !d?.customer) return;
        const c = d.customer;
        setReturningInfo({
          total_visits: c.total_visits,
          total_spent: Number(c.total_spent ?? 0),
          store_credit_balance: Number(c.store_credit_balance ?? 0),
        });
        if (Number(c.store_credit_balance ?? 0) <= 0) setApplyStoreCredit(false);
        if (c.name && !customerName) setCustomerName(c.name);
        if (c.email && !customerEmail) setCustomerEmail(c.email);
        if (c.gstin && !customerGstin) setCustomerGstin(c.gstin);
        if (c.notes && !customerNotes) setCustomerNotes(c.notes);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [customerPhone, isWalkIn]);

  async function addScannedTag(e: React.FormEvent) {
    e.preventDefault();
    const raw = scanInput.trim();
    if (!raw) return;
    setError(null);
    setSoldJump(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/billing/scan?code=${encodeURIComponent(raw)}`, { cache: "no-store" });
      const d = (await res.json()) as {
        error?: string;
        status?: string;
        transaction_id?: string;
        item?: {
          id: string;
          display_code: string;
          group_name: string;
          variant_name: string;
          material: string | null;
          size: string;
          retail_price: number;
          thumbnail_url: string | null;
          tax_rate: number;
          approval_status?: string;
        };
      };
      if (!res.ok || !d.item) {
        setError(d.error || "Tag lookup failed");
        if (d.status === "already_sold" && d.transaction_id) {
          setSoldJump({ txnId: d.transaction_id });
        }
        return;
      }
      const item = d.item;
      if (cart.some((c) => c.dress_item_id === item.id)) {
        setError(`Tag ${item.display_code} is already in the cart.`);
        return;
      }
      setCart((prev) => [
        ...prev,
        {
          id: item.id,
          dress_item_id: item.id,
          tag_code: item.display_code,
          description: `${item.group_name} · ${item.variant_name}`,
          material: item.material,
          size_code: item.size,
          thumbnail_url: item.thumbnail_url,
          qty: 1,
          unit_price: item.retail_price,
          tax_rate: item.tax_rate,
          approval_status: item.approval_status ?? "approved",
        },
      ]);
      setScanInput("");
      scanInputRef.current?.focus();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Scan failed");
    } finally {
      setBusy(false);
    }
  }

  function addCustomAddon() {
    if (!addonDesc.trim() || !addonPrice) return;
    const price = Number(addonPrice);
    if (!Number.isFinite(price) || price <= 0) return;
    setCart((prev) => [
      ...prev,
      {
        id: `addon-${Date.now()}`,
        dress_item_id: null,
        tag_code: null,
        description: addonDesc.trim(),
        material: "Service Add-on",
        size_code: null,
        thumbnail_url: null,
        qty: 1,
        unit_price: price,
        tax_rate: 0,
      },
    ]);
    setAddonDesc("");
    setAddonPrice("");
  }

  function handleSplitChange(which: "upi" | "cash", val: string) {
    const num = Number(val);
    if (which === "upi") {
      setUpiInput(val);
      if (Number.isFinite(num) && num >= 0 && num <= grandTotal) {
        setCashInput(String(round2(grandTotal - num)));
      }
    } else {
      setCashInput(val);
      if (Number.isFinite(num) && num >= 0 && num <= grandTotal) {
        setUpiInput(String(round2(grandTotal - num)));
      }
    }
  }

  const splitUpi = payMode === "upi_cash" ? round2(Number(upiInput || 0)) : payMode === "upi" ? grandTotal : 0;
  const splitCash = payMode === "upi_cash" ? round2(Number(cashInput || 0)) : payMode === "cash" ? grandTotal : 0;
  const splitRemaining = round2(grandTotal - (splitUpi + splitCash));
  const splitValid =
    payMode !== "upi_cash"
      ? grandTotal >= 0
      : splitUpi > 0 && splitCash > 0 && Math.abs(splitRemaining) <= 0.01;

  async function handleCheckout() {
    if (cart.length === 0 || !splitValid) return;
    setError(null);
    setBusy(true);
    try {
      const availCredit = returningInfo?.store_credit_balance ?? 0;
      const creditUsed = applyStoreCredit && !isWalkIn ? round2(Math.min(grandTotal, availCredit)) : 0;
      const remainingAfterCredit = round2(Math.max(0, grandTotal - creditUsed));

      const payments: Array<{ method: "upi" | "cash" | "store_credit"; amount: number }> = [];
      let effectivePayMode: "upi" | "cash" | "upi_cash" | "store_credit" = payMode;
      if (creditUsed > 0) {
        payments.push({ method: "store_credit", amount: creditUsed });
      }
      if (remainingAfterCredit > 0) {
        if (payMode === "upi") {
          payments.push({ method: "upi", amount: remainingAfterCredit });
        } else if (payMode === "cash") {
          payments.push({ method: "cash", amount: remainingAfterCredit });
        } else {
          const adjUpi = round2(Math.min(splitUpi, remainingAfterCredit));
          const adjCash = round2(Math.max(0, remainingAfterCredit - adjUpi));
          if (adjUpi > 0) payments.push({ method: "upi", amount: adjUpi });
          if (adjCash > 0) payments.push({ method: "cash", amount: adjCash });
          if (adjUpi > 0 && adjCash <= 0) effectivePayMode = "upi";
          else if (adjCash > 0 && adjUpi <= 0) effectivePayMode = "cash";
        }
      } else if (creditUsed > 0) {
        effectivePayMode = "store_credit";
      }

      const res = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          idempotency_key: idempotencyKeyRef.current,
          store_credit_amount: creditUsed,
          is_walk_in: isWalkIn,
          customer_phone: isWalkIn ? null : customerPhone.trim() || null,
          customer_name: isWalkIn ? null : customerName.trim() || null,
          customer_email: isWalkIn ? null : customerEmail.trim() || null,
          customer_gstin: isWalkIn ? null : customerGstin.trim() || null,
          customer_notes: isWalkIn ? null : customerNotes.trim() || null,
          discount_type: discountType,
          discount_value: rawDiscVal,
          discount_amount: manualDiscountAmount,
          discount_pin: manualDiscountAmount > 0 && /^\d{4}$/.test(discountPin) ? discountPin : undefined,
          coupon_code: appliedCoupon?.code ?? null,
          salesperson_id: salespersonId || null,
          payment_mode: effectivePayMode,
          unclip_immediately: unclipImmediately,
          items: cart.map((l) => ({
            dress_item_id: l.dress_item_id,
            description: l.description,
            size_code: l.size_code,
            qty: l.qty,
            unit_price: l.unit_price,
            discount_amount: 0,
            tax_rate: l.tax_rate,
          })),
          payments,
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        error?: unknown;
        transaction_id?: string;
        invoice_number?: string;
        receipt_url?: string;
        grand_total?: number;
        pending_unclip_tags?: Array<{ tag_id?: string; qr_tag_id?: string; tag_code: string }>;
      } | null;
      if (!res.ok || !json) {
        throw new Error(extractApiError(json, "Checkout failed").message);
      }

      // Rotate idempotency key only after checkout succeeds
      if (typeof crypto !== "undefined" && crypto.randomUUID) {
        idempotencyKeyRef.current = crypto.randomUUID();
      }
      setApplyStoreCredit(false);

      setCompletedBill({
        transaction_id: json.transaction_id || "",
        invoice_number: json.invoice_number || "",
        receipt_url: json.receipt_url || "",
        grand_total: Number(json.grand_total ?? 0),
        pending_tags: (json.pending_unclip_tags ?? []).map((t) => ({
          tag_id: t.tag_id || t.qr_tag_id || "",
          tag_code: t.tag_code,
        })),
      });
      pushToast(`Billed ${json.transaction_id}!`);
      setCart([]);
      setDiscountValue("0");
      setDiscountPin("");
      setAppliedCoupon(null);
      setCouponInput("");
      setCouponErr(null);
      setUpiInput("");
      setCashInput("");
      setCashTendered("");
      setCustomerPhone("");
      setCustomerName("");
      setCustomerEmail("");
      setCustomerGstin("");
      setCustomerNotes("");
      setSalespersonId("");
      setReturningInfo(null);
      void loadCounterPulse();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Checkout failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleUnclipSingle(tagId: string, tagCode: string) {
    try {
      const res = await fetch("/api/qr/unclip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ qr_tag_ids: [tagId] }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(extractApiError(body, `Failed to unclip tag ${tagCode}`).message);
        return;
      }
      pushToast(`Freed tag ${tagCode}`);
      void loadCounterPulse();
    } catch {
      setError(`Network error while unclipping tag ${tagCode}`);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      {/* Top Counter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E6DDD0] bg-white px-4 py-3">
        <div>
          <h1 className="font-serif text-xl font-bold text-[#1C1917]">Counter Billing Desk</h1>
          <p className="text-[11px] text-[#78716C]">{user?.shopCode || "VRN"} · Fast UPI / Cash / Split Settlement</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
          <span className="rounded-full border border-amber-200 bg-[#FFFBEB] px-3 py-1 font-semibold text-amber-950">
            Today Cash: {formatInr(todayCash)}
          </span>
          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 font-semibold text-emerald-950">
            Today UPI: {formatInr(todayUpi)}
          </span>
          <button
            type="button"
            onClick={() => setTab("unclips")}
            className="rounded-full border border-[#E6DDD0] bg-[#FAF7F2] px-3 py-1 font-semibold text-[#1C1917]"
          >
            Pending Unclip: {pendingUnclips.length}
          </button>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="inline-flex flex-wrap gap-1 rounded-2xl border border-[#E6DDD0] bg-white p-1">
        {(
          [
            ["desk", "Billing Desk", ReceiptIndianRupee],
            ["cashflow", "Cash Flow", BarChart3],
            ["returns", "Returns & Bills", RotateCcw],
            ["unclips", `Pending Unclips (${pendingUnclips.length})`, Tag],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
              tab === key ? "bg-[#1C1917] text-white" : "text-[#78716C] hover:text-[#1C1917]"
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {tab === "cashflow" && <CashflowPanel />}

      {tab === "returns" && <ReturnsBillsPanel key={returnsJumpQuery} initialQuery={returnsJumpQuery} />}

      {tab === "unclips" && (
        <div className="rounded-2xl border border-[#E6DDD0] bg-white p-5 space-y-3">
          <h2 className="font-serif text-lg font-bold text-[#1C1917]">Sold Tags Awaiting Physical Unclip</h2>
          {pendingUnclips.length === 0 ? (
            <p className="py-8 text-center text-xs text-[#78716C]">All sold tags are already unclipped and back in the Free pool.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {pendingUnclips.map((t) => (
                <div key={t.id} className="flex items-center justify-between rounded-xl border border-amber-200 bg-[#FFFBEB] px-3 py-2.5 text-xs">
                  <span className="font-mono font-bold text-amber-950">{t.tag_code}</span>
                  <button
                    type="button"
                    onClick={() => void handleUnclipSingle(t.id, t.tag_code)}
                    className="rounded-lg bg-[#1C1917] px-3 py-1 text-[11px] font-semibold text-white"
                  >
                    Unclip &amp; Free
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "desk" && (
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Left Column: Scan, Cart, Customer */}
          <div className="space-y-4 lg:col-span-7">
            {error && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
                <span className="flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0" /> {error}
                </span>
                {soldJump && (
                  <button
                    type="button"
                    onClick={() => {
                      setReturnsJumpQuery(soldJump.txnId);
                      setTab("returns");
                    }}
                    className="rounded-lg bg-[#1C1917] px-2.5 py-1 text-[11px] font-semibold text-white"
                  >
                    Return {soldJump.txnId}
                  </button>
                )}
              </div>
            )}

            {/* Scan / Enter Tag ID */}
            <form onSubmit={addScannedTag} className="flex gap-2 rounded-2xl border border-[#E6DDD0] bg-white p-3">
              <input
                ref={scanInputRef}
                autoFocus
                type="text"
                value={scanInput}
                onChange={(e) => setScanInput(e.target.value)}
                placeholder="Scan QR or type 4-digit ID, e.g. 12 or VRN-0012"
                className="min-h-[48px] flex-1 rounded-xl border border-[#E6DDD0] px-3 font-mono text-sm outline-none focus:border-[#B45309]"
              />
              <button
                type="submit"
                disabled={busy}
                className="inline-flex min-h-[48px] items-center gap-1.5 rounded-xl bg-[#1C1917] px-5 text-xs font-semibold text-white"
              >
                <QrCode className="h-4 w-4 text-amber-300" /> Add
              </button>
            </form>

            {/* Non-QR Add-on */}
            <div className="flex gap-2 rounded-2xl border border-[#E6DDD0] bg-white p-3">
              <input
                type="text"
                value={addonDesc}
                onChange={(e) => setAddonDesc(e.target.value)}
                placeholder="Service add-on (Falls / Pico / Alteration)"
                className="min-h-[40px] flex-1 rounded-xl border border-[#E6DDD0] px-3 text-xs"
              />
              <input
                type="number"
                min="1"
                value={addonPrice}
                onChange={(e) => setAddonPrice(e.target.value)}
                placeholder="₹"
                className="min-h-[40px] w-24 rounded-xl border border-[#E6DDD0] px-3 text-xs"
              />
              <button
                type="button"
                onClick={addCustomAddon}
                className="inline-flex min-h-[40px] items-center justify-center rounded-xl border border-[#E6DDD0] bg-[#FAF7F2] px-3"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>

            {/* Cart Items */}
            <div className="rounded-2xl border border-[#E6DDD0] bg-white p-4 space-y-2">
              <h2 className="text-xs font-bold uppercase tracking-wide text-[#78716C]">
                Cart ({cart.length})
              </h2>
              {cart.length === 0 ? (
                <p className="py-8 text-center text-xs text-[#78716C]">
                  Scan a QR hang-tag or enter its Tag ID above to start billing.
                </p>
              ) : (
                cart.map((line) => (
                  <div key={line.id} className="flex items-center gap-3 rounded-xl bg-[#FAF7F2] px-3 py-2.5 text-xs">
                    {line.thumbnail_url ? (
                      <img
                        src={line.thumbnail_url}
                        alt={line.description}
                        className="h-12 w-9 rounded-lg border border-[#E6DDD0] object-cover"
                      />
                    ) : (
                      <div className="flex h-12 w-9 items-center justify-center rounded-lg border border-[#E6DDD0] bg-[#F3EDE4] text-[10px] font-bold text-[#78716C]">
                        SVC
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold text-[#1C1917]">{line.description}</p>
                      <p className="font-mono text-[10px] text-[#78716C]">
                        {[line.tag_code, line.size_code ? `Size ${line.size_code}` : null, line.material]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      {line.dress_item_id && line.approval_status === "pending_approval" && (
                        <span className="mt-1 inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                          Pending Admin Price Approval
                        </span>
                      )}
                      {line.dress_item_id && line.approval_status === "approved" && (
                        <span className="mt-1 inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                          ✓ Admin Approved
                        </span>
                      )}
                    </div>
                    <span className="font-bold tabular-nums text-[#1C1917]">
                      {formatInr(line.unit_price * line.qty)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setCart((prev) => prev.filter((c) => c.id !== line.id))}
                      className="rounded-lg p-1.5 text-[#78716C] hover:bg-rose-50 hover:text-rose-700"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))
              )}
            </div>

            {/* Customer Capture */}
            <div className="rounded-2xl border border-[#E6DDD0] bg-white p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase tracking-wide text-[#78716C]">
                  Customer Details
                </h2>
                <button
                  type="button"
                  onClick={() => setIsWalkIn((v) => !v)}
                  className={`rounded-full border px-3 py-1 text-[11px] font-semibold ${
                    isWalkIn
                      ? "border-[#1C1917] bg-[#1C1917] text-white"
                      : "border-[#E6DDD0] bg-[#FAF7F2] text-[#1C1917]"
                  }`}
                >
                  {isWalkIn ? "✓ Walk-in Selected" : "Walk-in"}
                </button>
              </div>

              <label className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[#78716C] shrink-0">Assisted By</span>
                <select
                  value={salespersonId}
                  onChange={(e) => setSalespersonId(e.target.value)}
                  className="min-h-[38px] flex-1 max-w-[260px] rounded-xl border border-[#E6DDD0] bg-[#FAF7F2] px-2.5 text-xs"
                >
                  <option value="">— Select Salesperson (optional) —</option>
                  {salespersons.map((sp) => (
                    <option key={sp.user_id} value={sp.user_id}>
                      {sp.name} {sp.staff_code ? `(${sp.staff_code})` : ""}
                    </option>
                  ))}
                </select>
              </label>

              {!isWalkIn && (
                <>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="relative">
                      <input
                        type="tel"
                        value={customerPhone}
                        onChange={(e) => setCustomerPhone(e.target.value)}
                        placeholder="10-digit mobile number"
                        className="min-h-[42px] w-full rounded-xl border border-[#E6DDD0] px-3 text-xs outline-none focus:border-[#B45309]"
                      />
                      {returningInfo && (
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span className="inline-block rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 border border-emerald-200">
                            Returning · {returningInfo.total_visits} visits ({formatInr(returningInfo.total_spent)})
                          </span>
                          {returningInfo.store_credit_balance > 0 && (
                            <button
                              type="button"
                              onClick={() => setApplyStoreCredit((v) => !v)}
                              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold border transition ${
                                applyStoreCredit
                                  ? "bg-emerald-700 text-white border-emerald-700"
                                  : "bg-emerald-50 text-emerald-800 border-emerald-300"
                              }`}
                            >
                              Store Credit: {formatInr(returningInfo.store_credit_balance)}{" "}
                              {applyStoreCredit ? "· Applied ✓" : "· Apply Credit"}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    <input
                      type="text"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="Customer name (optional)"
                      className="min-h-[42px] rounded-xl border border-[#E6DDD0] px-3 text-xs outline-none focus:border-[#B45309]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowMoreCustomer((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#B45309]"
                  >
                    {showMoreCustomer ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    More Details (Email, GSTIN, Notes)
                  </button>
                  {showMoreCustomer && (
                    <div className="grid gap-2 sm:grid-cols-3">
                      <input
                        type="email"
                        value={customerEmail}
                        onChange={(e) => setCustomerEmail(e.target.value)}
                        placeholder="Email (optional)"
                        className="min-h-[38px] rounded-xl border border-[#E6DDD0] px-3 text-xs"
                      />
                      <input
                        type="text"
                        value={customerGstin}
                        onChange={(e) => setCustomerGstin(e.target.value)}
                        placeholder="GSTIN (optional)"
                        className="min-h-[38px] rounded-xl border border-[#E6DDD0] px-3 text-xs"
                      />
                      <input
                        type="text"
                        value={customerNotes}
                        onChange={(e) => setCustomerNotes(e.target.value)}
                        placeholder="Notes"
                        className="min-h-[38px] rounded-xl border border-[#E6DDD0] px-3 text-xs"
                      />
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Right Column: Live Paper Ticket & Payment Mode */}
          <div className="lg:col-span-5">
            <div className="rounded-3xl border border-[#E6DDD0] bg-white p-5 space-y-4 shadow-xs">
              <h2 className="font-serif text-lg font-bold text-[#1C1917]">Bill Summary</h2>

              <div className="space-y-2 text-xs tabular-nums">
                <div className="flex justify-between">
                  <span className="text-[#78716C]">Subtotal</span>
                  <span className="font-semibold">{formatInr(subtotal)}</span>
                </div>

                {/* Coupon Code */}
                <div className="space-y-1.5 pt-1">
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={couponInput}
                      onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                      placeholder="Coupon code (e.g. FESTIVE10)"
                      className="h-9 flex-1 rounded-lg border border-[#E6DDD0] px-2.5 font-mono text-xs uppercase"
                    />
                    <button
                      type="button"
                      onClick={() => void applyCoupon()}
                      className="h-9 rounded-lg bg-[#1C1917] px-3 text-[11px] font-semibold text-white"
                    >
                      Apply
                    </button>
                  </div>
                  {couponErr && <p className="text-[10px] text-rose-700">{couponErr}</p>}
                  {appliedCoupon && (
                    <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-900">
                      <span>
                        {appliedCoupon.code} · −{formatInr(couponDiscountAmount)} applied
                      </span>
                      <button
                        type="button"
                        onClick={() => setAppliedCoupon(null)}
                        className="text-[10px] underline"
                      >
                        Remove
                      </button>
                    </div>
                  )}
                </div>

                {/* End-of-Bill Discount */}
                <div className={`flex items-center justify-between gap-2 pt-1 ${!manualDiscAllowed ? "opacity-45 pointer-events-none" : ""}`}>
                  <div className="inline-flex rounded-lg border border-[#E6DDD0] bg-[#FAF7F2] p-0.5 text-[10px] font-bold">
                    <button
                      type="button"
                      onClick={() => setDiscountType("flat")}
                      className={`rounded px-2 py-1 ${discountType === "flat" ? "bg-[#1C1917] text-white" : "text-[#78716C]"}`}
                    >
                      ₹ Flat
                    </button>
                    <button
                      type="button"
                      onClick={() => setDiscountType("percent")}
                      className={`rounded px-2 py-1 ${discountType === "percent" ? "bg-[#1C1917] text-white" : "text-[#78716C]"}`}
                    >
                      % Off
                    </button>
                  </div>
                  <input
                    type="number"
                    min="0"
                    value={discountValue}
                    onChange={(e) => setDiscountValue(e.target.value)}
                    className="h-9 w-24 rounded-lg border border-[#E6DDD0] px-2 text-right font-mono text-xs"
                  />
                </div>

                {discountAmount > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>Discount</span>
                    <span>− {formatInr(discountAmount)}</span>
                  </div>
                )}

                {manualDiscountAmount > 0 && user?.role !== "owner" && (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px]">
                    <span className="font-semibold text-amber-900">
                      Manager PIN (if required)
                    </span>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      value={discountPin}
                      onChange={(e) => setDiscountPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                      placeholder="4-digit"
                      className="h-8 w-20 rounded-lg border border-amber-300 bg-white px-2 text-center font-mono text-xs tracking-widest"
                    />
                  </div>
                )}

                <div className="border-t border-dashed border-[#E6DDD0] pt-3 flex items-baseline justify-between">
                  <span className="text-sm font-bold text-[#1C1917]">Grand Total</span>
                  <span className="text-2xl font-bold text-[#1C1917]">{formatInr(grandTotal)}</span>
                </div>
              </div>

              {/* 3-Button Payment Mode Selector */}
              <div className="space-y-2.5 pt-2">
                <p className="text-[11px] font-bold uppercase tracking-wide text-[#78716C]">
                  Payment Mode
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ["upi", "UPI"],
                      ["cash", "Cash"],
                      ["upi_cash", "UPI + Cash"],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => {
                        setPayMode(mode);
                        if (mode === "upi_cash") {
                          setUpiInput(String(round2(grandTotal / 2)));
                          setCashInput(String(round2(grandTotal - round2(grandTotal / 2))));
                        }
                      }}
                      className={`min-h-[48px] rounded-xl border text-xs font-bold transition ${
                        payMode === mode
                          ? "border-[#1C1917] bg-[#1C1917] text-white"
                          : "border-[#E6DDD0] bg-[#FAF7F2] text-[#1C1917]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {payMode === "cash" && grandTotal > 0 && (
                  <div className="rounded-xl bg-[#FAF7F2] p-3 text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#78716C]">Cash Tendered (optional)</span>
                      <input
                        type="number"
                        value={cashTendered}
                        onChange={(e) => setCashTendered(e.target.value)}
                        placeholder={String(grandTotal)}
                        className="h-8 w-24 rounded-lg border border-[#E6DDD0] bg-white px-2 text-right font-mono"
                      />
                    </div>
                    {Number(cashTendered) > grandTotal && (
                      <div className="flex justify-between font-bold text-emerald-800">
                        <span>Change Due</span>
                        <span>{formatInr(Number(cashTendered) - grandTotal)}</span>
                      </div>
                    )}
                  </div>
                )}

                {payMode === "upi_cash" && (
                  <div className="space-y-2 rounded-xl border border-[#E6DDD0] bg-[#FAF7F2] p-3 text-xs">
                    <div className="grid grid-cols-2 gap-2">
                      <label className="space-y-1">
                        <span className="text-[11px] font-semibold text-emerald-900">UPI Amount (₹)</span>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={upiInput}
                          onChange={(e) => handleSplitChange("upi", e.target.value)}
                          className="min-h-[42px] w-full rounded-lg border border-emerald-200 bg-white px-2.5 font-mono font-bold"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[11px] font-semibold text-amber-900">Cash Amount (₹)</span>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={cashInput}
                          onChange={(e) => handleSplitChange("cash", e.target.value)}
                          className="min-h-[42px] w-full rounded-lg border border-amber-200 bg-white px-2.5 font-mono font-bold"
                        />
                      </label>
                    </div>
                    <p
                      className={`text-center font-mono text-[11px] font-semibold ${
                        splitValid ? "text-emerald-700" : "text-rose-700"
                      }`}
                    >
                      {splitValid
                        ? `✓ Balanced · ₹0.00 left`
                        : `Balance remaining: ${formatInr(splitRemaining)} (both must be > ₹0)`}
                    </p>
                  </div>
                )}
              </div>

              <label className="flex items-center gap-2 rounded-xl bg-[#FAF7F2] px-3 py-2 text-xs text-[#1C1917]">
                <input
                  type="checkbox"
                  checked={unclipImmediately}
                  onChange={(e) => setUnclipImmediately(e.target.checked)}
                  className="h-4 w-4 accent-[#B45309]"
                />
                Unclip physical QR tags immediately upon billing
              </label>

              <button
                type="button"
                disabled={busy || cart.length === 0 || !splitValid}
                onClick={() => void handleCheckout()}
                className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-[#B45309] text-sm font-bold text-white shadow-sm hover:opacity-95 disabled:opacity-50"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                Complete Bill · {formatInr(grandTotal)}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bill Completed Modal */}
      {completedBill && !showUnclipModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md space-y-4 rounded-3xl border border-[#E6DDD0] bg-white p-6 text-center shadow-xl">
            <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-600" />
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#78716C]">
                Bill Completed
              </p>
              <p className="mt-1 font-mono text-2xl font-bold text-[#1C1917]">
                {completedBill.transaction_id}
              </p>
              <p className="mt-1 text-sm font-bold text-[#B45309] tabular-nums">
                {formatInr(completedBill.grand_total)}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <Link
                href={completedBill.receipt_url}
                target="_blank"
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#1C1917] text-xs font-semibold text-white"
              >
                <Printer className="h-4 w-4" /> Print 80mm
              </Link>
              <a
                href={`https://wa.me/?text=${encodeURIComponent(
                  `Thank you for shopping at Varnam! Transaction ID: ${completedBill.transaction_id} · Total: ${formatInr(
                    completedBill.grand_total
                  )}. Receipt: ${typeof window !== "undefined" ? window.location.origin : ""}${completedBill.receipt_url}`
                )}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 text-xs font-semibold text-white"
              >
                <Share2 className="h-4 w-4" /> WhatsApp
              </a>
            </div>

            {completedBill.pending_tags.length > 0 && (
              <button
                type="button"
                onClick={() => setShowUnclipModal(true)}
                className="min-h-[42px] w-full rounded-xl border border-amber-300 bg-[#FFFBEB] text-xs font-semibold text-amber-900"
              >
                Unclip {completedBill.pending_tags.length} Pending QR Tag(s)
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setCompletedBill(null);
                scanInputRef.current?.focus();
              }}
              className="min-h-[42px] w-full rounded-xl border border-[#E6DDD0] text-xs font-semibold text-[#1C1917]"
            >
              New Bill
            </button>
          </div>
        </div>
      )}

      {showUnclipModal && completedBill && (
        <PostBillUnclipModal
          open={showUnclipModal}
          invoiceNumber={completedBill.transaction_id}
          receiptUrl={completedBill.receipt_url}
          pendingTags={completedBill.pending_tags}
          onClose={() => {
            setShowUnclipModal(false);
            setCompletedBill(null);
            void loadCounterPulse();
          }}
        />
      )}
    </div>
  );
}

export default function BillingPage() {
  return (
    <RouteGuard requiredPermission="billing:checkout">
      <BillingPageContent />
    </RouteGuard>
  );
}
