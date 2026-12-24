import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

function normalizeTagInput(raw: string, shopCode: string): { displayCode: string | null; token: string } {
  const cleaned = raw.trim().toUpperCase();
  if (/^\d{1,6}$/.test(cleaned)) {
    const padded = cleaned.padStart(Math.max(4, cleaned.length), "0");
    return { displayCode: `${shopCode}-${padded}`, token: cleaned };
  }
  if (/^[A-Z0-9]{2,6}-\d+$/.test(cleaned)) {
    return { displayCode: cleaned, token: cleaned };
  }
  return { displayCode: null, token: cleaned };
}

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, "inventory:intake");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const code = (new URL(req.url).searchParams.get("code") || "").trim();
  if (!code) {
    return NextResponse.json({ status: "not_found", message: "Enter a tag code or token" });
  }

  const norm = normalizeTagInput(code, access.shopCode);
  const admin = createAdminSupabaseClient();

  let query = admin
    .from("qr_tags")
    .select("id, display_code, short_token, status, needs_print")
    .eq("shop_id", access.shopId);

  if (norm.displayCode) {
    query = query.eq("display_code", norm.displayCode);
  } else {
    query = query.eq("short_token", norm.token);
  }

  const { data: tag } = await query.maybeSingle();
  if (!tag) {
    return NextResponse.json({
      status: "not_found",
      normalized: norm.displayCode || norm.token,
    });
  }

  if (tag.status === "available") {
    return NextResponse.json({
      status: "free",
      tag,
    });
  }

  if (tag.status === "assigned") {
    const { data: item } = await admin
      .from("dress_items")
      .select("id, size_code, status, design_variants(color_label, dress_groups!group_id(title, group_code))")
      .eq("active_qr_tag_id", tag.id)
      .maybeSingle();

    if (item?.status === "sold") {
      return NextResponse.json({
        status: "pending_unclip",
        tag,
        message: "Pending Unclip at Billing",
      });
    }

    const dvRel = item?.design_variants as
      | { color_label?: string; dress_groups?: { title?: string; group_code?: string } | Array<{ title?: string; group_code?: string }> | null }
      | Array<{ color_label?: string; dress_groups?: { title?: string; group_code?: string } | Array<{ title?: string; group_code?: string }> | null }>
      | null;
    const dv = Array.isArray(dvRel) ? dvRel[0] : dvRel;
    return NextResponse.json({
      status: "active_on_floor",
      tag,
      owner_item: item
        ? {
            id: item.id,
            size_code: item.size_code,
            title: dv?.color_label ?? "Another dress",
          }
        : null,
    });
  }

  return NextResponse.json({
    status: tag.status, // lost | damaged | retired
    tag,
  });
}
