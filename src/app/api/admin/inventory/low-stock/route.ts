import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, "reports:branch_kpi");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  if (access.role !== "owner" && access.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const admin = createAdminSupabaseClient();
  const deadCutoffIso = new Date(Date.now() - 60 * 86400_000).toISOString();

  const { data: variants, error } = await admin
    .from("design_variants")
    .select(
      "id, color_label, retail_price, low_stock_threshold, is_archived, approval_status, dress_groups!group_id(id, group_code, title, category), dress_items(id, status, created_at)"
    )
    .eq("shop_id", access.shopId)
    .eq("is_archived", false)
    .eq("approval_status", "approved");

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  const lowStockVariants: Array<{
    variant_id: string;
    group_id: string | null;
    group_code: string | null;
    title: string;
    category: string | null;
    color_label: string;
    retail_price: number;
    available_count: number;
    low_stock_threshold: number;
  }> = [];

  let deadStockCount = 0;

  for (const v of variants ?? []) {
    const items = (v.dress_items ?? []) as Array<{
      id: string;
      status: string;
      created_at?: string | null;
    }>;

    const scopedAvailable = items.filter((it) => it.status === "available");

    const availableCount = scopedAvailable.length;
    const threshold = Number(v.low_stock_threshold ?? 2);

    for (const it of scopedAvailable) {
      if (it.created_at && it.created_at < deadCutoffIso) {
        deadStockCount += 1;
      }
    }

    if (availableCount <= threshold) {
      const grpRel = v.dress_groups as
        | { id: string; group_code?: string; title?: string; category?: string }
        | Array<{ id: string; group_code?: string; title?: string; category?: string }>
        | null;
      const grp = Array.isArray(grpRel) ? grpRel[0] : grpRel;

      lowStockVariants.push({
        variant_id: v.id as string,
        group_id: grp?.id ?? null,
        group_code: grp?.group_code ?? null,
        title: grp?.title ?? "Garment",
        category: grp?.category ?? null,
        color_label: (v.color_label as string) || "Default",
        retail_price: Number(v.retail_price ?? 0),
        available_count: availableCount,
        low_stock_threshold: threshold,
      });
    }
  }

  lowStockVariants.sort((a, b) => a.available_count - b.available_count);

  return NextResponse.json({
    low_stock_variants: lowStockVariants,
    low_stock_count: lowStockVariants.length,
    dead_stock_count: deadStockCount,
    dead_stock_days: 60,
  });
}
