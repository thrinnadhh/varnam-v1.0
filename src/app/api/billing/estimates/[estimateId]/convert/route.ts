import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import {
  checkPinLockout,
  clearPinFailures,
  invalidateInventoryCache,
  MAX_PIN_ATTEMPTS,
  recordPinFailure,
} from "@/lib/cache";
import { verifyPinHash } from "@/lib/pin-hash";
import { recordAuditLog } from "@/lib/audit/logger";
import { mapRpcErrorToHttpStatus } from "@/lib/qr-tokens";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import type { CheckoutRpcResult } from "@/types/database";

const convertSchema = z.object({
  payment_mode: z.enum(["upi", "cash", "upi_cash", "card", "store_credit", "mixed"]).optional(),
  discount_amount: z.number().min(0).default(0),
  discount_pin: z.string().regex(/^\d{4}$/).optional().nullable(),
  coupon_code: z.string().trim().max(32).nullable().optional(),
  due_at: z.string().trim().max(64).nullable().optional(),
  payment_note: z.string().trim().max(240).nullable().optional(),
  supply_type: z.enum(["intra_state", "inter_state"]).optional(),
  customer_name: z.string().trim().max(120).nullable().optional(),
  customer_phone: z.string().trim().max(24).nullable().optional(),
  customer_gstin: z.string().trim().max(24).nullable().optional(),
  allow_empty_payments: z.boolean().optional(),
  unclip_immediately: z.boolean().optional(),
  payments: z
    .array(
      z.object({
        method: z.enum(["cash", "upi", "card", "store_credit"]),
        amount: z.number().positive(),
        reference_note: z.string().trim().max(120).optional(),
      })
    )
    .default([]),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ estimateId: string }> }
) {
  const guard = await requireStaffAccess(req, "billing:checkout");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const subCheck = await requireActiveSubscription(access.shopId);
  if (!subCheck.ok) return subCheck.response;

  const { estimateId } = await context.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(estimateId)) {
    return NextResponse.json({ error: "Invalid estimate ID" }, { status: 400 });
  }

  const parsed = convertSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid conversion payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const admin = createAdminSupabaseClient();
  const { data: est } = await admin
    .from("estimates")
    .select("id, shop_id, branch_id, estimate_number, status")
    .eq("id", estimateId)
    .eq("shop_id", access.shopId)
    .maybeSingle();

  if (!est) {
    return NextResponse.json({ error: "Estimate not found" }, { status: 404 });
  }
  if (access.role !== "owner" && est.branch_id && est.branch_id !== access.branchId) {
    return NextResponse.json(
      { error: "Forbidden: Cannot convert an estimate from another branch." },
      { status: 403 }
    );
  }

  let discountOverrideVerified = access.role === "owner";
  if (!discountOverrideVerified && parsed.data.discount_amount > 0 && parsed.data.discount_pin) {
    const lockout = await checkPinLockout(access.shopId, access.user.id);
    if (lockout.locked) {
      return NextResponse.json(
        { error: { code: "PIN_LOCKED", message: "Too many failed PIN attempts. Try again later." } },
        { status: 429, headers: { "Retry-After": String(lockout.retryAfterSec) } }
      );
    }

    const { data: shopPin } = await admin
      .from("shops")
      .select("staff_pin_hash")
      .eq("id", access.shopId)
      .maybeSingle();

    if (shopPin?.staff_pin_hash && verifyPinHash(parsed.data.discount_pin, shopPin.staff_pin_hash)) {
      discountOverrideVerified = true;
      await clearPinFailures(access.shopId, access.user.id);
    } else if (shopPin?.staff_pin_hash) {
      const fail = await recordPinFailure(access.shopId, access.user.id);
      const remaining = Math.max(0, MAX_PIN_ATTEMPTS - fail.attempts);
      return NextResponse.json(
        {
          error: {
            code: fail.locked ? "PIN_LOCKED" : "INVALID_DISCOUNT_PIN",
            message: fail.locked
              ? "PIN locked for 15 minutes due to repeated failures."
              : `Incorrect manager PIN (${remaining} attempt${remaining === 1 ? "" : "s"} left).`,
          },
        },
        { status: fail.locked ? 429 : 403 }
      );
    }
  }

  const collectedByName =
    (typeof access.user.user_metadata?.full_name === "string" && access.user.user_metadata.full_name.trim()) ||
    access.user.email ||
    access.role;

  const { data, error } = await admin.rpc("convert_estimate_to_invoice", {
    p_shop_id: access.shopId,
    p_estimate_id: estimateId,
    p_payload: {
      ...parsed.data,
      branch_id: access.branchId ?? access.shopId,
      bill_discount_amount: parsed.data.discount_amount,
      collected_by_name: collectedByName,
    },
    p_actor_id: access.user.id,
    p_discount_override_verified: discountOverrideVerified,
  });

  if (error) {
    const rawMsg = error.message || "Estimate conversion failed";
    if (rawMsg.includes("ESTIMATE_NOT_OPEN")) {
      return NextResponse.json(
        { error: { code: "ESTIMATE_NOT_OPEN", message: "This estimate is no longer open for conversion." } },
        { status: 409 }
      );
    }
    const mapped = mapRpcErrorToHttpStatus(rawMsg);
    return NextResponse.json({ error: mapped.error }, { status: mapped.status });
  }

  const result = data as CheckoutRpcResult & {
    transaction_id?: string;
    payment_status?: string;
    amount_paid?: number;
    balance_due?: number;
  };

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
      action: "estimate_converted",
      entityType: "estimate",
      entityId: estimateId,
      displayCode: est.estimate_number as string,
      after: {
        estimate_number: est.estimate_number,
        invoice_id: result.invoice_id,
        invoice_number: result.invoice_number,
        grand_total: result.grand_total,
      },
      summary: `Converted ${est.estimate_number} to ${result.invoice_number}`,
    }),
  ]);

  return NextResponse.json(
    {
      ...result,
      receipt_url: `/r/${result.public_token}`,
    },
    { status: 201 }
  );
}
