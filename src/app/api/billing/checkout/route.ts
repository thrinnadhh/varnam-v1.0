import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import { invalidateInventoryCache } from "@/lib/cache";
import { recordAuditLog } from "@/lib/audit/logger";
import { mapRpcErrorToHttpStatus } from "@/lib/qr-tokens";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import type { CheckoutRpcResult } from "@/types/database";

const checkoutV2Schema = z.object({
  idempotency_key: z.string().trim().min(8).max(120).optional(),
  store_credit_amount: z.number().min(0).optional(),
  exchange_from_return_id: z.string().uuid().nullable().optional(),
  customer_name: z.string().trim().max(120).nullable().optional(),
  customer_phone: z.string().trim().max(24).nullable().optional(),
  customer_email: z.string().trim().max(120).nullable().optional(),
  customer_gstin: z.string().trim().max(24).nullable().optional(),
  customer_notes: z.string().trim().max(240).nullable().optional(),
  is_walk_in: z.boolean().optional(),
  discount_type: z.enum(["flat", "percent"]).optional(),
  discount_value: z.number().min(0).optional(),
  discount_amount: z.number().min(0).default(0),
  coupon_code: z.string().trim().max(32).nullable().optional(),
  payment_mode: z.enum(["upi", "cash", "upi_cash", "card", "store_credit", "mixed"]).optional(),
  unclip_immediately: z.boolean().optional(),
  salesperson_id: z.string().uuid().nullable().optional(),
  items: z
    .array(
      z.object({
        dress_item_id: z.string().uuid().nullable().optional(),
        description: z.string().trim().min(1).max(160),
        size_code: z.string().trim().max(20).nullable().optional(),
        qty: z.number().int().min(1).default(1),
        unit_price: z.number().min(0),
        discount_amount: z.number().min(0).default(0),
        tax_rate: z.number().min(0).max(50).default(0),
      })
    )
    .min(1),
  payments: z
    .array(
      z.object({
        method: z.enum(["cash", "upi", "card", "store_credit"]),
        amount: z.number().positive(),
        reference_note: z.string().trim().max(120).optional(),
      })
    )
    .min(1),
});

export async function POST(req: Request) {
  const guard = await requireStaffAccess(req, "billing:checkout");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const subCheck = await requireActiveSubscription(access.shopId);
  if (!subCheck.ok) return subCheck.response;

  try {
    const body = await req.json();
    const parsed = checkoutV2Schema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid checkout payload", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const admin = createAdminSupabaseClient();

    // Check shop setting: require_salesperson_on_bill
    if (!parsed.data.salesperson_id) {
      const { data: shopCfg } = await admin
        .from("shops")
        .select("require_salesperson_on_bill")
        .eq("id", access.shopId)
        .maybeSingle();
      if (shopCfg?.require_salesperson_on_bill) {
        return NextResponse.json(
          { error: "SALESPERSON_REQUIRED: Please select the assisting salesperson before completing this bill." },
          { status: 400 }
        );
      }
    }

    // Validate store_credit_amount matches payments[method='store_credit'] sum (AUD-05)
    if (parsed.data.store_credit_amount !== undefined) {
      const scPaymentsSum = parsed.data.payments
        .filter((p) => p.method === "store_credit")
        .reduce((s, p) => s + p.amount, 0);
      if (Math.abs(parsed.data.store_credit_amount - scPaymentsSum) > 0.01) {
        return NextResponse.json(
          {
            error: "store_credit_amount must match the sum of store_credit payment rows.",
          },
          { status: 400 }
        );
      }
    }

    // Validate upi_cash split explicitly
    if (parsed.data.payment_mode === "upi_cash") {
      const upiAmt = parsed.data.payments
        .filter((p) => p.method === "upi")
        .reduce((s, p) => s + p.amount, 0);
      const cashAmt = parsed.data.payments
        .filter((p) => p.method === "cash")
        .reduce((s, p) => s + p.amount, 0);
      if (upiAmt <= 0 || cashAmt <= 0) {
        return NextResponse.json(
          { error: "UPI + Cash split requires both UPI and Cash amounts greater than ₹0." },
          { status: 400 }
        );
      }
    }

    const { data, error } = await admin.rpc("create_checkout_invoice", {
      p_shop_id: access.shopId,
      p_payload: {
        ...parsed.data,
        branch_id: access.branchId ?? access.shopId,
        bill_discount_amount: parsed.data.discount_amount,
      },
      p_actor_id: access.user.id,
    });

    if (error) {
      const mapped = mapRpcErrorToHttpStatus(error.message || "Checkout failed");
      return NextResponse.json({ error: mapped.error }, { status: mapped.status });
    }

    const result = data as CheckoutRpcResult & {
      transaction_id: string;
      payment_mode?: string;
      unclipped_immediately?: boolean;
      store_credit_applied?: number;
      idempotent_replay?: boolean;
    };

    if (!result.idempotent_replay) {
      await Promise.all([
        invalidateInventoryCache({
          shopId: access.shopId,
          shopCode: access.shopCode,
          shortTokens: result.short_tokens,
          variantIds: result.variant_ids,
          groupIds: result.group_ids,
        }),
        recordAuditLog({
          shopId: access.shopId,
          branchId: access.branchId,
          actorUserId: access.user.id,
          actorRole: access.role,
          action: "checkout_completed",
          entityType: "invoice",
          entityId: result.invoice_id,
          displayCode: result.transaction_id,
          after: {
            transaction_id: result.transaction_id,
            invoice_number: result.invoice_number,
            grand_total: result.grand_total,
            discount_amount: parsed.data.discount_amount,
            store_credit_applied: result.store_credit_applied ?? 0,
            payment_mode: result.payment_mode,
            unclipped_immediately: result.unclipped_immediately,
          },
          summary: `Billed ${result.transaction_id} · ₹${result.grand_total}`,
        }),
      ]);
    }

    return NextResponse.json(
      {
        ...result,
        receipt_url: `/r/${result.public_token}`,
      },
      { status: result.idempotent_replay ? 200 : 201 }
    );
  } catch (err) {
    console.error("POST /api/billing/checkout error:", err);
    return NextResponse.json({ error: "Checkout failed" }, { status: 500 });
  }
}
