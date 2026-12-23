import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { getShopSubscriptionSnapshot } from "@/lib/subscription-guard";
import { hasPermission } from "@/lib/rbac/permissions";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, "inventory:intake");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const url = new URL(req.url);
  const filter = (url.searchParams.get("filter") || "all").toLowerCase();
  const q = (url.searchParams.get("q") || "").trim().toLowerCase();
  const canViewCost = hasPermission(access.role, "pricing:view_cost");

  const admin = createAdminSupabaseClient();
  const [itemsRes, subSnap] = await Promise.all([
    admin
      .from("dress_items")
      .select(
        "id, variant_id, size_code, shelf_note, active_qr_tag_id, status, created_at, qr_tags(id, display_code, tag_code, short_token, status, needs_print), design_variants(id, group_id, color_label, image_urls, retail_price, cost_price, is_archived, dress_groups!design_variants_group_id_fkey(id, group_code, title))"
      )
      .eq("shop_id", access.shopId)
      .not("status", "in", '("sold","damaged")')
      .order("created_at", { ascending: false })
      .limit(200),
    getShopSubscriptionSnapshot(access.shopId),
  ]);

  if (itemsRes.error) {
    return NextResponse.json({ error: itemsRes.error.message }, { status: 400 });
  }

  const maxPhotos = subSnap?.max_photos_per_dress ?? 5;

  const rows = (itemsRes.data ?? [])
    .map((it) => {
      const dvRel = it.design_variants as
        | {
            id?: string;
            group_id?: string;
            color_label?: string;
            image_urls?: string[];
            retail_price?: number;
            cost_price?: number | null;
            is_archived?: boolean;
            dress_groups?: { id?: string; group_code?: string; title?: string } | Array<{ id?: string; group_code?: string; title?: string }> | null;
          }
        | Array<{
            id?: string;
            group_id?: string;
            color_label?: string;
            image_urls?: string[];
            retail_price?: number;
            cost_price?: number | null;
            is_archived?: boolean;
            dress_groups?: { id?: string; group_code?: string; title?: string } | Array<{ id?: string; group_code?: string; title?: string }> | null;
          }>
        | null;
      const dv = Array.isArray(dvRel) ? dvRel[0] : dvRel;
      if (!dv || dv.is_archived) return null;

      const grp = Array.isArray(dv.dress_groups) ? dv.dress_groups[0] : dv.dress_groups;
      const qrRel = it.qr_tags as
        | { id: string; display_code: string; short_token: string; needs_print?: boolean }
        | Array<{ id: string; display_code: string; short_token: string; needs_print?: boolean }>
        | null;
      const qr = Array.isArray(qrRel) ? qrRel[0] : qrRel;
      const imageUrls = Array.isArray(dv.image_urls) ? dv.image_urls : [];

      const row: Record<string, unknown> = {
        id: it.id,
        variant_id: it.variant_id,
        group_id: dv.group_id,
        group_code: grp?.group_code ?? "",
        group_title: grp?.title ?? "",
        color_label: dv.color_label ?? "",
        size_code: it.size_code,
        sale_price: Number(dv.retail_price ?? 0),
        status: it.status,
        shelf_note: it.shelf_note ?? null,
        image_urls: imageUrls,
        primary_photo_url: imageUrls[0] ?? null,
        photo_count: imageUrls.length,
        max_photos_per_dress: maxPhotos,
        qr_tag: qr
          ? {
              id: qr.id,
              display_code: qr.display_code,
              short_token: qr.short_token,
              needs_print: Boolean(qr.needs_print),
            }
          : null,
        created_at: it.created_at,
      };

      // Strictly omit cost_price unless caller has pricing:view_cost
      if (canViewCost && dv.cost_price != null) {
        row.cost_price = Number(dv.cost_price);
      }

      return row;
    })
    .filter((r): r is NonNullable<typeof r> => Boolean(r));

  const counts = {
    total: rows.length,
    needs_photo: rows.filter((r) => Number(r.photo_count) === 0).length,
    needs_qr: rows.filter((r) => r.qr_tag === null).length,
    needs_location: rows.filter((r) => !r.shelf_note || String(r.shelf_note).trim() === "").length,
  };

  let filtered = rows;
  if (filter === "needs_photo") filtered = rows.filter((r) => Number(r.photo_count) === 0);
  else if (filter === "needs_qr") filtered = rows.filter((r) => r.qr_tag === null);
  else if (filter === "needs_location") filtered = rows.filter((r) => !r.shelf_note || String(r.shelf_note).trim() === "");

  if (q) {
    filtered = filtered.filter((r) => {
      const qr = r.qr_tag as { display_code?: string; short_token?: string } | null;
      return (
        String(r.group_title).toLowerCase().includes(q) ||
        String(r.color_label).toLowerCase().includes(q) ||
        String(r.shelf_note ?? "").toLowerCase().includes(q) ||
        String(qr?.display_code ?? "").toLowerCase().includes(q) ||
        String(qr?.short_token ?? "").toLowerCase().includes(q)
      );
    });
  }

  return NextResponse.json({
    items: filtered,
    counts,
    quota: {
      active_dresses_count: subSnap?.active_dresses_count ?? rows.length,
      max_active_dresses: subSnap?.max_active_dresses ?? 600,
      max_photos_per_dress: maxPhotos,
    },
    shop_code: access.shopCode,
  });
}
