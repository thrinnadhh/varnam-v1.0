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
import {
  buildReceiptTemplateParams,
  getWhatsAppRuntimeConfig,
  sendWhatsAppTemplate,
} from "@/lib/whatsapp/cloud-api";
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
  due_at: z.string().trim().max(64).nullable().optional(),
  payment_note: z.string().trim().max(240).nullable().optional(),
  supply_type: z.enum(["intra_state", "inter_state"]).optional(),
  allow_empty_payments: z.boolean().optional(),
  discount_type: z.enum(["flat", "percent"]).optional(),
  discount_value: z.number().min(0).optional(),
  discount_amount: z.number().min(0).default(0),
  discount_pin: z.string().regex(/^\d{4}$/).optional().nullable(),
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
    .default([]),
}).refine(
  (d) => d.payments.length > 0 || d.allow_empty_payments === true,
  { message: "At least one payment entry is required unless allow_empty_payments is true.", path: ["payments"] }
);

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

    // Authoritative server-side discount override verification (never trust client booleans)
    let discountOverrideVerified = access.role === "owner";
    const manualDiscountRequested =
      parsed.data.discount_amount > 0 ||
      parsed.data.items.some((it) => (it.discount_amount ?? 0) > 0);

    if (!discountOverrideVerified && manualDiscountRequested && parsed.data.discount_pin) {
      const lockout = await checkPinLockout(access.shopId, access.user.id);
      if (lockout.locked) {
        return NextResponse.json(
          {
            error: {
              code: "PIN_LOCKED",
              message: `Too many failed PIN attempts. Try again in ${Math.ceil(lockout.retryAfterSec / 60)} min.`,
            },
          },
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

    const { data, error } = await admin.rpc("create_checkout_invoice", {
      p_shop_id: access.shopId,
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
      const rawMsg = error.message || "Checkout failed";
      if (rawMsg.includes("PARTIAL_PAYMENTS_DISABLED")) {
        return NextResponse.json(
          {
            error: {
              code: "PARTIAL_PAYMENTS_DISABLED",
              message: "Partial or advance payments are disabled for this shop.",
            },
          },
          { status: 403 }
        );
      }
      if (rawMsg.includes("CUSTOMER_DETAILS_REQUIRED_FOR_PARTIAL")) {
        return NextResponse.json(
          {
            error: {
              code: "CUSTOMER_DETAILS_REQUIRED_FOR_PARTIAL",
              message: "Customer name and valid 10-digit phone number are required for partial/credit bills.",
            },
          },
          { status: 400 }
        );
      }
      if (rawMsg.includes("DUE_DATE_REQUIRED_FOR_PARTIAL")) {
        return NextResponse.json(
          {
            error: {
              code: "DUE_DATE_REQUIRED_FOR_PARTIAL",
              message: "A valid due date & time is required for partial/credit bills.",
            },
          },
          { status: 400 }
        );
      }
      if (rawMsg.includes("MINIMUM_ADVANCE_REQUIRED")) {
        return NextResponse.json(
          {
            error: {
              code: "MINIMUM_ADVANCE_REQUIRED",
              message: "Advance payment is below the shop's minimum required percentage.",
            },
          },
          { status: 400 }
        );
      }
      if (rawMsg.includes("DISCOUNT_PIN_REQUIRED")) {
        return NextResponse.json(
          {
            error: {
              code: "DISCOUNT_PIN_REQUIRED",
              message: "Manager/Owner PIN is required to apply manual discounts.",
            },
          },
          { status: 403 }
        );
      }
      if (rawMsg.includes("DISCOUNT_LIMIT_EXCEEDED")) {
        return NextResponse.json(
          {
            error: {
              code: "DISCOUNT_LIMIT_EXCEEDED",
              message: rawMsg.replace(/^FORBIDDEN:\s*DISCOUNT_LIMIT_EXCEEDED\s*[—-]\s*/, ""),
            },
          },
          { status: 403 }
        );
      }
      const mapped = mapRpcErrorToHttpStatus(rawMsg);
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

      // Non-blocking WhatsApp Cloud API receipt (never fails checkout)
      if (parsed.data.customer_phone?.trim()) {
        void (async () => {
          try {
            const { data: waCfg } = await admin
              .from("shops")
              .select("whatsapp_mode, whatsapp_auto_send_receipt")
              .eq("id", access.shopId)
              .maybeSingle();
            if (waCfg?.whatsapp_mode === "cloud_api" && waCfg?.whatsapp_auto_send_receipt) {
              const waRuntime = getWhatsAppRuntimeConfig();
              const appOrigin = (process.env.NEXT_PUBLIC_APP_URL || "https://vastramqr.com").replace(/\/+$/, "");
              await sendWhatsAppTemplate({
                shopId: access.shopId,
                idempotencyKey: `receipt:${result.invoice_id}:${parsed.data.customer_phone!.replace(/\D/g, "")}`,
                eventType: "receipt",
                templateName: waRuntime.tplReceipt,
                recipientPhone: parsed.data.customer_phone!,
                referenceId: result.invoice_id,
                bodyParameters: buildReceiptTemplateParams({
                  shopName: access.shop.name,
                  invoiceNumber: result.invoice_number,
                  grandTotal: Number(result.grand_total ?? 0),
                  receiptUrl: `${appOrigin}/r/${result.public_token}`,
                }),
              });
            }
          } catch (waErr) {
            console.warn("[whatsapp] non-blocking receipt send skipped:", waErr);
          }
        })();
      }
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
