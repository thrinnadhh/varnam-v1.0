import { NextResponse } from "next/server";
import { getStaffContext } from "@/lib/auth";
import { formatTagCode, parseScannedQrInput } from "@/lib/qr-tokens";
import { stripCostFields } from "@/lib/rbac/permissions";

/**
 * GET /api/qr/lookup?q=<shortToken|tagCode|numericSuffix>
 * Returns tag info plus bound dress_item/variant/group details for staff workflows.
 * Strips cost_price / margin / profit completely unless role has `pricing:view_cost`.
 */
export async function GET(req: Request) {
  const auth = await getStaffContext(req);
  if (!auth.ok) return auth.response;

  const url = new URL(req.url);
  const rawQuery = (url.searchParams.get("q") || "").trim();
  if (!rawQuery) {
    return NextResponse.json({ error: "Missing query param 'q'" }, { status: 400 });
  }

  const parsed = parseScannedQrInput(rawQuery);
  let tagQuery = auth.supabase
    .from("qr_tags")
    .select("id, shop_id, tag_code, short_token, batch_no, status")
    .eq("shop_id", auth.ctx.shopId);

  if (parsed.type === "token") {
    tagQuery = tagQuery.eq("short_token", parsed.value);
  } else if (parsed.type === "tag_code") {
    tagQuery = tagQuery.eq("tag_code", parsed.value);
  } else {
    tagQuery = tagQuery.eq("tag_code", formatTagCode(auth.ctx.shopCode, Number(parsed.value)));
  }

  const { data: tag, error: tagErr } = await tagQuery.maybeSingle();
  if (tagErr) {
    return NextResponse.json({ error: tagErr.message }, { status: 400 });
  }
  if (!tag) {
    return NextResponse.json({ error: `No tag found matching "${rawQuery}"` }, { status: 404 });
  }

  const { data: item } = await auth.supabase
    .from("dress_items")
    .select(
      "id, size_code, shelf_note, status, variant_id, sold_at, design_variants(id, group_id, color_label, image_urls, retail_price, cost_price, hsn_code, tax_rate, fabric_override, approval_status, dress_groups!group_id(id, group_code, title, fabric_note))"
    )
    .eq("active_qr_tag_id", tag.id)
    .maybeSingle();

  return NextResponse.json(stripCostFields({ tag, item: item ?? null }, auth.ctx.role));
}
