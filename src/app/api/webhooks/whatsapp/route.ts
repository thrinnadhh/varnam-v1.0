import { NextResponse } from "next/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import {
  constantTimeEqual,
  getWhatsAppRuntimeConfig,
  shouldAdvanceWhatsAppStatus,
  verifyMetaWebhookSignature,
  type WhatsAppDeliveryStatus,
} from "@/lib/whatsapp/cloud-api";

/**
 * GET /api/webhooks/whatsapp
 * Meta Webhook verification endpoint (hub.mode=subscribe & hub.verify_token).
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const mode = url.searchParams.get("hub.mode") || "";
  const token = url.searchParams.get("hub.verify_token") || "";
  const challenge = url.searchParams.get("hub.challenge") || "";

  const config = getWhatsAppRuntimeConfig();
  if (
    mode === "subscribe" &&
    config.verifyToken &&
    token &&
    constantTimeEqual(token, config.verifyToken)
  ) {
    return new NextResponse(challenge, {
      status: 200,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  return NextResponse.json({ error: "Forbidden" }, { status: 403 });
}

/**
 * POST /api/webhooks/whatsapp
 * Meta WhatsApp delivery-status webhook protected strictly by x-hub-signature-256 HMAC-SHA256.
 */
export async function POST(req: Request) {
  const rawBody = await req.text();
  const signature = req.headers.get("x-hub-signature-256");
  const config = getWhatsAppRuntimeConfig();

  const sigCheck = await verifyMetaWebhookSignature({
    rawBody,
    signatureHeader: signature,
    appSecret: config.appSecret,
  });

  if (!sigCheck.valid) {
    return NextResponse.json({ error: sigCheck.reason || "Invalid signature" }, { status: 401 });
  }

  let payload: {
    entry?: Array<{
      changes?: Array<{
        value?: {
          statuses?: Array<{
            id?: string;
            status?: string;
            errors?: Array<{ code?: number | string; title?: string; message?: string }>;
          }>;
        };
      }>;
    }>;
  } = {};

  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ ok: true, ignored: true }, { status: 200 });
  }

  const admin = createAdminSupabaseClient();
  const allowed: WhatsAppDeliveryStatus[] = ["sent", "delivered", "read", "failed"];

  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      for (const st of change.value?.statuses ?? []) {
        const wamid = st.id?.trim();
        const nextStatus = (st.status || "").toLowerCase() as WhatsAppDeliveryStatus;
        if (!wamid || !allowed.includes(nextStatus)) continue;

        const { data: row } = await admin
          .from("whatsapp_message_logs")
          .select("id, status")
          .eq("provider_message_id", wamid)
          .maybeSingle();

        if (!row) continue;
        if (!shouldAdvanceWhatsAppStatus(row.status as string, nextStatus)) continue;

        const firstErr = st.errors?.[0];
        await admin
          .from("whatsapp_message_logs")
          .update({
            status: nextStatus,
            error_code: firstErr?.code ? String(firstErr.code) : null,
            error_message: firstErr?.message || firstErr?.title || null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", row.id);
      }
    }
  }

  return NextResponse.json({ ok: true }, { status: 200 });
}
