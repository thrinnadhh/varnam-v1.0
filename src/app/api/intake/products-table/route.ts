import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, ["inventory:intake", "inventory:graph_view"]);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const admin = createAdminSupabaseClient();

  const { data: mem } = await admin
    .from("shop_members")
    .select("product_table_access")
    .eq("shop_id", access.shopId)
    .eq("user_id", access.user.id)
    .maybeSingle();

  const effectiveAccess =
    access.role === "owner" || access.role === "admin"
      ? "read_write"
      : ((mem?.product_table_access as "off" | "read_only" | "read_write") ?? "read_only");

  if (effectiveAccess === "off") {
    return NextResponse.json(
      { error: { code: "TABLE_ACCESS_DISABLED", message: "Product table access is disabled for your account." } },
      { status: 403 }
    );
  }

  const { data: items, error } = await admin
    .from("dress_items")
    .select(
      "id, variant_id, size_code, shelf_note, status, created_at, qr_tags(display_code, short_token), design_variants(group_id, color_label, image_urls, retail_price, fabric_override, is_archived, approval_status, approved_at, dress_groups!group_id(group_code, title, fabric_note))"
    )
    .eq("shop_id", access.shopId)
    .not("status", "in", '("sold","damaged")')
    .order("created_at", { ascending: false })
    .limit(200);

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  const rows = (items ?? [])
    .map((it) => {
      const dvRel = it.design_variants as
        | {
            group_id: string;
            color_label: string;
            image_urls: string[];
            retail_price: number;
            fabric_override: string | null;
            is_archived?: boolean;
            approval_status?: string;
            approved_at?: string | null;
            dress_groups?: { group_code?: string; title?: string; fabric_note?: string | null } | Array<{ group_code?: string; title?: string; fabric_note?: string | null }> | null;
          }
        | Array<{
            group_id: string;
            color_label: string;
            image_urls: string[];
            retail_price: number;
            fabric_override: string | null;
            is_archived?: boolean;
            approval_status?: string;
            approved_at?: string | null;
            dress_groups?: { group_code?: string; title?: string; fabric_note?: string | null } | Array<{ group_code?: string; title?: string; fabric_note?: string | null }> | null;
          }>
        | null;
      const dv = Array.isArray(dvRel) ? dvRel[0] : dvRel;
      if (!dv || dv.is_archived) return null;

      const grp = Array.isArray(dv.dress_groups) ? dv.dress_groups[0] : dv.dress_groups;
      const qrRel = it.qr_tags as
        | { display_code?: string; short_token?: string }
        | Array<{ display_code?: string; short_token?: string }>
        | null;
      const qr = Array.isArray(qrRel) ? qrRel[0] : qrRel;

      // Never expose cost_price, supplier_name, or margin_pct
      return {
        id: it.id,
        variant_id: it.variant_id,
        group_id: dv.group_id,
        group_code: grp?.group_code ?? "",
        group_name: grp?.title ?? "",
        variant_name: dv.color_label,
        material: dv.fabric_override || grp?.fabric_note || null,
        size: it.size_code,
        retail_price: Number(dv.retail_price ?? 0),
        shelf_note: it.shelf_note ?? null,
        photo_url: Array.isArray(dv.image_urls) ? (dv.image_urls[0] ?? null) : null,
        photo_count: Array.isArray(dv.image_urls) ? dv.image_urls.length : 0,
        display_code: qr?.display_code ?? null,
        short_token: qr?.short_token ?? null,
        status: it.status,
        approval_status: dv.approval_status ?? "approved",
        approved_at: dv.approved_at ?? null,
      };
    })
    .filter(Boolean);

  return NextResponse.json({
    product_table_access: effectiveAccess,
    items: rows,
  });
}
