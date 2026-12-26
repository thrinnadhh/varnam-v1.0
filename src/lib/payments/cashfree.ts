import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { cacheKeys } from "@/lib/cache";
import { safeDel } from "@/lib/redis";
import { getSaasPlanPrice, normalizeSaasBillingCycle, normalizeSaasPlanCode } from "@/lib/payments/plans";
import {
  buildPlanActivatedTemplateParams,
  getWhatsAppRuntimeConfig,
  sendWhatsAppTemplate,
} from "@/lib/whatsapp/cloud-api";

export type CashfreeEnv = "sandbox" | "production";

export interface CashfreeRuntimeConfig {
  env: CashfreeEnv;
  baseUrl: string;
  apiVersion: string;
  appId: string;
  secretKey: string;
  isConfigured: boolean;
  isPlaceholder: boolean;
}

const PLACEHOLDER_PATTERNS = [
  /^temp[_-]/i,
  /^placeholder/i,
  /^your[_-]/i,
  /^changeme/i,
  /^test_placeholder/i,
];

function isPlaceholderValue(value: string): boolean {
  if (!value) return true;
  return PLACEHOLDER_PATTERNS.some((re) => re.test(value.trim()));
}

export function getCashfreeRuntimeConfig(): CashfreeRuntimeConfig {
  const rawEnv = (process.env.CASHFREE_ENV || "sandbox").toLowerCase().trim();
  const env: CashfreeEnv = rawEnv === "production" || rawEnv === "prod" ? "production" : "sandbox";
  const baseUrl = env === "production" ? "https://api.cashfree.com/pg" : "https://sandbox.cashfree.com/pg";
  const apiVersion = (process.env.CASHFREE_API_VERSION || "2025-01-01").trim();
  const appId = (process.env.CASHFREE_APP_ID || "").trim();
  const secretKey = (process.env.CASHFREE_SECRET_KEY || "").trim();
  const isPlaceholder = isPlaceholderValue(appId) || isPlaceholderValue(secretKey);

  return {
    env,
    baseUrl,
    apiVersion,
    appId,
    secretKey,
    isConfigured: Boolean(appId && secretKey) && !isPlaceholder,
    isPlaceholder,
  };
}

export function getCashfreeClientMode(): CashfreeEnv {
  const mode = (process.env.NEXT_PUBLIC_CASHFREE_MODE || process.env.CASHFREE_ENV || "sandbox")
    .toLowerCase()
    .trim();
  return mode === "production" || mode === "prod" ? "production" : "sandbox";
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Pure Web Crypto HMAC-SHA256 webhook signature verifier (Cloudflare Workers compatible).
 * Computes Base64(HMAC-SHA256(secretKey, `${timestamp}${rawBody}`)) and checks ±5 min replay window.
 */
export async function verifyCashfreeWebhookSignature(params: {
  rawBody: string;
  signature: string | null | undefined;
  timestamp: string | null | undefined;
  secretKey: string;
  nowMs?: number;
  maxSkewMs?: number;
}): Promise<{ valid: boolean; reason?: string }> {
  const signature = (params.signature || "").trim();
  const timestamp = (params.timestamp || "").trim();
  if (!signature || !timestamp) {
    return { valid: false, reason: "Missing webhook signature headers" };
  }
  if (!params.secretKey) {
    return { valid: false, reason: "Cashfree secret key missing" };
  }

  const rawTs = Number(timestamp);
  if (!Number.isFinite(rawTs) || rawTs <= 0) {
    return { valid: false, reason: "Invalid webhook timestamp" };
  }

  const tsMs = rawTs < 1e12 ? rawTs * 1000 : rawTs;
  const nowMs = params.nowMs ?? Date.now();
  const maxSkewMs = params.maxSkewMs ?? 5 * 60 * 1000;
  if (Math.abs(nowMs - tsMs) > maxSkewMs) {
    return { valid: false, reason: "Webhook timestamp outside 5-minute replay window" };
  }

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(params.secretKey),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, encoder.encode(`${timestamp}${params.rawBody}`));
  const expectedBase64 = bytesToBase64(new Uint8Array(sigBuf));

  if (!constantTimeEqual(signature, expectedBase64)) {
    return { valid: false, reason: "Invalid webhook signature" };
  }

  return { valid: true };
}

