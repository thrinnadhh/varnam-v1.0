import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, [
    "inventory:intake",
    "inventory:reprint_tag",
    "inventory:graph_view",
  ]);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const url = new URL(req.url);
  const materialParam = (url.searchParams.get("material") || "").trim().toLowerCase();
  const materialFilters = materialParam
    ? materialParam.split(",").map((m) => m.trim()).filter(Boolean)
    : [];
  const sizeFilter = (url.searchParams.get("size") || "").trim().toUpperCase();
  const categoryFilter = (url.searchParams.get("category") || "").trim().toLowerCase();
  const availability = (url.searchParams.get("availability") || "available").toLowerCase();
  const q = (url.searchParams.get("q") || "").trim().toLowerCase();
  const handover = url.searchParams.get("handover") === "true";

  const admin = createAdminSupabaseClient();
  const { data: variants, error } = await admin
    .from("design_variants")
    .select(
      "id, group_id, color_label, image_urls, retail_price, fabric_override, is_archived, approval_status, dress_groups!group_id(id, group_code, title, category, fabric_note, base_price), dress_items(id, size_code, status, shelf_note, qr_tags(display_code, short_token))"
    )
    .eq("shop_id", access.shopId)
    .eq("is_archived", false)
    .order("created_at", { ascending: false })
    .limit(300);

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  const materialsSet = new Set<string>();
  const categoriesSet = new Set<string>();

  const products = (variants ?? [])
    .map((v) => {
      const grpRel = v.dress_groups as
        | { id: string; group_code: string; title: string; category: string | null; fabric_note: string | null; base_price: number }
        | Array<{ id: string; group_code: string; title: string; category: string | null; fabric_note: string | null; base_price: number }>
        | null;
      const grp = Array.isArray(grpRel) ? grpRel[0] : grpRel;
      if (!grp) return null;

      const material = (v.fabric_override || grp.fabric_note || "").trim();
      if (material) materialsSet.add(material);
      if (grp.category?.trim()) categoriesSet.add(grp.category.trim());

      const items = (v.dress_items ?? []) as Array<{
        id: string;
        size_code: string;
        status: string;
        shelf_note: string | null;
        qr_tags: { display_code?: string; short_token?: string } | Array<{ display_code?: string; short_token?: string }> | null;
      }>;

      const availItems = items.filter((i) => i.status === "available");
      const firstQr = availItems
        .map((i) => (Array.isArray(i.qr_tags) ? i.qr_tags[0] : i.qr_tags))
        .find(Boolean);

      const sizesMap = new Map<string, number>();
      for (const it of availItems) {
        sizesMap.set(it.size_code, (sizesMap.get(it.size_code) ?? 0) + 1);
      }
      const sizes = Array.from(sizesMap.entries()).map(([size_code, count]) => ({
        size_code,
        available_count: count,
      }));

      const displayCodes = items
        .map((i) => (Array.isArray(i.qr_tags) ? i.qr_tags[0]?.display_code : i.qr_tags?.display_code))
        .filter(Boolean) as string[];

      const shelfNotes = Array.from(
        new Set(availItems.map((i) => i.shelf_note).filter(Boolean) as string[])
      );

      // Strictly omit cost_price, supplier_name, margin_pct always; omit shelf_note in handover mode
      return {
        id: v.id,
        group_id: grp.id,
        group_code: grp.group_code,
        group_title: grp.title,
        category: grp.category,
        color_label: v.color_label,
        material: material || null,
        retail_price: Number(v.retail_price ?? 0),
        approval_status: (v as { approval_status?: string }).approval_status ?? "approved",
        primary_photo_url: Array.isArray(v.image_urls) ? (v.image_urls[0] ?? null) : null,
        image_urls: Array.isArray(v.image_urls) ? v.image_urls : [],
        sizes,
        available_count: availItems.length,
        primary_display_code: firstQr?.display_code ?? null,
        primary_short_token: firstQr?.short_token ?? null,
        display_codes: displayCodes,
        ...(handover ? {} : { shelf_notes: shelfNotes }),
      };
    })
    .filter((p): p is NonNullable<typeof p> => Boolean(p));

  const filtered = products.filter((p) => {
    if (availability === "available" && p.available_count === 0) return false;
    if (materialFilters.length > 0) {
      const m = (p.material || "").toLowerCase();
      if (!materialFilters.some((f) => m.includes(f))) return false;
    }
    if (sizeFilter && !p.sizes.some((s) => s.size_code.toUpperCase() === sizeFilter)) {
      return false;
    }
    if (categoryFilter && (p.category || "").toLowerCase() !== categoryFilter) {
      return false;
    }
    if (q) {
      const hit =
        p.group_title.toLowerCase().includes(q) ||
        p.color_label.toLowerCase().includes(q) ||
        p.group_code.toLowerCase().includes(q) ||
        (p.material || "").toLowerCase().includes(q) ||
        p.display_codes.some((c) => c.toLowerCase().includes(q));
      if (!hit) return false;
    }
    return true;
  });

  // Remove internal display_codes list from final handover payload if locked
  const finalProducts = handover
    ? filtered.map(({ display_codes: _dc, ...rest }) => rest)
    : filtered;

  return NextResponse.json({
    shop_code: access.shopCode,
    products: finalProducts,
    available_materials: Array.from(materialsSet).sort(),
    available_categories: Array.from(categoriesSet).sort(),
  });
}
