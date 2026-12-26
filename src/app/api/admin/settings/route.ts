import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import { hashPin } from "@/lib/pin-hash";
import { invalidateInventoryCache } from "@/lib/cache";
import { safeDel } from "@/lib/redis";
import { recordAuditLog } from "@/lib/audit/logger";
import { mapRpcErrorToHttpStatus } from "@/lib/qr-tokens";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import {
  HEX_COLOR_RE,
  sanitizeAlertPrefs,
  sanitizeThemeColors,
  sanitizeTypography,
} from "@/lib/theme/presets";

const hexSchema = z
  .string()
  .trim()
  .regex(HEX_COLOR_RE, "Must be a valid 7-character HEX color (e.g. #0B1B3D)");

const typographySchema = z.object({
  font_scale: z.enum(["compact", "standard", "comfortable", "large"]),
  heading_font: z.enum(["editorial_serif", "modern_sans"]),
  ui_density: z.enum(["compact", "default", "spacious"]),
  tabular_nums: z.boolean(),
});

const alertPrefsSchema = z.object({
  voids: z.boolean(),
  returns: z.boolean(),
  high_discount: z.boolean(),
  pending_approvals: z.boolean(),
});

const patchSettingsSchema = z.object({
  shop_id: z.string().uuid().optional(),
  // Store Identity & Print
  name: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(24).optional().nullable(),
  address: z.string().trim().max(240).optional().nullable(),
  logo_url: z.string().trim().url().max(500).optional().nullable().or(z.literal("")),
  upi_id: z.string().trim().max(100).optional().nullable(),
  billing_mode: z.enum(["simple_receipt", "tax_invoice"]).optional(),
  is_tax_inclusive: z.boolean().optional(),
  gstin: z
    .string()
    .trim()
    .max(20)
    .regex(/^[0-9A-Za-z]{15}$/, "GSTIN must be 15 alphanumeric characters")
    .optional()
    .nullable()
    .or(z.literal("")),
  show_public_prices: z.boolean().optional(),
  qr_visibility_mode: z.enum(["public", "staff_only"]).optional(),
  qr_public_show_price: z.boolean().optional(),
  // Partial / Advance Payments & Thermal Print
  allow_partial_payments: z.boolean().optional(),
  partial_payment_min_pct: z.number().min(0).max(100).optional(),
  default_due_days: z.number().int().min(0).max(365).optional(),
  receipt_paper_width: z.enum(["58mm", "80mm", "a4"]).optional(),
  whatsapp_mode: z.enum(["wa_me", "cloud_api"]).optional(),
  whatsapp_auto_send_receipt: z.boolean().optional(),
  shop_state_code: z
    .string()
    .trim()
    .regex(/^\d{2}$/, "Shop state code must be 2 digits")
    .optional()
    .nullable()
    .or(z.literal("")),
  // Billing & Guardrails
  max_discount_pct: z.number().min(0).max(100).optional(),
  discount_pin_required: z.boolean().optional(),
  auto_unclip_on_checkout: z.boolean().optional(),
  receipt_footer: z.string().trim().max(400).optional().nullable(),
  whatsapp_template: z.string().trim().max(800).optional().nullable(),
  // QR & Inventory Rules
  low_qr_threshold: z.number().int().min(1).max(500).optional(),
  require_price_approval: z.boolean().optional(),
  require_salesperson_on_bill: z.boolean().optional(),
  default_qr_layout: z.enum(["50-up", "65-up", "96-up"]).optional(),
  // Notifications & Security
  max_cash_out_without_pin: z.number().min(0).max(1_000_000).optional(),
  auto_lock_minutes: z
    .number()
    .int()
    .refine((v) => [0, 5, 15, 30, 60].includes(v), {
      message: "auto_lock_minutes must be 0, 5, 15, 30, or 60",
    })
    .optional(),
  alert_prefs: alertPrefsSchema.optional(),
  new_staff_pin: z.string().regex(/^\d{4}$/).optional(),
  // Theme & Typography
  theme_palette_id: z.string().trim().min(1).max(60).optional(),
  theme_colors: z
    .object({
      bg_canvas: hexSchema,
      bg_sidebar: hexSchema,
      sidebar_active: hexSchema,
      sidebar_text: hexSchema,
      primary_text: hexSchema,
      accent_action: hexSchema,
      accent_alert: hexSchema,
      card_bg: hexSchema,
      card_border: hexSchema,
    })
    .optional(),
  theme_typography: typographySchema.optional(),
});

