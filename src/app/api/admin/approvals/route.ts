import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, ["staff:manage_branch", "staff:manage_admins"]);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const statusParam = (new URL(req.url).searchParams.get("status") || "pending_approval").trim();
  const status =
    statusParam === "approved" || statusParam === "rejected" || statusParam === "all"
      ? statusParam
      : "pending_approval";

  const admin = createAdminSupabaseClient();
  let canApprovePrices = access.role === "owner";
  if (access.role === "admin") {
    const { data: selfMem } = await admin
      .from("shop_members")
      .select("can_approve_prices")
      .eq("shop_id", access.shopId)
      .eq("user_id", access.user.id)
      .maybeSingle();
    canApprovePrices = selfMem ? selfMem.can_approve_prices !== false : true;
  }

  let query = admin
    .from("design_variants")
    .select(
      "id, group_id, color_label, fabric_override, retail_price, submitted_price, submitted_by, image_urls, approval_status, approved_by, approved_at, approval_note, updated_at, dress_groups!group_id(group_code, title), dress_items(id, size_code, qr_tags(display_code))"
    )
    .eq("shop_id", access.shopId)
    .eq("is_archived", false)
    .order("updated_at", { ascending: false })
    .limit(200);

  if (status !== "all") {
    query = query.eq("approval_status", status);
  }

  const [{ data, error }, { count: pendingCount }, { data: members }] = await Promise.all([
    query,
    admin
      .from("design_variants")
      .select("id", { count: "exact", head: true })
      .eq("shop_id", access.shopId)
      .eq("is_archived", false)
      .eq("approval_status", "pending_approval"),
    admin
      .from("shop_members")
      .select("user_id, display_name, staff_code, role")
      .eq("shop_id", access.shopId),
  ]);

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  const memberMap = new Map(
    (members ?? []).map((m) => [
      m.user_id as string,
      {
        name: (m.display_name as string | null) || "Staff",
        staff_code: (m.staff_code as string | null) ?? null,
        role: m.role as string,
      },
    ])
  );

  const items = (data ?? []).map((row) => {
    const grpRel = row.dress_groups as { group_code?: string; title?: string } | Array<{ group_code?: string; title?: string }> | null;
    const grp = Array.isArray(grpRel) ? grpRel[0] : grpRel;
    const itemsArr = (row.dress_items ?? []) as Array<{
      id: string;
      size_code: string;
      qr_tags?: { display_code?: string } | Array<{ display_code?: string }> | null;
    }>;
    const tagCodes = itemsArr
      .map((it) => {
        const q = Array.isArray(it.qr_tags) ? it.qr_tags[0] : it.qr_tags;
        return q?.display_code ?? null;
      })
      .filter(Boolean) as string[];
    const submitter = row.submitted_by ? memberMap.get(row.submitted_by as string) : undefined;
    const approver = row.approved_by ? memberMap.get(row.approved_by as string) : undefined;

    return {
      id: row.id as string,
      group_code: grp?.group_code ?? "",
      group_name: grp?.title ?? "",
      variant_name: row.color_label as string,
      material: (row.fabric_override as string | null) ?? null,
      thumbnail_url: Array.isArray(row.image_urls) ? (row.image_urls[0] ?? null) : null,
      tag_codes: tagCodes,
      retail_price: Number(row.retail_price ?? 0),
      submitted_price: row.submitted_price != null ? Number(row.submitted_price) : Number(row.retail_price ?? 0),
      approval_status: row.approval_status as "pending_approval" | "approved" | "rejected",
      approval_note: (row.approval_note as string | null) ?? null,
      submitted_by_name: submitter?.name ?? "Staff",
      submitted_by_code: submitter?.staff_code ?? null,
      approved_by_name: approver?.name ?? null,
      approved_at: (row.approved_at as string | null) ?? null,
      updated_at: row.updated_at as string,
    };
  });

  return NextResponse.json({
    pending_count: pendingCount ?? 0,
    can_approve_prices: canApprovePrices,
    items,
  });
}
