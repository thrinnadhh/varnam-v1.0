import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import { canRoleViewCostByPolicy, getShopPolicy, writeAuditLog } from "@/lib/audit";
import { invalidateInventoryCache } from "@/lib/cache";
import { hasPermission } from "@/lib/rbac/permissions";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const bulkPriceSchema = z.object({
  updates: z
    .array(
      z.object({
        variant_id: z.string().uuid(),
        retail_price: z.number().min(0).optional(),
        cost_price: z.number().min(0).nullable().optional(),
        is_archived: z.boolean().optional(),
      })
    )
    .min(1)
    .max(50),
  reason: z.string().trim().max(240).optional(),
});

const addonSchema = z.object({
  name: z.string().trim().min(1).max(80),
  price: z.number().min(0),
  hsn_code: z.string().trim().max(16).optional(),
  tax_rate: z.number().min(0).max(28).optional(),
});

export async function PATCH(req: Request) {
  const guard = await requireStaffAccess(req, "pricing:edit_sale");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const subCheck = await requireActiveSubscription(access.shopId);
  if (!subCheck.ok) return subCheck.response;

  const parsed = bulkPriceSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid bulk price payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const admin = createAdminSupabaseClient();
  const policy = await getShopPolicy(access.shopId);
  const canEditCost = canRoleViewCostByPolicy(access.role, policy) && access.role === "owner";
  const canApprovePrices =
    access.role === "owner" ||
    (access.role === "admin" && access.member.can_approve_prices === true);
  const updatedIds: string[] = [];
  const pendingApprovalIds: string[] = [];
  const nowIso = new Date().toISOString();

  for (const row of parsed.data.updates) {
    if (row.cost_price !== undefined && !canEditCost) {
      return NextResponse.json(
        { error: "Forbidden: Only an Owner can modify cost_price." },
        { status: 403 }
      );
    }

    const { data: before } = await admin
      .from("design_variants")
      .select("id, retail_price, cost_price, is_archived, approval_status")
      .eq("id", row.variant_id)
      .eq("shop_id", access.shopId)
      .maybeSingle();

    if (!before) continue;

    const patch: Record<string, unknown> = {};
    if (row.retail_price !== undefined) {
      if (canApprovePrices) {
        patch.retail_price = row.retail_price;
        patch.approval_status = "approved";
        patch.approved_by = access.user.id;
        patch.approved_at = nowIso;
      } else {
        // Route price change to pending approval instead of overwriting live approved retail_price
        patch.approval_status = "pending_approval";
        patch.approved_by = null;
        patch.approved_at = null;
        patch.submitted_price = row.retail_price;
        patch.submitted_by = access.user.id;
      }
    }
    if (row.cost_price !== undefined) patch.cost_price = row.cost_price;
    if (row.is_archived !== undefined) {
      if (row.is_archived && !hasPermission(access.role, "inventory:archive_soft") && !hasPermission(access.role, "inventory:archive_hard")) {
        return NextResponse.json({ error: "Forbidden: Cannot archive" }, { status: 403 });
      }
      patch.is_archived = row.is_archived;
    }

    if (Object.keys(patch).length === 0) continue;

    const { error } = await admin
      .from("design_variants")
      .update(patch)
      .eq("id", row.variant_id)
      .eq("shop_id", access.shopId);

    if (!error) {
      updatedIds.push(row.variant_id);
      if (patch.approval_status === "pending_approval") {
        pendingApprovalIds.push(row.variant_id);
      }
      await writeAuditLog({
        shopId: access.shopId,
        branchId: access.branchId,
        actorUserId: access.user.id,
        actorRole: access.role,
        action:
          row.cost_price !== undefined
            ? "cost_price.update"
            : patch.approval_status === "pending_approval"
              ? "price.pending_approval"
              : "price.update",
        entityType: "design_variant",
        entityId: row.variant_id,
        beforeJson: before,
        afterJson: patch,
        reason: parsed.data.reason ?? "Bulk price editor",
      });
    }
  }

  await invalidateInventoryCache({
    shopId: access.shopId,
    shopCode: access.shopCode,
    variantIds: updatedIds,
  });

  return NextResponse.json({
    updated_count: updatedIds.length,
    updated_ids: updatedIds,
    pending_approval_count: pendingApprovalIds.length,
    pending_approval_ids: pendingApprovalIds,
  });
}

export async function POST(req: Request) {
  const guard = await requireStaffAccess(req, "pricing:edit_sale");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const subCheck = await requireActiveSubscription(access.shopId);
  if (!subCheck.ok) return subCheck.response;

  const parsed = addonSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid service add-on payload" }, { status: 400 });
  }

  const { data, error } = await access.supabase
    .from("service_addons")
    .insert({
      shop_id: access.shopId,
      name: parsed.data.name,
      price: parsed.data.price,
      hsn_code: parsed.data.hsn_code || "9988",
      tax_rate: parsed.data.tax_rate ?? 0,
      is_active: true,
    })
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ addon: data }, { status: 201 });
}
