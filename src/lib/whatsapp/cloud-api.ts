import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export type WhatsAppEventType = "receipt" | "alteration_ready" | "plan_activated" | "test";
export type WhatsAppDeliveryStatus =
  | "queued"
  | "sent"
  | "delivered"
  | "read"
  | "failed"
  | "skipped_unconfigured";

export interface WhatsAppRuntimeConfig {
  enabled: boolean;
  apiVersion: string;
  phoneNumberId: string;
  wabaId: string;
  accessToken: string;
  appSecret: string;
  verifyToken: string;
  tplReceipt: string;
  tplAlterationReady: string;
  tplPlanActivated: string;
  isConfigured: boolean;
  isPlaceholder: boolean;
}

const PLACEHOLDER_RE = /^(temp[_-]|placeholder|your[_-]|changeme)/i;

function isPlaceholder(v: string): boolean {
  return !v || PLACEHOLDER_RE.test(v.trim());
}

export function getWhatsAppRuntimeConfig(): WhatsAppRuntimeConfig {
  const enabled = (process.env.WHATSAPP_ENABLED || "false").toLowerCase().trim() === "true";
  const apiVersion = (process.env.WHATSAPP_API_VERSION || "v22.0").trim();
  const phoneNumberId = (process.env.WHATSAPP_PHONE_NUMBER_ID || "").trim();
  const wabaId = (process.env.WHATSAPP_WABA_ID || "").trim();
  const accessToken = (process.env.WHATSAPP_ACCESS_TOKEN || "").trim();
  const appSecret = (process.env.WHATSAPP_APP_SECRET || "").trim();
  const verifyToken = (process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || "").trim();
  const tplReceipt = (process.env.WHATSAPP_TPL_RECEIPT || "vastram_digital_receipt").trim();
  const tplAlterationReady = (
    process.env.WHATSAPP_TPL_ALTERATION_READY || "vastram_alteration_ready"
  ).trim();
  const tplPlanActivated = (
    process.env.WHATSAPP_TPL_PLAN_ACTIVATED || "vastram_plan_activated"
  ).trim();

  const placeholder =
    isPlaceholder(phoneNumberId) || isPlaceholder(accessToken) || isPlaceholder(appSecret);

  return {
    enabled,
    apiVersion,
    phoneNumberId,
    wabaId,
    accessToken,
    appSecret,
    verifyToken,
    tplReceipt,
    tplAlterationReady,
    tplPlanActivated,
    isConfigured: enabled && !placeholder,
    isPlaceholder: placeholder,
  };
}

/**
 * Normalizes an Indian mobile number to `91XXXXXXXXXX`.
 * Returns `null` for invalid or short numbers without calling Meta.
 */
export function normalizeIndianWhatsAppPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (/^[6-9]\d{9}$/.test(digits)) return `91${digits}`;
  if (/^0[6-9]\d{9}$/.test(digits)) return `91${digits.slice(1)}`;
  if (/^91[6-9]\d{9}$/.test(digits)) return digits;
  return null;
}

const STATUS_RANK: Record<WhatsAppDeliveryStatus, number> = {
  skipped_unconfigured: 0,
  queued: 1,
  sent: 2,
  delivered: 3,
  read: 4,
  failed: 5,
};

/**
 * Monotonic status progression guard:
 * `read` never regresses to `delivered`/`sent`, and `delivered` never regresses to `sent`.
 */
