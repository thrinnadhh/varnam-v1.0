import { NextResponse } from "next/server";
import { getStaffContext } from "@/lib/auth";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const statusFilter = url.searchParams.get("status") || "all";

  // Salespersons (inventory:intake) may list *available* unassigned QR tags to pair new dresses,
  // while all other pool statuses remain restricted to QR print/reprint/unclip roles.
  const requiredPerms =
    statusFilter === "available"
      ? (["inventory:intake", "inventory:print_qr_pdf", "inventory:reprint_tag", "billing:unclip_tag"] as const)
      : (["inventory:print_qr_pdf", "inventory:reprint_tag", "billing:unclip_tag"] as const);

  const auth = await getStaffContext(req, [...requiredPerms]);
  if (!auth.ok) return auth.response;

  const { data: tags, error } = await auth.supabase
    .from("qr_tags")
    .select("id, tag_code, short_token, batch_no, status, updated_at")
    .eq("shop_id", auth.ctx.shopId)
    .order("batch_no", { ascending: false })
    .order("tag_code", { ascending: false })
    .limit(500);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  const { data: boundItems } = await auth.supabase
    .from("dress_items")
    .select("id, size_code, status, active_qr_tag_id, variant_id, design_variants(color_label, dress_groups!group_id(group_code))")
    .eq("shop_id", auth.ctx.shopId)
    .not("active_qr_tag_id", "is", null);

  const boundMap = new Map<
    string,
    {
      dress_item_id: string;
      item_status: string;
      size_code: string;
      color_label: string;
      group_code: string;
    }
  >();

  for (const it of boundItems ?? []) {
    if (!it.active_qr_tag_id) continue;
    const varRel = it.design_variants as
      | { color_label?: string; dress_groups?: { group_code?: string } | Array<{ group_code?: string }> | null }
      | Array<{ color_label?: string; dress_groups?: { group_code?: string } | Array<{ group_code?: string }> | null }>
      | null;
    const v = Array.isArray(varRel) ? varRel[0] : varRel;
    const g = Array.isArray(v?.dress_groups) ? v?.dress_groups[0] : v?.dress_groups;
    boundMap.set(it.active_qr_tag_id, {
      dress_item_id: it.id,
      item_status: it.status,
      size_code: it.size_code,
      color_label: v?.color_label ?? "—",
      group_code: g?.group_code ?? "—",
    });
  }

  const enriched = (tags ?? []).map((t) => {
    const bound = boundMap.get(t.id) ?? null;
    const pending_unclip = Boolean(bound && bound.item_status === "sold");
    return {
      ...t,
      bound,
      pending_unclip,
    };
  });

  const counts = {
    available: enriched.filter((t) => t.status === "available").length,
    assigned: enriched.filter((t) => t.status === "assigned").length,
    pending_unclip: enriched.filter((t) => t.pending_unclip).length,
    lost_damaged: enriched.filter(
      (t) => t.status === "lost" || t.status === "damaged" || t.status === "retired"
    ).length,
  };

  let filtered = enriched;
  if (statusFilter === "available") {
    filtered = enriched.filter((t) => t.status === "available");
  } else if (statusFilter === "assigned") {
    filtered = enriched.filter((t) => t.status === "assigned" && !t.pending_unclip);
  } else if (statusFilter === "pending_unclip") {
    filtered = enriched.filter((t) => t.pending_unclip);
  } else if (statusFilter === "lost_damaged") {
    filtered = enriched.filter(
      (t) => t.status === "lost" || t.status === "damaged" || t.status === "retired"
    );
  }

  const batches = Array.from(new Set((tags ?? []).map((t) => t.batch_no))).sort((a, b) => b - a);

  return NextResponse.json({
    tags: filtered,
    counts,
    batches,
    shop_code: auth.ctx.shopCode,
  });
}
