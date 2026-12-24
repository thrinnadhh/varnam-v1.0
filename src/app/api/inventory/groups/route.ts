import { NextResponse } from "next/server";
import { getStaffContext } from "@/lib/auth";
import { createGroupSchema } from "@/lib/validators";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import type { DressGroupWithCounts } from "@/types/database";

export async function GET(req: Request) {
  const auth = await getStaffContext(req);
  if (!auth.ok) return auth.response;

  const url = new URL(req.url);
  const filter = url.searchParams.get("filter") || "all";
  const q = (url.searchParams.get("q") || "").trim().toLowerCase();

  const { data: groups, error } = await auth.supabase
    .from("dress_groups")
    .select("id, shop_id, group_code, title, category, fabric_note, base_price, created_at")
    .eq("shop_id", auth.ctx.shopId)
    .order("created_at", { ascending: false });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  const { data: variants } = await auth.supabase
    .from("design_variants")
    .select("id, group_id, image_urls, dress_items(id, status, active_qr_tag_id, qr_tags(tag_code))")
    .eq("shop_id", auth.ctx.shopId);

  const statsMap = new Map<
    string,
    {
      available: number;
      sold: number;
      total: number;
      variants: number;
      primaryImage: string | null;
      tagCodes: string[];
    }
  >();

  for (const v of variants ?? []) {
    const cur = statsMap.get(v.group_id) ?? {
      available: 0,
      sold: 0,
      total: 0,
      variants: 0,
      primaryImage: null,
      tagCodes: [],
    };
    cur.variants += 1;
    if (!cur.primaryImage && Array.isArray(v.image_urls) && v.image_urls[0]) {
      cur.primaryImage = v.image_urls[0];
    }
    const items = (v.dress_items ?? []) as Array<{
      id: string;
      status: string;
      qr_tags: { tag_code?: string } | Array<{ tag_code?: string }> | null;
    }>;
    for (const it of items) {
      cur.total += 1;
      if (it.status === "available") cur.available += 1;
      if (it.status === "sold") cur.sold += 1;
      const qrRel = it.qr_tags;
      const code = Array.isArray(qrRel) ? qrRel[0]?.tag_code : qrRel?.tag_code;
      if (code) cur.tagCodes.push(code.toLowerCase());
    }
    statsMap.set(v.group_id, cur);
  }

  let results: Array<DressGroupWithCounts & { _tags?: string[] }> = (groups ?? []).map((g) => {
    const s = statsMap.get(g.id) ?? {
      available: 0,
      sold: 0,
      total: 0,
      variants: 0,
      primaryImage: null,
      tagCodes: [],
    };
    const derived_status: DressGroupWithCounts["derived_status"] =
      s.available > 0 ? "active" : s.total > 0 ? "completed" : "empty";

    return {
      ...g,
      base_price: Number(g.base_price),
      available_count: s.available,
      sold_count: s.sold,
      total_count: s.total,
      variant_count: s.variants,
      derived_status,
      primary_image_url: s.primaryImage,
      _tags: s.tagCodes,
    };
  });

  if (filter === "active") {
    results = results.filter((g) => g.derived_status === "active");
  } else if (filter === "low") {
    results = results.filter((g) => g.available_count >= 1 && g.available_count <= 2);
  } else if (filter === "completed") {
    results = results.filter((g) => g.derived_status === "completed");
  }

  if (q) {
    results = results.filter(
      (g) =>
        g.group_code.toLowerCase().includes(q) ||
        g.title.toLowerCase().includes(q) ||
        (g.category ?? "").toLowerCase().includes(q) ||
        (g._tags ?? []).some((t) => t.includes(q))
    );
  }

  return NextResponse.json({
    groups: results.map(({ _tags, ...rest }) => rest),
  });
}

export async function POST(req: Request) {
  const auth = await getStaffContext(req, "inventory:intake");
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json();
    const parsed = createGroupSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const admin = createAdminSupabaseClient();
    let groupCode = parsed.data.group_code?.toUpperCase();
    if (!groupCode) {
      const { count } = await admin
        .from("dress_groups")
        .select("id", { count: "exact", head: true })
        .eq("shop_id", auth.ctx.shopId);
      groupCode = `GRP-${String((count ?? 0) + 101)}`;
    }

    const { data, error } = await admin
      .from("dress_groups")
      .insert({
        shop_id: auth.ctx.shopId,
        group_code: groupCode,
        title: parsed.data.title,
        category: parsed.data.category ?? null,
        fabric_note: parsed.data.fabric_note ?? null,
        base_price: parsed.data.base_price ?? 0,
      })
      .select()
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    return NextResponse.json({ group: data }, { status: 201 });
  } catch (err) {
    console.error("POST /api/inventory/groups error:", err);
    return NextResponse.json({ error: "Failed to create group" }, { status: 500 });
  }
}