export function shouldAdvanceWhatsAppStatus(
  current: string | null | undefined,
  next: WhatsAppDeliveryStatus
): boolean {
  const cur = (current || "queued") as WhatsAppDeliveryStatus;
  if (cur === "read" && (next === "sent" || next === "delivered" || next === "queued")) {
    return false;
  }
  if (cur === "delivered" && (next === "sent" || next === "queued")) {
    return false;
  }
  if (cur === next) return false;
  return (STATUS_RANK[next] ?? 0) >= (STATUS_RANK[cur] ?? 0) || next === "failed";
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Pure Web Crypto HMAC-SHA256 verifier for Meta `x-hub-signature-256` (`sha256=<hex>`).
 */
export async function verifyMetaWebhookSignature(params: {
  rawBody: string;
  signatureHeader: string | null | undefined;
  appSecret: string;
}): Promise<{ valid: boolean; reason?: string }> {
  const header = (params.signatureHeader || "").trim();
  if (!header) return { valid: false, reason: "Missing x-hub-signature-256 header" };
  if (!header.startsWith("sha256=")) {
    return { valid: false, reason: "Invalid signature prefix" };
  }
  if (!params.appSecret) {
    return { valid: false, reason: "Meta app secret not configured" };
  }

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(params.appSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, encoder.encode(params.rawBody));
  const expected = `sha256=${bytesToHex(new Uint8Array(sigBuf))}`;

  if (!constantTimeEqual(header.toLowerCase(), expected.toLowerCase())) {
    return { valid: false, reason: "Invalid webhook signature" };
  }
  return { valid: true };
}

export function formatInrPlain(amount: number): string {
  return `₹${Number(amount || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function buildReceiptTemplateParams(input: {
  shopName: string;
  invoiceNumber: string;
  grandTotal: number;
  receiptUrl: string;
}): string[] {
  return [
    input.shopName,
    input.invoiceNumber,
    formatInrPlain(input.grandTotal),
    input.receiptUrl,
  ];
}

export function buildAlterationReadyTemplateParams(input: {
  shopName: string;
  customerName: string;
  refLabel: string;
  shopPhone: string;
}): string[] {
  return [input.shopName, input.customerName, input.refLabel, input.shopPhone];
}

export function buildPlanActivatedTemplateParams(input: {
  shopName: string;
  planName: string;
  billingCycle: string;
  expiryDate: string;
}): string[] {
  return [input.shopName, input.planName, input.billingCycle, input.expiryDate];
}

export interface SendWhatsAppTemplateResult {
  status: WhatsAppDeliveryStatus;
  provider_message_id?: string | null;
  skipped?: boolean;
  already_sent?: boolean;
  error_code?: string | null;
  error_message?: string | null;
}

/**
 * Idempotent, non-throwing WhatsApp Cloud API utility template sender.
 * Never breaks checkout or payment activation if Meta is unconfigured or unavailable.
 */
export async function sendWhatsAppTemplate(params: {
  shopId: string;
  idempotencyKey: string;
  eventType: WhatsAppEventType;
  templateName: string;
  recipientPhone: string;
  bodyParameters: string[];
  referenceId?: string | null;
  languageCode?: string;
}): Promise<SendWhatsAppTemplateResult> {
  const normalizedPhone = normalizeIndianWhatsAppPhone(params.recipientPhone);
  if (!normalizedPhone) {
    return {
      status: "failed",
      error_code: "INVALID_PHONE",
      error_message: "Invalid Indian mobile number",
    };
  }

  try {
    const admin = createAdminSupabaseClient();

    // 1. Check idempotency key first — never double-send on retries/double-clicks
    const { data: existing } = await admin
      .from("whatsapp_message_logs")
      .select("id, status, provider_message_id, error_code, error_message")
      .eq("idempotency_key", params.idempotencyKey)
      .maybeSingle();

    if (
      existing &&
      (existing.status === "sent" || existing.status === "delivered" || existing.status === "read")
    ) {
      return {
        status: existing.status as WhatsAppDeliveryStatus,
        provider_message_id: (existing.provider_message_id as string | null) ?? null,
        already_sent: true,
      };
    }

    const config = getWhatsAppRuntimeConfig();
    if (!config.isConfigured) {
      const reason = !config.enabled
        ? "WHATSAPP_ENABLED is false"
        : "Placeholder Meta WhatsApp credentials active";
      if (!existing) {
        await admin.from("whatsapp_message_logs").insert({
          shop_id: params.shopId,
          idempotency_key: params.idempotencyKey,
          event_type: params.eventType,
          template_name: params.templateName,
          recipient_phone: normalizedPhone,
          reference_id: params.referenceId ?? null,
          status: "skipped_unconfigured",
          error_message: reason,
        });
      }
      return {
        status: "skipped_unconfigured",
        skipped: true,
        error_message: reason,
      };
    }

    // 2. Call Meta Graph API (Workers-native fetch)
    const endpoint = `https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/messages`;
    const metaPayload = {
      messaging_product: "whatsapp",
      to: normalizedPhone,
      type: "template",
      template: {
        name: params.templateName,
        language: { code: params.languageCode || "en" },
        components: [
          {
            type: "body",
            parameters: params.bodyParameters.map((text) => ({
              type: "text",
              text: String(text),
            })),
          },
        ],
      },
    };

    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(metaPayload),
    });

    const json = (await res.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string }>;
      error?: { code?: number | string; message?: string };
    };

    if (!res.ok) {
      const errCode = String(json.error?.code ?? res.status);
      const errMsg = json.error?.message || `Meta API HTTP ${res.status}`;
      await admin.from("whatsapp_message_logs").upsert(
        {
          shop_id: params.shopId,
          idempotency_key: params.idempotencyKey,
          event_type: params.eventType,
          template_name: params.templateName,
          recipient_phone: normalizedPhone,
          reference_id: params.referenceId ?? null,
          status: "failed",
          error_code: errCode,
          error_message: errMsg,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "idempotency_key" }
      );
      return { status: "failed", error_code: errCode, error_message: errMsg };
    }

    const wamid = json.messages?.[0]?.id ?? null;
    await admin.from("whatsapp_message_logs").upsert(
      {
        shop_id: params.shopId,
        idempotency_key: params.idempotencyKey,
        event_type: params.eventType,
        template_name: params.templateName,
        recipient_phone: normalizedPhone,
        reference_id: params.referenceId ?? null,
        provider_message_id: wamid,
        status: "sent",
        error_code: null,
        error_message: null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "idempotency_key" }
    );

    return { status: "sent", provider_message_id: wamid };
  } catch (err) {
    return {
      status: "failed",
      error_code: "NETWORK_ERROR",
      error_message: err instanceof Error ? err.message : "Failed to send WhatsApp template",
    };
  }
}

export const WHATSAPP_SETUP_MESSAGE =
  "WhatsApp Cloud API is waiting for live Meta credentials. Click-to-WhatsApp (wa.me) works right now.";
