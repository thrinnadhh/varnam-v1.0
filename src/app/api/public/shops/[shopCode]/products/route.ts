import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/cache";
import { getClientIp } from "@/lib/auth-guard";
import { safeGet, safeSet } from "@/lib/redis";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export async function GET(
  req: Request,
  context: { params: Promise<{ shopCode: string }> }
) {
  const rl = await checkRateLimit({ bucket: "pub-products", ip: getClientIp(req), limit: 120 });
  if (!rl.allowed) {
    return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
  }

  const { shopCode } = await context.params;
  const code = shopCode.trim().toUpperCase();
  const url = new URL(req.url);
  const materialParam = (url.searchParams.get("material") || "").trim().toLowerCase();
  const q = (url.searchParams.get("q") || "").trim().toLowerCase();

  const cacheKey = `btq:shop:${code}:products:${materialParam}:${q}`;
  const cached = await safeGet<unknown>(cacheKey);
  if (cached) {
    return NextResponse.json(cached, { headers: { "X-Cache": "HIT" } });
  }

  const admin = createAdminSupabaseClient();
  const { data: shop } = await admin
    .from("shops")
    .select("id, shop_code, name, show_public_prices")
    .eq("shop_code", code)
    .maybeSingle();

  if (!shop) {
    return NextResponse.json({ error: "Shop not found" }, { status: 404 });
  }

  const { data: variants } = await admin
    .from("design_variants")
    .select(
      "id, group_id, color_label, image_urls, retail_price, fabric_override, is_archived, dress_groups!group_id(id, group_code, title, category, fabric_note), dress_items(id, size_code, status)"
    )
    .eq("shop_id", shop.id)
    .eq("is_archived", false)
    .order("created_at", { ascending: false })
    .limit(200);

  const materialsSet = new Set<string>();
  const categoriesSet = new Set<string>();

  const products = (variants ?? [])
    .map((v) => {
      const grpRel = v.dress_groups as
        | { id: string; group_code: string; title: string; category: string | null; fabric_note: string | null }
        | Array<{ id: string; group_code: string; title: string; category: string | null; fabric_note: string | null }>
        | null;
      const grp = Array.isArray(grpRel) ? grpRel[0] : grpRel;
      if (!grp) return null;

      const material = (v.fabric_override || grp.fabric_note || "").trim();
      if (material) materialsSet.add(material);
      if (grp.category?.trim()) categoriesSet.add(grp.category.trim());

      const items = ((v.dress_items ?? []) as Array<{ size_code: string; status: string }>).filter(
        (i) => i.status === "available"
      );
      if (items.length === 0) return null;

      const sizesMap = new Map<string, number>();
      for (const it of items) {
        sizesMap.set(it.size_code, (sizesMap.get(it.size_code) ?? 0) + 1);
      }

      // Strictly strips cost_price, supplier_name, margin_pct, and shelf_note
      return {
        id: v.id,
        group_id: grp.id,
        group_code: grp.group_code,
        group_title: grp.title,
        category: grp.category,
        color_label: v.color_label,
        material: material || null,
        retail_price: shop.show_public_prices ? Number(v.retail_price ?? 0) : null,
        primary_photo_url: Array.isArray(v.image_urls) ? (v.image_urls[0] ?? null) : null,
        sizes: Array.from(sizesMap.entries()).map(([size_code, available_count]) => ({
          size_code,
          available_count,
        })),
        available_count: items.length,
      };
    })
    .filter((p): p is NonNullable<typeof p> => Boolean(p))
    .filter((p) => {
      if (materialParam && !(p.material || "").toLowerCase().includes(materialParam)) return false;
      if (q) {
        return (
          p.group_title.toLowerCase().includes(q) ||
          p.color_label.toLowerCase().includes(q) ||
          (p.material || "").toLowerCase().includes(q)
        );
      }
      return true;
    });

  const payload = {
    shop: { shop_code: shop.shop_code, name: shop.name, show_public_prices: shop.show_public_prices },
    products,
    available_materials: Array.from(materialsSet).sort(),
    available_categories: Array.from(categoriesSet).sort(),
  };

  await safeSet(cacheKey, payload, 60);
  return NextResponse.json(payload, { headers: { "X-Cache": "MISS" } });
}
