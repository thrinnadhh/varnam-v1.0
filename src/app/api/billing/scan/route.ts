import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

function extractTokenOrCode(raw: string): string {
  const s = raw.trim();
  const qrMatch = s.match(/\/q\/([A-Za-z0-9]+)/i);
  if (qrMatch) return qrMatch[1].toUpperCase();
  return s.toUpperCase();
}

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, "billing:checkout");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const rawCode = new URL(req.url).searchParams.get("code") || "";
  if (!rawCode.trim()) {
    return NextResponse.json({ error: "Missing code parameter" }, { status: 400 });
  }

  const normalized = extractTokenOrCode(rawCode);
  const admin = createAdminSupabaseClient();

  let tagQuery = admin
    .from("qr_tags")
    .select("id, shop_id, short_token, tag_code, display_code, status")
    .eq("shop_id", access.shopId);

  if (/^\d{1,6}$/.test(normalized)) {
    const padded = `${access.shopCode}-${normalized.padStart(Math.max(4, normalized.length), "0")}`;
    tagQuery = tagQuery.or(`display_code.eq.${padded},tag_code.eq.${padded}`);
  } else if (normalized.includes("-")) {
    tagQuery = tagQuery.or(`display_code.eq.${normalized},tag_code.eq.${normalized}`);
  } else {
    tagQuery = tagQuery.eq("short_token", normalized);
  }

  const { data: tag } = await tagQuery.maybeSingle();
  if (!tag) {
    return NextResponse.json(
      { status: "not_found", error: `No QR tag matching "${rawCode.trim()}" in ${access.shopCode}.` },
      { status: 404 }
    );
  }

  if (["lost", "damaged", "retired"].includes(tag.status as string)) {
    return NextResponse.json(
      { status: "deactivated", error: `Tag ${tag.display_code || tag.tag_code} is ${tag.status}.` },
      { status: 409 }
    );
  }

  const { data: item } = await admin
    .from("dress_items")
    .select(
      "id, variant_id, size_code, shelf_note, status, design_variants(id, color_label, fabric_override, retail_price, tax_rate, hsn_code, image_urls, approval_status, approved_at, dress_groups!group_id(title, fabric_note))"
    )
    .eq("shop_id", access.shopId)
    .eq("active_qr_tag_id", tag.id)
    .maybeSingle();

  if (!item) {
    return NextResponse.json(
      {
        status: "unassigned",
        error: `Tag ${tag.display_code || tag.tag_code} is not paired with any dress.`,
      },
      { status: 409 }
    );
  }

  const dvRel = item.design_variants as
    | {
        id: string;
        color_label: string;
        fabric_override: string | null;
        retail_price: number;
        tax_rate: number | null;
        hsn_code: string | null;
        image_urls: string[] | null;
        dress_groups: { title?: string; fabric_note?: string | null } | Array<{ title?: string; fabric_note?: string | null }> | null;
      }
    | Array<Record<string, unknown>>
    | null;
  const dv = (Array.isArray(dvRel) ? dvRel[0] : dvRel) as {
    id: string;
    color_label: string;
    fabric_override: string | null;
    retail_price: number;
    tax_rate: number | null;
    hsn_code: string | null;
    image_urls: string[] | null;
    approval_status?: string;
    approved_at?: string | null;
    dress_groups: { title?: string; fabric_note?: string | null } | Array<{ title?: string; fabric_note?: string | null }> | null;
  } | null;
  const grpRel = dv?.dress_groups;
  const grp = Array.isArray(grpRel) ? grpRel[0] : grpRel;

  if (item.status !== "available") {
    // Look up the invoice/transaction_id so cashier can jump directly to Process Return
    const { data: ii } = await admin
      .from("invoice_items")
      .select("invoice_id, invoices(transaction_id, invoice_number)")
      .eq("dress_item_id", item.id)
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();
    const invRel = ii?.invoices as { transaction_id?: string; invoice_number?: string } | Array<{ transaction_id?: string; invoice_number?: string }> | null;
    const inv = Array.isArray(invRel) ? invRel[0] : invRel;

    return NextResponse.json(
      {
        status: "already_sold",
        error: `Tag ${tag.display_code || tag.tag_code} is already ${item.status}.`,
        invoice_id: ii?.invoice_id ?? null,
        transaction_id: inv?.transaction_id ?? null,
        invoice_number: inv?.invoice_number ?? null,
      },
      { status: 409 }
    );
  }

  if (dv?.approval_status && dv.approval_status !== "approved") {
    return NextResponse.json(
      {
        status: "not_approved",
        approval_status: dv.approval_status,
        error: `Tag ${tag.display_code || tag.tag_code} is ${dv.approval_status.replaceAll("_", " ")} and cannot be billed until approved.`,
      },
      { status: 409 }
    );
  }

  return NextResponse.json({
    status: "available",
    item: {
      id: item.id,
      display_code: (tag.display_code as string | null) ?? (tag.tag_code as string),
      short_token: tag.short_token as string,
      group_name: grp?.title ?? "Style Group",
      variant_name: dv?.color_label ?? "Design",
      material: dv?.fabric_override ?? grp?.fabric_note ?? null,
      color: dv?.color_label ?? null,
      size: item.size_code as string,
      retail_price: Number(dv?.retail_price ?? 0),
      thumbnail_url: dv?.image_urls?.[0] ?? null,
      shelf_note: (item.shelf_note as string | null) ?? null,
      tax_rate: Number(dv?.tax_rate ?? 0),
      hsn_code: dv?.hsn_code ?? null,
      approval_status: dv?.approval_status ?? "approved",
      approved_at: dv?.approved_at ?? null,
    },
  });
}
