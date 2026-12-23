import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import { invalidateInventoryCache } from "@/lib/cache";
import { recordAuditLog } from "@/lib/audit/logger";
import { applyBulkPriceMath, validateBulkPriceSpec } from "@/lib/pricing/bulk-math";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const bulkPriceSchema = z.object({
  itemIds: z.array(z.string().uuid()).min(1).max(500),
  operator: z.enum(["+", "-", "*", "/"]),
  operand: z.number().finite(),
  rounding: z.enum(["nearest_1", "ceil_10", "ceil_50", "exact_2"]).default("nearest_1"),
  targetField: z.enum(["mrp", "selling_price", "both"]).optional().default("selling_price"),
});

export async function POST(req: Request) {
  const guard = await requireStaffAccess(req, ["inventory:intake", "inventory:graph_view"]);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const subCheck = await requireActiveSubscription(access.shopId);
  if (!subCheck.ok) return subCheck.response;

  const parsed = bulkPriceSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_PAYLOAD",
          message: parsed.error.issues[0]?.message || "Invalid bulk price payload.",
        },
      },
      { status: 400 }
    );
  }

  const { itemIds, operator, operand, rounding } = parsed.data;
  const specErr = validateBulkPriceSpec({ operator, operand, rounding });
  if (specErr) {
    return NextResponse.json(
      { error: { code: "INVALID_MATH_OPERATION", message: specErr } },
      { status: 400 }
    );
  }

  const admin = createAdminSupabaseClient();

  // Strict server-side edit gate for salespersons
  if (access.role === "salesperson") {
    const { data: mem } = await admin
      .from("shop_members")
      .select("product_table_access")
      .eq("shop_id", access.shopId)
      .eq("user_id", access.user.id)
      .maybeSingle();

    if (mem?.product_table_access !== "read_write") {
      return NextResponse.json(
        {
          error: {
            code: "EDIT_PERMISSION_REQUIRED",
            message: "Read-only access. Ask an Admin or Owner to grant Read & Write table permission.",
          },
        },
        { status: 403 }
      );
    }
  }

  // Fetch authoritative DB rows scoped strictly to caller's shop
  const { data: items, error: fetchErr } = await admin
    .from("dress_items")
    .select("id, variant_id, qr_tags(short_token), design_variants(id, group_id, retail_price)")
    .eq("shop_id", access.shopId)
    .in("id", itemIds);

  if (fetchErr) {
    return NextResponse.json({ error: fetchErr.message }, { status: 400 });
  }
  if (!items || items.length === 0) {
    return NextResponse.json(
      { error: { code: "NOT_FOUND", message: "No matching products found in this boutique." } },
      { status: 404 }
    );
  }

  // Deduplicate by variant_id (since retail_price lives on design_variants)
  const variantMap = new Map<
    string,
    { id: string; groupId: string | null; oldPrice: number; newPrice: number }
  >();
  const shortTokens: string[] = [];
  const rowErrors: Array<{ itemId: string; reason: string }> = [];

  for (const it of items) {
    const qrRel = it.qr_tags as { short_token?: string } | Array<{ short_token?: string }> | null;
    const qr = Array.isArray(qrRel) ? qrRel[0] : qrRel;
    if (qr?.short_token) shortTokens.push(qr.short_token);

    const dvRel = it.design_variants as
      | { id: string; group_id?: string | null; retail_price?: number }
      | Array<{ id: string; group_id?: string | null; retail_price?: number }>
      | null;
    const dv = Array.isArray(dvRel) ? dvRel[0] : dvRel;
    if (!dv?.id) continue;

    if (variantMap.has(dv.id)) continue;

    const currentPrice = Number(dv.retail_price ?? 0);
    const calc = applyBulkPriceMath(currentPrice, { operator, operand, rounding });
    if (!calc.ok || calc.value === null) {
      rowErrors.push({
        itemId: it.id as string,
        reason: calc.error || "Resulting price must be greater than ₹0.",
      });
      continue;
    }

    variantMap.set(dv.id, {
      id: dv.id,
      groupId: dv.group_id ?? null,
      oldPrice: currentPrice,
      newPrice: calc.value,
    });
  }

  if (rowErrors.length > 0) {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_RESULT_PRICE",
          message: `${rowErrors.length} item(s) would result in an invalid price (≤ ₹0). No changes were saved.`,
          details: rowErrors,
        },
      },
      { status: 400 }
    );
  }

  const requiresApproval =
    access.role === "salesperson" ||
    (access.role === "admin" && access.member.can_approve_prices === false);
  const approvalStatus = requiresApproval ? "pending_approval" : "approved";
  const nowIso = new Date().toISOString();

  const updatedIds: string[] = [];
  const groupIds: string[] = [];

  for (const v of variantMap.values()) {
    const patch: Record<string, unknown> = {
      retail_price: v.newPrice,
      approval_status: approvalStatus,
      updated_at: nowIso,
      ...(requiresApproval
        ? {
            approved_by: null,
            approved_at: null,
            submitted_price: v.newPrice,
            submitted_by: access.user.id,
          }
        : {
            approved_by: access.user.id,
            approved_at: nowIso,
          }),
    };

    const { error: updErr } = await admin
      .from("design_variants")
      .update(patch)
      .eq("id", v.id)
      .eq("shop_id", access.shopId);

    if (updErr) {
      return NextResponse.json(
        { error: { code: "UPDATE_FAILED", message: updErr.message } },
        { status: 400 }
      );
    }

    updatedIds.push(v.id);
    if (v.groupId) groupIds.push(v.groupId);
  }

  await Promise.all([
    invalidateInventoryCache({
      shopId: access.shopId,
      shopCode: access.shopCode,
      shortTokens,
      variantIds: updatedIds,
      groupIds,
    }),
    recordAuditLog({
      shopId: access.shopId,
      branchId: access.branchId,
      actorUserId: access.user.id,
      actorRole: access.role,
      action: "bulk_price_updated",
      entityType: "design_variant",
      entityId: `bulk:${updatedIds.length}`,
      after: {
        operator,
        operand,
        rounding,
        updated_variants: updatedIds.length,
        selected_items: items.length,
        approval_status: approvalStatus,
      },
      summary: `Bulk price ${operator} ${operand} (${rounding}) on ${updatedIds.length} variant(s) → ${approvalStatus}`,
    }),
  ]);

  return NextResponse.json({
    ok: true,
    updated_count: updatedIds.length,
    selected_items: items.length,
    approval_status: approvalStatus,
  });
}