const SELECT_COLS =
  "id, shop_code, name, phone, address, logo_url, upi_id, billing_mode, is_tax_inclusive, gstin, shop_state_code, receipt_paper_width, allow_partial_payments, partial_payment_min_pct, default_due_days, max_cash_out_without_pin, show_public_prices, qr_visibility_mode, qr_public_show_price, max_discount_pct, discount_pin_required, auto_unclip_on_checkout, receipt_footer, whatsapp_template, low_qr_threshold, require_price_approval, require_salesperson_on_bill, default_qr_layout, auto_lock_minutes, alert_prefs, theme_palette_id, theme_colors, theme_typography, staff_pin_hash, next_tag_seq, next_batch_no, next_invoice_seq";

export async function GET(req: Request) {
  const shopId = new URL(req.url).searchParams.get("shop_id") || "";
  const guard = await requireStaffAccess(req, ["settings:shop_ops_edit", "settings:shop_edit"], {
    shopId: shopId || null,
  });
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const admin = createAdminSupabaseClient();
  const { data: shop, error } = await admin
    .from("shops")
    .select(SELECT_COLS)
    .eq("id", access.shopId)
    .single();

  if (error || !shop) {
    return NextResponse.json({ error: "Shop not found" }, { status: 404 });
  }

  const { staff_pin_hash, ...safeShop } = shop;
  return NextResponse.json({
    shop: {
      ...safeShop,
      theme_colors: sanitizeThemeColors(safeShop.theme_colors),
      theme_typography: sanitizeTypography(safeShop.theme_typography),
      alert_prefs: sanitizeAlertPrefs(safeShop.alert_prefs),
    },
    has_staff_pin: Boolean(staff_pin_hash),
    tags_printed: (shop.next_tag_seq ?? 1) > 1,
    role: access.role,
  });
}

