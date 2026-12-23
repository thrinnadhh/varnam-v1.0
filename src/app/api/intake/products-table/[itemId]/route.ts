import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import { recordAuditLog } from "@/lib/audit/logger";
import { invalidateInventoryCache } from "@/lib/cache";
import { hasPermission } from "@/lib/rbac/permissions";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const patchSchema = z.object({
  variant_name: z.string().trim().min(1).max(120).optional(),
  material: z.string().trim().max(80).nullable().optional(),
  size: z.string().trim().min(1).max(16).optional(),
  shelf_note: z.string().trim().max(120).nullable().optional(),
  retail_price: z.number().finite().positive("retail_price must be greater than 0").optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ itemId: string }> }
) {
  const guard = await requireStaffAccess(req, ["inventory:intake", "inventory:graph_view"]);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const subCheck = await requireActiveSubscription(access.shopId);
  if (!subCheck.ok) return subCheck.response;

  const admin = createAdminSupabaseClient();

  // Strict server-side table permission gate for salespersons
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

  const { itemId } = await context.params;
  const parsed = patchSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid update payload" }, { status: 400 });
  }

  const { data: before } = await admin
    .from("dress_items")
    .select("id, variant_id, size_code, shelf_note, qr_tags(short_token, display_code), design_variants(color_label, fabric_override, retail_price, group_id)")
    .eq("id", itemId)
    .eq("shop_id", access.shopId)
    .maybeSingle();

  if (!before) return NextResponse.json({ error: "Item not found" }, { status: 404 });

  // For salesperson, `read_write` (already verified above) permits updating `retail_price`.
  // `cost_price`, `supplier_name`, and `margin_pct` remain strictly uneditable and stripped.
  if (
    parsed.data.retail_price !== undefined &&
    access.role !== "salesperson" &&
    !hasPermission(access.role, "pricing:edit_sale")
  ) {
    return NextResponse.json(
      { error: "Forbidden: Missing permission (pricing:edit_sale)." },
      { status: 403 }
    );
  }

  const itemPatch: Record<string, unknown> = {};
  if (parsed.data.size !== undefined) itemPatch.size_code = parsed.data.size.toUpperCase();
  if (parsed.data.shelf_note !== undefined) itemPatch.shelf_note = parsed.data.shelf_note;

  if (Object.keys(itemPatch).length > 0) {
    await admin.from("dress_items").update(itemPatch).eq("id", itemId).eq("shop_id", access.shopId);
  }

  const varPatch: Record<string, unknown> = {};
  if (parsed.data.variant_name !== undefined) varPatch.color_label = parsed.data.variant_name;
  if (parsed.data.material !== undefined) varPatch.fabric_override = parsed.data.material;
  if (parsed.data.retail_price !== undefined) {
    varPatch.retail_price = parsed.data.retail_price;
    varPatch.updated_at = new Date().toISOString();
    if (access.role === "salesperson") {
      // Guardrail: any retail_price edit by salesperson MUST reset approval stamp
      varPatch.approval_status = "pending_approval";
      varPatch.approved_by = null;
      varPatch.approved_at = null;
      varPatch.submitted_price = parsed.data.retail_price;
      varPatch.submitted_by = access.user.id;
    } else if (access.role === "owner") {
      varPatch.approval_status = "approved";
      varPatch.approved_by = access.user.id;
      varPatch.approved_at = new Date().toISOString();
    } else if (access.role === "admin") {
      const canApprove = access.member.can_approve_prices !== false;
      varPatch.approval_status = canApprove ? "approved" : "pending_approval";
      varPatch.approved_by = canApprove ? access.user.id : null;
      varPatch.approved_at = canApprove ? new Date().toISOString() : null;
      if (!canApprove) {
        varPatch.submitted_price = parsed.data.retail_price;
        varPatch.submitted_by = access.user.id;
      }
    }
  }

  if (Object.keys(varPatch).length > 0) {
    await admin
      .from("design_variants")
      .update(varPatch)
      .eq("id", before.variant_id as string)
      .eq("shop_id", access.shopId);
  }

  const qrRel = before.qr_tags as { short_token?: string; display_code?: string } | Array<{ short_token?: string; display_code?: string }> | null;
  const qr = Array.isArray(qrRel) ? qrRel[0] : qrRel;
  const dvRel = before.design_variants as
    | { color_label?: string; fabric_override?: string | null; retail_price?: number; group_id?: string }
    | Array<{ color_label?: string; fabric_override?: string | null; retail_price?: number; group_id?: string }>
    | null;
  const dv = Array.isArray(dvRel) ? dvRel[0] : dvRel;

  const priceChanged =
    parsed.data.retail_price !== undefined &&
    Number(dv?.retail_price ?? NaN) !== Number(parsed.data.retail_price);

  await Promise.all([
    recordAuditLog({
      shopId: access.shopId,
      branchId: access.branchId,
      actorUserId: access.user.id,
      actorRole: access.role,
      action: priceChanged ? "price_updated" : "product_edited",
      entityType: "dress_item",
      entityId: itemId,
      displayCode: qr?.display_code ?? null,
      before: {
        size_code: before.size_code,
        shelf_note: before.shelf_note,
        color_label: dv?.color_label ?? null,
        fabric_override: dv?.fabric_override ?? null,
        retail_price: dv?.retail_price ?? null,
        display_code: qr?.display_code ?? null,
      },
      after: {
        ...itemPatch,
        ...varPatch,
        display_code: qr?.display_code ?? null,
      },
      summary: priceChanged
        ? `Price updated: ₹${dv?.retail_price ?? "—"} → ₹${parsed.data.retail_price}`
        : null,
    }),
    invalidateInventoryCache({
      shopId: access.shopId,
      shopCode: access.shopCode,
      shortTokens: qr?.short_token ? [qr.short_token] : [],
      variantIds: [before.variant_id as string],
      groupIds: dv?.group_id ? [dv.group_id] : [],
    }),
  ]);

  return NextResponse.json({ ok: true });
}
