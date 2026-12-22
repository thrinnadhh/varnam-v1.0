import { NextResponse } from "next/server";
import { getStaffContext } from "@/lib/auth";
import { updateSettingsSchema } from "@/lib/validators";
import { hashStaffPin } from "@/lib/qr-tokens";

export async function GET(req: Request) {
  const auth = await getStaffContext(req);
  if (!auth.ok) return auth.response;

  const { data: shop, error } = await auth.supabase
    .from("shops")
    .select(
      "id, shop_code, name, phone, address, billing_mode, gstin, show_public_prices, next_tag_seq, next_batch_no, next_invoice_seq, staff_pin_hash"
    )
    .eq("id", auth.ctx.shopId)
    .single();

  if (error || !shop) {
    return NextResponse.json({ error: "Shop not found" }, { status: 404 });
  }

  const { staff_pin_hash, ...safeShop } = shop;
  return NextResponse.json({
    shop: safeShop,
    has_pin: Boolean(staff_pin_hash),
    tags_printed: (shop.next_tag_seq ?? 1) > 1,
    role: auth.ctx.role,
  });
}

export async function PATCH(req: Request) {
  const auth = await getStaffContext(req, ["settings:shop_ops_edit", "settings:shop_edit"]);
  if (!auth.ok) return auth.response;

  const body = await req.json();
  const parsed = updateSettingsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid settings", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const updates: Record<string, unknown> = {};
  if (parsed.data.name !== undefined) updates.name = parsed.data.name;
  if (parsed.data.phone !== undefined) updates.phone = parsed.data.phone;
  if (parsed.data.address !== undefined) updates.address = parsed.data.address;
  if (parsed.data.billing_mode !== undefined) updates.billing_mode = parsed.data.billing_mode;
  if (parsed.data.gstin !== undefined) updates.gstin = parsed.data.gstin;
  if (parsed.data.show_public_prices !== undefined) {
    updates.show_public_prices = parsed.data.show_public_prices;
  }
  if (parsed.data.new_staff_pin) {
    updates.staff_pin_hash = hashStaffPin(parsed.data.new_staff_pin);
  }

  const { data, error } = await auth.supabase
    .from("shops")
    .update(updates)
    .eq("id", auth.ctx.shopId)
    .select(
      "id, shop_code, name, phone, address, billing_mode, gstin, show_public_prices, next_tag_seq, next_batch_no, next_invoice_seq"
    )
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ shop: data });
}