export async function computeWebhookEventHash(
  signature: string,
  timestamp: string,
  rawBody: string
): Promise<string> {
  const data = new TextEncoder().encode(`${timestamp}:${signature}:${rawBody}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return bytesToHex(new Uint8Array(digest));
}

export function generateCashfreeOrderId(shopCode: string): string {
  const randBytes = new Uint8Array(3);
  crypto.getRandomValues(randBytes);
  const randHex = bytesToHex(randBytes).toUpperCase();
  const cleanCode = shopCode.replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 8) || "SHOP";
  return `vqr_${cleanCode}_${Date.now()}_${randHex}`;
}

export function computeStackedPeriodEnd(params: {
  currentExpiresAt: string | null | undefined;
  durationDays: number;
  nowMs?: number;
}): { periodStartIso: string; periodEndIso: string } {
  const nowMs = params.nowMs ?? Date.now();
  const currentMs = params.currentExpiresAt ? new Date(params.currentExpiresAt).getTime() : 0;
  const baseMs = Number.isFinite(currentMs) && currentMs > nowMs ? currentMs : nowMs;
  const endMs = baseMs + Math.max(1, params.durationDays) * 24 * 60 * 60 * 1000;
  return {
    periodStartIso: new Date(baseMs).toISOString(),
    periodEndIso: new Date(endMs).toISOString(),
  };
}

export async function createCashfreePgOrder(params: {
  config: CashfreeRuntimeConfig;
  orderId: string;
  amountInr: number;
  customerId: string;
  customerEmail: string;
  customerPhone: string;
  customerName: string;
  returnUrl: string;
  notifyUrl: string;
  orderNote: string;
}): Promise<{ ok: boolean; status: number; paymentSessionId?: string; cfOrderId?: string; error?: string }> {
  const res = await fetch(`${params.config.baseUrl}/orders`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-client-id": params.config.appId,
      "x-client-secret": params.config.secretKey,
      "x-api-version": params.config.apiVersion,
    },
    body: JSON.stringify({
      order_id: params.orderId,
      order_amount: Number(params.amountInr.toFixed(2)),
      order_currency: "INR",
      customer_details: {
        customer_id: params.customerId,
        customer_email: params.customerEmail,
        customer_phone: params.customerPhone,
        customer_name: params.customerName,
      },
      order_meta: {
        return_url: params.returnUrl,
        notify_url: params.notifyUrl,
      },
      order_note: params.orderNote,
    }),
  });

  const body = (await res.json().catch(() => ({}))) as {
    order_id?: string;
    payment_session_id?: string;
    message?: string;
  };

  if (!res.ok || !body.payment_session_id) {
    return {
      ok: false,
      status: res.status || 502,
      error: body.message || "Could not create Cashfree payment order.",
    };
  }

  return {
    ok: true,
    status: res.status,
    cfOrderId: body.order_id || params.orderId,
    paymentSessionId: body.payment_session_id,
  };
}

export async function fetchCashfreePgOrder(params: {
  config: CashfreeRuntimeConfig;
  orderId: string;
}): Promise<{
  ok: boolean;
  status: number;
  orderStatus?: string;
  orderAmount?: number;
  cfOrderId?: string;
  error?: string;
}> {
  const res = await fetch(`${params.config.baseUrl}/orders/${encodeURIComponent(params.orderId)}`, {
    method: "GET",
    headers: {
      "x-client-id": params.config.appId,
      "x-client-secret": params.config.secretKey,
      "x-api-version": params.config.apiVersion,
    },
  });

  const body = (await res.json().catch(() => ({}))) as {
    order_id?: string;
    order_status?: string;
    order_amount?: number;
    message?: string;
  };

  if (!res.ok) {
    return {
      ok: false,
      status: res.status || 502,
      error: body.message || "Failed to verify Cashfree order status.",
    };
  }

  return {
    ok: true,
    status: res.status,
    cfOrderId: body.order_id,
    orderStatus: body.order_status,
    orderAmount: Number(body.order_amount ?? 0),
  };
}

export async function activateShopPlanFromOrder(params: {
  cfOrderId: string;
  cfPaymentId?: string | null;
  webhookEventHash?: string | null;
}): Promise<{
  ok: boolean;
  alreadyProcessed?: boolean;
  error?: string;
  planCode?: string;
  billingCycle?: string;
  periodStart?: string | null;
  periodEnd?: string | null;
  shopId?: string;
}> {
  const admin = createAdminSupabaseClient();
  const { data: orderRow, error: orderErr } = await admin
    .from("saas_payment_orders")
    .select("id, shop_id, plan_code, billing_cycle, status")
    .eq("cf_order_id", params.cfOrderId)
    .maybeSingle();

  if (orderErr || !orderRow) {
    return { ok: false, error: orderErr?.message || "ORDER_NOT_FOUND" };
  }

  const planCode = normalizeSaasPlanCode(orderRow.plan_code as string) ?? "starter";
  const cycle = normalizeSaasBillingCycle(orderRow.billing_cycle as string) ?? "monthly";
  const { durationDays } = getSaasPlanPrice(planCode, cycle);

  const { data: rpcRes, error: rpcErr } = await admin.rpc("activate_shop_plan_from_order", {
    p_cf_order_id: params.cfOrderId,
    p_cf_payment_id: params.cfPaymentId ?? null,
    p_webhook_event_hash: params.webhookEventHash ?? null,
    p_duration_days: durationDays,
  });

  if (rpcErr) {
    console.error("activate_shop_plan_from_order error:", rpcErr);
    return { ok: false, error: rpcErr.message };
  }

  const out = (rpcRes ?? {}) as {
    ok?: boolean;
    already_processed?: boolean;
    shop_id?: string;
    plan_code?: string;
    billing_cycle?: string;
    period_start?: string | null;
    period_end?: string | null;
    error?: string;
  };

  if (!out.ok) {
    return { ok: false, error: out.error || "ACTIVATION_FAILED" };
  }

  await safeDel(cacheKeys.subShop(orderRow.shop_id as string));

  // Non-blocking WhatsApp notification on first activation only
  if (!out.already_processed && out.shop_id) {
    void (async () => {
      try {
        const { data: shop } = await admin
          .from("shops")
          .select("name, phone")
          .eq("id", out.shop_id!)
          .maybeSingle();
        if (shop?.phone) {
          const waCfg = getWhatsAppRuntimeConfig();
          const expiry = out.period_end
            ? new Date(out.period_end).toLocaleDateString("en-IN", {
                day: "2-digit",
                month: "short",
                year: "numeric",
              })
            : "Active";
          await sendWhatsAppTemplate({
            shopId: out.shop_id!,
            idempotencyKey: `plan_activated:${params.cfOrderId}`,
            eventType: "plan_activated",
            templateName: waCfg.tplPlanActivated,
            recipientPhone: shop.phone as string,
            referenceId: params.cfOrderId,
            bodyParameters: buildPlanActivatedTemplateParams({
              shopName: (shop.name as string) || "Boutique",
              planName: (out.plan_code || planCode).toUpperCase(),
              billingCycle: out.billing_cycle || cycle,
              expiryDate: expiry,
            }),
          });
        }
      } catch (waErr) {
        console.warn("[whatsapp] plan_activated notification skipped:", waErr);
      }
    })();
  }

  return {
    ok: true,
    alreadyProcessed: Boolean(out.already_processed),
    shopId: out.shop_id,
    planCode: out.plan_code,
    billingCycle: out.billing_cycle,
    periodStart: out.period_start,
    periodEnd: out.period_end,
  };
}

export const SANDBOX_SETUP_MESSAGE =
  "Payment gateway is in sandbox setup — configure valid Cashfree keys to initiate checkout";
