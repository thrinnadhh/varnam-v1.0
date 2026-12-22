import { NextResponse } from "next/server";
import { getStaffContext } from "@/lib/auth";
import { intakePairSchema } from "@/lib/validators";
import { hasPermission } from "@/lib/rbac/permissions";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import { invalidateInventoryCache } from "@/lib/cache";
import { recordAuditLog } from "@/lib/audit/logger";
import { mapRpcErrorToHttpStatus } from "@/lib/qr-tokens";

/**
 * POST /api/inventory/intake/pair
 * Atomically creates/reuses a design_variant and pairs 1..N physical dress_items
 * with available QR tags via the `pair_intake_batch` Postgres RPC (all-or-nothing).
 */
export async function POST(req: Request) {
  const auth = await getStaffContext(req, "inventory:intake");
  if (!auth.ok) return auth.response;

  const subCheck = await requireActiveSubscription(auth.ctx.shopId);
  if (!subCheck.ok) return subCheck.response;

  try {
    const body = await req.json();
    const parsed = intakePairSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid intake payload", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const input = parsed.data;
    const payload = {
      group_id: input.group_id,
      existing_variant_id: input.variant_id ?? null,
      color_label: input.color_label,
      image_urls: input.image_urls,
      retail_price: input.retail_price,
      cost_price: hasPermission(auth.ctx.role, "pricing:view_cost")
        ? (input.cost_price ?? null)
        : null,
      fabric_override: input.fabric_override ?? null,
      hsn_code: input.hsn_code ?? null,
      tax_rate: input.tax_rate ?? 0,
      pieces: input.pieces,
    };

    const { data, error } = await auth.supabase.rpc("pair_intake_batch", {
      p_shop_id: auth.ctx.shopId,
      p_payload: payload,
      p_actor_id: auth.ctx.userId,
    });

    if (error) {
      const mapped = mapRpcErrorToHttpStatus(error.message || "Intake pairing failed");
      return NextResponse.json({ error: mapped.error }, { status: mapped.status });
    }

    const result = (data ?? {}) as {
      variant_id: string;
      group_id: string;
      created_items?: unknown[];
      short_tokens?: string[];
    };

    // Set approval stamp status based on caller role
    if (result.variant_id) {
      const nowIso = new Date().toISOString();
      const isSales = auth.ctx.role === "salesperson";
      const { error: apprErr } = await auth.supabase
        .from("design_variants")
        .update({
          approval_status: isSales ? "pending_approval" : "approved",
          approved_by: isSales ? null : auth.ctx.userId,
          approved_at: isSales ? null : nowIso,
          submitted_price: input.retail_price,
          submitted_by: auth.ctx.userId,
          updated_at: nowIso,
        })
        .eq("id", result.variant_id)
        .eq("shop_id", auth.ctx.shopId);
      if (apprErr) {
        console.warn("[intake/pair] approval_status update warning:", apprErr.message);
      }
    }

    await Promise.all([
      invalidateInventoryCache({
        shopId: auth.ctx.shopId,
        shopCode: auth.ctx.shopCode,
        shortTokens: result.short_tokens ?? [],
        variantIds: result.variant_id ? [result.variant_id] : [],
        groupIds: result.group_id ? [result.group_id] : [input.group_id],
      }),
      recordAuditLog({
        shopId: auth.ctx.shopId,
        actorUserId: auth.ctx.userId,
        actorRole: auth.ctx.role,
        action: "qr_bound",
        entityType: "design_variant",
        entityId: result.variant_id,
        after: {
          variant_id: result.variant_id,
          group_id: result.group_id ?? input.group_id,
          count: result.created_items?.length ?? input.pieces.length,
          short_tokens: result.short_tokens ?? [],
        },
        summary: `Atomically paired ${result.created_items?.length ?? input.pieces.length} piece(s)`,
      }),
    ]);

    return NextResponse.json(
      {
        variant_id: result.variant_id,
        permanent_url: `/v/${result.variant_id}`,
        paired_items: result.created_items ?? [],
      },
      { status: 201 }
    );
  } catch (err) {
    console.error("POST /api/inventory/intake/pair error:", err);
    return NextResponse.json({ error: "Intake pairing failed" }, { status: 500 });
  }
}