export async function PATCH(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const requestedShopId =
      body && typeof body === "object" && typeof (body as { shop_id?: unknown }).shop_id === "string"
        ? (body as { shop_id: string }).shop_id
        : null;

    const guard = await requireStaffAccess(req, ["settings:shop_ops_edit", "settings:shop_edit"], {
      shopId: requestedShopId,
    });
    if (!guard.ok) return guard.response;

    const subCheck = await requireActiveSubscription(guard.access.shopId);
    if (!subCheck.ok) return subCheck.response;

    const parsed = patchSettingsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid settings", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const d = parsed.data;

    // Owner-only security, tax/billing identity & guardrail settings (AUD-03)
    const touchesOwnerOnly =
      d.new_staff_pin !== undefined ||
      d.max_discount_pct !== undefined ||
      d.discount_pin_required !== undefined ||
      d.require_price_approval !== undefined ||
      d.auto_lock_minutes !== undefined ||
      d.upi_id !== undefined ||
      d.gstin !== undefined ||
      d.billing_mode !== undefined ||
      d.allow_partial_payments !== undefined ||
      d.partial_payment_min_pct !== undefined ||
      d.default_due_days !== undefined ||
      d.max_cash_out_without_pin !== undefined ||
      d.whatsapp_mode !== undefined ||
      d.whatsapp_auto_send_receipt !== undefined ||
      d.qr_visibility_mode !== undefined ||
      d.qr_public_show_price !== undefined;
    if (touchesOwnerOnly && guard.access.role !== "owner") {
      return NextResponse.json(
        {
          error: {
            code: "OWNER_ONLY_SETTING",
            message:
              "Forbidden: Only the Shop Owner can modify UPI ID, GSTIN, billing mode, partial payment rules, handover PIN, discount caps, price approval rules, auto-lock timer, QR privacy, or WhatsApp settings.",
          },
        },
        { status: 403 }
      );
    }

    const updates: Record<string, unknown> = {};
    if (d.name !== undefined) updates.name = d.name;
    if (d.phone !== undefined) updates.phone = d.phone || null;
    if (d.address !== undefined) updates.address = d.address || null;
    if (d.logo_url !== undefined) updates.logo_url = d.logo_url || null;
    if (d.upi_id !== undefined) updates.upi_id = d.upi_id || null;
    if (d.billing_mode !== undefined) updates.billing_mode = d.billing_mode;
    if (d.is_tax_inclusive !== undefined) updates.is_tax_inclusive = d.is_tax_inclusive;
    if (d.gstin !== undefined) updates.gstin = d.gstin ? d.gstin.toUpperCase() : null;
    if (d.allow_partial_payments !== undefined) updates.allow_partial_payments = d.allow_partial_payments;
    if (d.partial_payment_min_pct !== undefined) updates.partial_payment_min_pct = d.partial_payment_min_pct;
    if (d.default_due_days !== undefined) updates.default_due_days = d.default_due_days;
    if (d.max_cash_out_without_pin !== undefined) updates.max_cash_out_without_pin = d.max_cash_out_without_pin;
    if (d.receipt_paper_width !== undefined) updates.receipt_paper_width = d.receipt_paper_width;
    if (d.whatsapp_mode !== undefined) updates.whatsapp_mode = d.whatsapp_mode;
    if (d.whatsapp_auto_send_receipt !== undefined) {
      updates.whatsapp_auto_send_receipt = d.whatsapp_auto_send_receipt;
    }
    if (d.shop_state_code !== undefined) updates.shop_state_code = d.shop_state_code || null;
    if (d.show_public_prices !== undefined) updates.show_public_prices = d.show_public_prices;
    if (d.qr_visibility_mode !== undefined) updates.qr_visibility_mode = d.qr_visibility_mode;
    if (d.qr_public_show_price !== undefined) {
      updates.qr_public_show_price = d.qr_public_show_price;
      updates.show_public_prices = d.qr_public_show_price;
    }
    if (d.max_discount_pct !== undefined) updates.max_discount_pct = d.max_discount_pct;
    if (d.discount_pin_required !== undefined) updates.discount_pin_required = d.discount_pin_required;
    if (d.auto_unclip_on_checkout !== undefined) updates.auto_unclip_on_checkout = d.auto_unclip_on_checkout;
    if (d.receipt_footer !== undefined) updates.receipt_footer = d.receipt_footer || null;
    if (d.whatsapp_template !== undefined) updates.whatsapp_template = d.whatsapp_template || null;
    if (d.low_qr_threshold !== undefined) updates.low_qr_threshold = d.low_qr_threshold;
    if (d.require_price_approval !== undefined) updates.require_price_approval = d.require_price_approval;
    if (d.require_salesperson_on_bill !== undefined) updates.require_salesperson_on_bill = d.require_salesperson_on_bill;
    if (d.default_qr_layout !== undefined) updates.default_qr_layout = d.default_qr_layout;
    if (d.auto_lock_minutes !== undefined) updates.auto_lock_minutes = d.auto_lock_minutes;
    if (d.alert_prefs !== undefined) updates.alert_prefs = sanitizeAlertPrefs(d.alert_prefs);
    if (d.theme_palette_id !== undefined) updates.theme_palette_id = d.theme_palette_id;
    if (d.theme_colors !== undefined) updates.theme_colors = sanitizeThemeColors(d.theme_colors);
    if (d.theme_typography !== undefined) updates.theme_typography = sanitizeTypography(d.theme_typography);
    if (d.new_staff_pin) {
      updates.staff_pin_hash = hashPin(d.new_staff_pin);
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: "No settings fields provided" }, { status: 400 });
    }

    const admin = createAdminSupabaseClient();
    const { data, error } = await admin
      .from("shops")
      .update(updates)
      .eq("id", guard.access.shopId)
      .select(SELECT_COLS)
      .single();

    if (error || !data) {
      const mapped = mapRpcErrorToHttpStatus(error?.message || "Update failed");
      return NextResponse.json({ error: mapped.error }, { status: mapped.status });
    }

    const { staff_pin_hash: _pinHash, ...safeShop } = data;
    const safeUpdates: Record<string, unknown> = { ...updates };
    if ("staff_pin_hash" in safeUpdates) {
      delete safeUpdates.staff_pin_hash;
      safeUpdates.staff_pin_changed = true;
    }

    const shopId = guard.access.shop.id;
    const shopCode = guard.access.shop.shop_code.toUpperCase();

    await Promise.all([
      invalidateInventoryCache({ shopId, shopCode }),
      safeDel(`shop:theme:${shopId}`),
      safeDel(`shop:theme:code:${shopCode}`),
      safeDel(`shop:policy:${shopId}`),
      safeDel(`shop:meta:${shopId}`),
      recordAuditLog({
        shopId: guard.access.shopId,
        branchId: guard.access.branchId,
        actorUserId: guard.access.user.id,
        actorRole: guard.access.role,
        action: "settings_updated",
        entityType: "shop_settings",
        entityId: guard.access.shopId,
        displayCode: shopCode,
        after: safeUpdates,
        summary: d.new_staff_pin
          ? "Shop settings updated (handover PIN rotated)"
          : "Shop settings updated",
      }),
    ]);

    return NextResponse.json({
      shop: {
        ...safeShop,
        theme_colors: sanitizeThemeColors(safeShop.theme_colors),
        theme_typography: sanitizeTypography(safeShop.theme_typography),
        alert_prefs: sanitizeAlertPrefs(safeShop.alert_prefs),
      },
      has_staff_pin: Boolean(_pinHash),
    });
  } catch (err) {
    console.error("PATCH /api/admin/settings error:", err);
    return NextResponse.json({ error: "Failed to update settings" }, { status: 500 });
  }
}
