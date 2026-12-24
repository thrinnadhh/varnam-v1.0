import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { canRoleViewCostByPolicy, getShopPolicy } from "@/lib/audit";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { stripCostFields } from "@/lib/rbac/permissions";

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, "reports:branch_kpi");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const policy = await getShopPolicy(access.shopId);
  const showCost = canRoleViewCostByPolicy(access.role, policy);
  const admin = createAdminSupabaseClient();

  const [analyticsRes, variantsRes, addonsRes] = await Promise.all([
    admin.rpc("get_scan_to_sale_analytics", {
      p_shop_id: access.shopId,
      p_branch_id: access.role === "owner" ? null : access.branchId,
    }),
    admin
      .from("design_variants")
      .select(
        "id, group_id, color_label, image_urls, retail_price, cost_price, hsn_code, tax_rate, is_archived, dress_groups!group_id(group_code, title), dress_items(id, status, size_code, shelf_note)"
      )
      .eq("shop_id", access.shopId)
      .order("created_at", { ascending: false })
      .limit(120),
    admin
      .from("service_addons")
      .select("id, name, price, hsn_code, tax_rate, is_active")
      .eq("shop_id", access.shopId)
      .order("name", { ascending: true }),
  ]);

  const variants = (variantsRes.data ?? []).map((v) =>
    showCost
      ? v
      : (() => {
          const { cost_price: _cp, ...rest } = v;
          return rest;
        })()
  );

  return NextResponse.json({
    can_view_cost: showCost,
    analytics: showCost ? (analyticsRes.data ?? {}) : stripCostFields(analyticsRes.data ?? {}, access.role),
    variants,
    service_addons: addonsRes.data ?? [],
  });
}
