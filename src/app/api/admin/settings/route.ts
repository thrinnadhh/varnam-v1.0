import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { hashPin } from "@/lib/pin-hash";
import { invalidateInventoryCache } from "@/lib/cache";
import { recordAuditLog } from "@/lib/audit/logger";
import { mapRpcErrorToHttpStatus } from "@/lib/qr-tokens";

const patchSettingsSchema = z.object({
  shop_id: z.string().uuid(),
  name: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(24).optional().nullable(),
  address: z.string().trim().max(240).optional().nullable(),
  billing_mode: z.enum(["simple_receipt", "tax_invoice"]).optional(),
  is_tax_inclusive: z.boolean().optional(),
  gstin: z.string().trim().max(20).optional().nullable(),
  show_public_prices: z.boolean().optional(),
  new_staff_pin: z.string().regex(/^\d{4}$/).optional(),
});

export async function GET(req: Request) {
  const shopId = new URL(req.url).searchParams.get("shop_id") || "";
  const guard = await requireStaffAccess(req, ["settings:shop_ops_edit", "settings:shop_edit"], {
    shopId: shopId || null,
  });
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const { data: shop, error } = await access.supabase
    .from("shops")
    .select(
      "id, shop_code, name, phone, address, billing_mode, is_tax_inclusive, gstin, show_public_prices, max_discount_pct, staff_pin_hash, next_tag_seq, next_batch_no, next_invoice_seq"
    )
    .eq("id", access.shopId)
    .single();

  if (error || !shop) {
    return NextResponse.json({ error: "Shop not found" }, { status: 404 });
  }

  const { staff_pin_hash, ...safeShop } = shop;
  return NextResponse.json({
    shop: safeShop,
    has_staff_pin: Boolean(staff_pin_hash),
    tags_printed: (shop.next_tag_seq ?? 1) > 1,
    role: access.role,
  });
}

export async function PATCH(req: Request) {
  try {
    const body = await req.json();
    const parsed = patchSettingsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid settings", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const guard = await requireStaffAccess(req, ["settings:shop_ops_edit", "settings:shop_edit"], {
      shopId: parsed.data.shop_id,
    });
    if (!guard.ok) return guard.response;

    const updates: Record<string, unknown> = {};
    if (parsed.data.name !== undefined) updates.name = parsed.data.name;
    if (parsed.data.phone !== undefined) updates.phone = parsed.data.phone;
    if (parsed.data.address !== undefined) updates.address = parsed.data.address;
    if (parsed.data.billing_mode !== undefined) updates.billing_mode = parsed.data.billing_mode;
    if (parsed.data.is_tax_inclusive !== undefined) {
      updates.is_tax_inclusive = parsed.data.is_tax_inclusive;
    }
    if (parsed.data.gstin !== undefined) updates.gstin = parsed.data.gstin;
    if (parsed.data.show_public_prices !== undefined) {
      updates.show_public_prices = parsed.data.show_public_prices;
    }
    if (parsed.data.new_staff_pin) {
      updates.staff_pin_hash = hashPin(parsed.data.new_staff_pin);
    }

    const { data, error } = await guard.access.supabase
      .from("shops")
      .update(updates)
      .eq("id", guard.access.shopId)
      .select(
        "id, shop_code, name, phone, address, billing_mode, is_tax_inclusive, gstin, show_public_prices, max_discount_pct, next_tag_seq, next_batch_no, next_invoice_seq"
      )
      .single();

    if (error) {
      const mapped = mapRpcErrorToHttpStatus(error.message);
      return NextResponse.json({ error: mapped.error }, { status: mapped.status });
    }

    const safeUpdates: Record<string, unknown> = { ...updates };
    if ("staff_pin_hash" in safeUpdates) {
      delete safeUpdates.staff_pin_hash;
      safeUpdates.staff_pin_changed = true;
    }

    await Promise.all([
      invalidateInventoryCache({
        shopId: guard.access.shop.id,
        shopCode: guard.access.shop.shop_code,
      }),
      recordAuditLog({
        shopId: guard.access.shopId,
        branchId: guard.access.branchId,
        actorUserId: guard.access.user.id,
        actorRole: guard.access.role,
        action: "settings_updated",
        entityType: "shop_settings",
        entityId: guard.access.shopId,
        after: safeUpdates,
        summary: parsed.data.new_staff_pin
          ? "Shop settings updated (handover PIN rotated)"
          : "Shop settings updated",
      }),
    ]);

    return NextResponse.json({ shop: data });
  } catch (err) {
    console.error("PATCH /api/admin/settings error:", err);
    return NextResponse.json({ error: "Failed to update settings" }, { status: 500 });
  }
}
