import { NextResponse } from "next/server";
import { getStaffContext } from "@/lib/auth";
import { updateItemStaffSchema } from "@/lib/validators";
import { hasPermission, stripCostFields } from "@/lib/rbac/permissions";

export async function GET(
  req: Request,
  context: { params: Promise<{ itemId: string }> }
) {
  const auth = await getStaffContext(req);
  if (!auth.ok) return auth.response;

  const { itemId } = await context.params;
  const { data: item, error } = await auth.supabase
    .from("dress_items")
    .select(
      "id, size_code, shelf_note, status, sold_at, active_qr_tag_id, variant_id, qr_tags(id, tag_code, short_token, status), design_variants(id, group_id, color_label, retail_price, cost_price, hsn_code, tax_rate, fabric_override, origin_group_id)"
    )
    .eq("id", itemId)
    .eq("shop_id", auth.ctx.shopId)
    .maybeSingle();

  if (error || !item) {
    return NextResponse.json({ error: "Item not found" }, { status: 404 });
  }

  const { data: groups } = await auth.supabase
    .from("dress_groups")
    .select("id, group_code, title")
    .eq("shop_id", auth.ctx.shopId)
    .order("created_at", { ascending: false });

  return NextResponse.json(stripCostFields({ item, groups: groups ?? [] }, auth.ctx.role));
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ itemId: string }> }
) {
  const auth = await getStaffContext(req, [
    "inventory:edit_shelf",
    "pricing:edit_sale",
    "pricing:view_cost",
  ]);
  if (!auth.ok) return auth.response;

  const { itemId } = await context.params;
  const body = await req.json();
  const parsed = updateItemStaffSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid update payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { data: item, error: itemErr } = await auth.supabase
    .from("dress_items")
    .select("id, variant_id")
    .eq("id", itemId)
    .eq("shop_id", auth.ctx.shopId)
    .maybeSingle();

  if (itemErr || !item) {
    return NextResponse.json({ error: "Item not found" }, { status: 404 });
  }

  if (parsed.data.shelf_note !== undefined) {
    const { error } = await auth.supabase
      .from("dress_items")
      .update({ shelf_note: parsed.data.shelf_note })
      .eq("id", itemId)
      .eq("shop_id", auth.ctx.shopId);
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  }

  const variantUpdates: Record<string, unknown> = {};
  if (parsed.data.retail_price !== undefined) {
    if (!hasPermission(auth.ctx.role, "pricing:edit_sale")) {
      return NextResponse.json(
        { error: "Forbidden: Missing permission (pricing:edit_sale)." },
        { status: 403 }
      );
    }
    variantUpdates.retail_price = parsed.data.retail_price;
  }
  if (parsed.data.cost_price !== undefined) {
    if (!hasPermission(auth.ctx.role, "pricing:view_cost")) {
      return NextResponse.json(
        { error: "Forbidden: Missing permission (pricing:view_cost)." },
        { status: 403 }
      );
    }
    variantUpdates.cost_price = parsed.data.cost_price;
  }

  if (Object.keys(variantUpdates).length > 0) {
    const { error } = await auth.supabase
      .from("design_variants")
      .update(variantUpdates)
      .eq("id", item.variant_id)
      .eq("shop_id", auth.ctx.shopId);
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ ok: true });
}
