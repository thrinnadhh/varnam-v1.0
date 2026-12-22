import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import { invalidateInventoryCache } from "@/lib/cache";
import { recordAuditLog } from "@/lib/audit/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const returnV2Schema = z.object({
  invoice_id: z.string().uuid().optional(),
  invoice_item_id: z.string().uuid(),
  refund_method: z.enum(["cash", "upi", "store_credit"]).default("cash"),
  qr_tag_condition: z
    .enum(["intact_reattached", "already_unclipped", "lost_or_torn"])
    .default("lost_or_torn"),
  lookup_method: z
    .enum(["qr_scan", "transaction_id", "customer_phone", "tag_id"])
    .default("transaction_id"),
  reason: z.string().trim().max(240).optional(),
});

export async function POST(req: Request) {
  const guard = await requireStaffAccess(req, "billing:returns");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const subCheck = await requireActiveSubscription(access.shopId);
  if (!subCheck.ok) return subCheck.response;

  try {
    const body = await req.json();
    const parsed = returnV2Schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid return payload", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const admin = createAdminSupabaseClient();
    const { data, error } = await admin.rpc("process_item_return_v2", {
      p_shop_id: access.shopId,
      p_invoice_id: parsed.data.invoice_id ?? null,
      p_invoice_item_id: parsed.data.invoice_item_id,
      p_refund_method: parsed.data.refund_method,
      p_qr_tag_condition: parsed.data.qr_tag_condition,
      p_lookup_method: parsed.data.lookup_method,
      p_reason: parsed.data.reason ?? null,
      p_actor_id: access.user.id,
    });

    if (error) {
      const msg = error.message || "Return processing failed";
      const status = msg.includes("CONFLICT") || msg.includes("ALREADY_RETURNED") ? 409 : 400;
      return NextResponse.json({ error: msg }, { status });
    }

    const result = (data ?? {}) as {
      transaction_id?: string;
      refund_amount?: number;
      refund_method?: string;
      needs_new_qr?: boolean;
      variant_id?: string | null;
      short_tokens?: string[];
      group_ids?: string[];
    };

    await Promise.all([
      invalidateInventoryCache({
        shopId: access.shopId,
        shopCode: access.shopCode,
        shortTokens: result.short_tokens ?? [],
        variantIds: result.variant_id ? [result.variant_id] : [],
        groupIds: result.group_ids ?? [],
      }),
      recordAuditLog({
        shopId: access.shopId,
        branchId: access.branchId,
        actorUserId: access.user.id,
        actorRole: access.role,
        action: "item_returned",
        entityType: "invoice_return",
        entityId: parsed.data.invoice_item_id,
        displayCode: result.transaction_id ?? null,
        after: {
          transaction_id: result.transaction_id,
          refund_amount: result.refund_amount,
          refund_method: result.refund_method,
          qr_tag_condition: parsed.data.qr_tag_condition,
          needs_new_qr: result.needs_new_qr,
        },
        summary: `Returned item from ${result.transaction_id} · ₹${result.refund_amount} (${parsed.data.refund_method})`,
      }),
    ]);

    return NextResponse.json(result);
  } catch (err) {
    console.error("POST /api/billing/return error:", err);
    return NextResponse.json({ error: "Return processing failed" }, { status: 500 });
  }
}
