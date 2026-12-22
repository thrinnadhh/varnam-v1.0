import { NextResponse } from "next/server";
import { getStaffContext } from "@/lib/auth";
import { stripCostFields } from "@/lib/rbac/permissions";

export async function GET(
  req: Request,
  context: { params: Promise<{ groupId: string }> }
) {
  const auth = await getStaffContext(req, "inventory:graph_view");
  if (!auth.ok) return auth.response;

  const { groupId } = await context.params;

  const { data: group, error: grpErr } = await auth.supabase
    .from("dress_groups")
    .select("id, shop_id, group_code, title, category, fabric_note, base_price, created_at")
    .eq("id", groupId)
    .eq("shop_id", auth.ctx.shopId)
    .maybeSingle();

  if (grpErr || !group) {
    return NextResponse.json({ error: "Group not found" }, { status: 404 });
  }

  const [{ data: variants }, { data: events }, { data: allGroups }] = await Promise.all([
    auth.supabase
      .from("design_variants")
      .select(
        "id, group_id, origin_group_id, color_label, image_urls, retail_price, cost_price, fabric_override, hsn_code, tax_rate, created_at, dress_items(id, size_code, shelf_note, active_qr_tag_id, status, sold_at, qr_tags(id, tag_code, short_token, status))"
      )
      .eq("group_id", groupId)
      .eq("shop_id", auth.ctx.shopId)
      .order("created_at", { ascending: true }),
    auth.supabase
      .from("qr_tag_events")
      .select(
        "id, qr_tag_id, dress_item_id, variant_id, from_group_id, to_group_id, event_type, note, created_at"
      )
      .eq("shop_id", auth.ctx.shopId)
      .or(`from_group_id.eq.${groupId},to_group_id.eq.${groupId}`)
      .order("created_at", { ascending: false })
      .limit(100),
    auth.supabase
      .from("dress_groups")
      .select("id, group_code, title, fabric_note, base_price")
      .eq("shop_id", auth.ctx.shopId),
  ]);

  const groupLookup = new Map((allGroups ?? []).map((g) => [g.id, g]));

  const movedOutEvents = (events ?? []).filter(
    (e) => e.event_type === "moved_group" && e.from_group_id === groupId && e.to_group_id
  );

  const ghostMoves = movedOutEvents.map((ev) => {
    const dest = ev.to_group_id ? groupLookup.get(ev.to_group_id) : null;
    return {
      event_id: ev.id,
      variant_id: ev.variant_id,
      dress_item_id: ev.dress_item_id,
      to_group_id: ev.to_group_id,
      to_group_code: dest?.group_code ?? "MOVED",
      to_group_title: dest?.title ?? "Another Group",
      note: ev.note,
      created_at: ev.created_at,
    };
  });

  const enrichedVariants = (variants ?? []).map((v) => {
    const origin = v.origin_group_id ? groupLookup.get(v.origin_group_id) : null;
    return {
      ...v,
      retail_price: Number(v.retail_price),
      cost_price: v.cost_price !== null ? Number(v.cost_price) : null,
      origin_group_code:
        v.origin_group_id && v.origin_group_id !== groupId ? origin?.group_code ?? null : null,
    };
  });

  let availableCount = 0;
  let totalCount = 0;
  let pendingUnclipCount = 0;

  for (const v of enrichedVariants) {
    for (const it of (v.dress_items ?? []) as Array<{
      status: string;
      active_qr_tag_id: string | null;
    }>) {
      totalCount += 1;
      if (it.status === "available") availableCount += 1;
      if (it.status === "sold" && it.active_qr_tag_id) pendingUnclipCount += 1;
    }
  }

  return NextResponse.json(
    stripCostFields(
      {
        hub: {
          ...group,
          base_price: Number(group.base_price),
          available_count: availableCount,
          total_count: totalCount,
          pending_unclip_count: pendingUnclipCount,
          derived_status: availableCount > 0 ? "active" : totalCount > 0 ? "completed" : "empty",
        },
        variants: enrichedVariants,
        ghost_moves: ghostMoves,
        events: events ?? [],
        other_groups: (allGroups ?? []).filter((g) => g.id !== groupId),
      },
      auth.ctx.role
    )
  );
}
