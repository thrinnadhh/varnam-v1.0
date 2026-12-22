import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import { hasPermission } from "@/lib/rbac/permissions";
import { invalidateInventoryCache } from "@/lib/cache";
import { recordAuditLog } from "@/lib/audit/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const importSchema = z.object({
  column_mapping: z.record(z.string(), z.string()),
  rows: z.array(z.record(z.string(), z.unknown())).min(1).max(500),
  auto_assign_qr: z.boolean().optional(),
});

function pickField(
  row: Record<string, string>,
  mapping: Record<string, string>,
  field: string
): string {
  const mappedCol = mapping[field]?.trim().toLowerCase();
  if (!mappedCol) return "";
  return (row[mappedCol] ?? "").trim();
}

export async function POST(req: Request) {
  const guard = await requireStaffAccess(req, "inventory:intake");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const subCheck = await requireActiveSubscription(access.shopId);
  if (!subCheck.ok) return subCheck.response;

  const parsed = importSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid CSV import payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  // Normalize mapping keys and values to lowercase
  const mapping: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed.data.column_mapping)) {
    mapping[k.trim().toLowerCase()] = String(v).trim().toLowerCase();
  }

  // Quota pre-check
  if (subCheck.subscription) {
    const remaining =
      subCheck.subscription.max_active_dresses - subCheck.subscription.active_dresses_count;
    if (parsed.data.rows.length > remaining) {
      return NextResponse.json(
        {
          error: {
            code: "QUOTA_EXCEEDED",
            message: `Import has ${parsed.data.rows.length} rows, but only ${Math.max(0, remaining)} active dress slots remain.`,
            remaining_slots: Math.max(0, remaining),
          },
        },
        { status: 409 }
      );
    }
  }

  const canViewCost = hasPermission(access.role, "pricing:view_cost");
  const admin = createAdminSupabaseClient();

  const errors: Array<{ row_index: number; reason: string }> = [];
  const createdItemIds: string[] = [];
  const shortTokens: string[] = [];

  for (let i = 0; i < parsed.data.rows.length; i++) {
    // Normalize every row key to lowercase
    const raw = parsed.data.rows[i];
    const row: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw)) {
      row[k.trim().toLowerCase()] = v == null ? "" : String(v);
    }

    try {
      const groupName = pickField(row, mapping, "group_name");
      const variantName = pickField(row, mapping, "variant_name") || pickField(row, mapping, "color");
      const material = pickField(row, mapping, "material");
      const size = (pickField(row, mapping, "size") || "FREE").toUpperCase();
      const priceRaw = pickField(row, mapping, "retail_price").replace(/[₹,\s]/g, "");
      const retailPrice = Number(priceRaw);
      const shelfNote = pickField(row, mapping, "shelf_note") || null;
      const qrCodeRaw = pickField(row, mapping, "qr_code");
      const imageUrl = pickField(row, mapping, "image_url");

      // Strict role strip: ignore any cost_price column for salesperson/admin without permission
      const costRaw = canViewCost ? pickField(row, mapping, "cost_price").replace(/[₹,\s]/g, "") : "";
      const costPrice = costRaw && Number.isFinite(Number(costRaw)) ? Number(costRaw) : null;

      if (!groupName || !variantName || !Number.isFinite(retailPrice) || retailPrice < 0) {
        errors.push({
          row_index: i + 1,
          reason: "Missing required group_name, variant_name, or valid retail_price",
        });
        continue;
      }

      // Find or create dress_group
      const { data: existingGrp } = await admin
        .from("dress_groups")
        .select("id")
        .eq("shop_id", access.shopId)
        .ilike("title", groupName)
        .maybeSingle();

      let groupId = existingGrp?.id as string | undefined;
      if (!groupId) {
        const { data: createdGrp, error: grpErr } = await admin.rpc("create_dress_group", {
          p_shop_id: access.shopId,
          p_title: groupName,
          p_category: null,
          p_fabric_note: material || null,
          p_base_price: retailPrice,
        });
        if (grpErr || !createdGrp) {
          errors.push({ row_index: i + 1, reason: grpErr?.message || "Failed to create group" });
          continue;
        }
        groupId = (createdGrp as { id: string }).id;
      }

      // Find or create design_variant
      const { data: existingVar } = await admin
        .from("design_variants")
        .select("id")
        .eq("shop_id", access.shopId)
        .eq("group_id", groupId)
        .ilike("color_label", variantName)
        .maybeSingle();

      let variantId = existingVar?.id as string | undefined;
      if (!variantId) {
        const imageUrls =
          imageUrl && (imageUrl.startsWith("https://") || imageUrl.startsWith("http://"))
            ? [imageUrl]
            : ["https://placehold.co/600x800/f3ede4/78716c?text=Needs+Photo"];

        const isSales = access.role === "salesperson";
        const { data: createdVar, error: varErr } = await admin
          .from("design_variants")
          .insert({
            shop_id: access.shopId,
            group_id: groupId,
            origin_group_id: groupId,
            color_label: variantName,
            image_urls: imageUrls,
            retail_price: retailPrice,
            cost_price: costPrice,
            fabric_override: material || null,
            approval_status: isSales ? "pending_approval" : "approved",
            approved_by: isSales ? null : access.user.id,
            approved_at: isSales ? null : new Date().toISOString(),
            submitted_price: retailPrice,
            submitted_by: access.user.id,
          })
          .select("id")
          .single();

        if (varErr || !createdVar) {
          errors.push({ row_index: i + 1, reason: varErr?.message || "Failed to create variant" });
          continue;
        }
        variantId = createdVar.id as string;
      }

      // Insert dress_item (quota trigger enforced atomically inside Postgres)
      const { data: item, error: itemErr } = await admin
        .from("dress_items")
        .insert({
          shop_id: access.shopId,
          variant_id: variantId,
          size_code: size,
          shelf_note: shelfNote,
          status: "available",
        })
        .select("id")
        .single();

      if (itemErr || !item) {
        errors.push({ row_index: i + 1, reason: itemErr?.message || "Failed to insert item" });
        continue;
      }

      createdItemIds.push(item.id as string);

      // Optional QR binding
      if (qrCodeRaw) {
        const cleaned = qrCodeRaw.trim().toUpperCase();
        const identifier = /^\d{1,6}$/.test(cleaned)
          ? `${access.shopCode}-${cleaned.padStart(Math.max(4, cleaned.length), "0")}`
          : cleaned;
        const { data: bindData, error: bindErr } = await admin.rpc("bind_qr_tag_to_item", {
          p_shop_id: access.shopId,
          p_branch_id: access.branchId,
          p_item_id: item.id,
          p_mode: "manual_id",
          p_identifier: identifier,
          p_replace_old_status: "available",
          p_actor_user_id: access.user.id,
        });
        if (bindErr) {
          errors.push({
            row_index: i + 1,
            reason: `Item created, QR bind failed: ${bindErr.message}`,
          });
        } else if ((bindData as { new_short_token?: string })?.new_short_token) {
          shortTokens.push((bindData as { new_short_token: string }).new_short_token);
        }
      } else if (parsed.data.auto_assign_qr) {
        const { data: bindData } = await admin.rpc("bind_qr_tag_to_item", {
          p_shop_id: access.shopId,
          p_branch_id: access.branchId,
          p_item_id: item.id,
          p_mode: "auto_assign",
          p_identifier: null,
          p_replace_old_status: "available",
          p_actor_user_id: access.user.id,
        });
        if ((bindData as { new_short_token?: string })?.new_short_token) {
          shortTokens.push((bindData as { new_short_token: string }).new_short_token);
        }
      }
    } catch (err) {
      errors.push({
        row_index: i + 1,
        reason: err instanceof Error ? err.message : "Row import error",
      });
    }
  }

  await Promise.all([
    invalidateInventoryCache({
      shopId: access.shopId,
      shopCode: access.shopCode,
      shortTokens,
    }),
    recordAuditLog({
      shopId: access.shopId,
      branchId: access.branchId,
      actorUserId: access.user.id,
      actorRole: access.role,
      action: "csv_imported",
      entityType: "csv_batch",
      after: {
        imported_count: createdItemIds.length,
        failed_count: errors.length,
        auto_assign_qr: Boolean(parsed.data.auto_assign_qr),
      },
      summary: `CSV imported ${createdItemIds.length} item(s) (${errors.length} failed)`,
    }),
  ]);

  return NextResponse.json({
    imported_count: createdItemIds.length,
    failed_count: errors.length,
    errors,
    created_item_ids: createdItemIds,
  });
}
