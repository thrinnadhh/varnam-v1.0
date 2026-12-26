import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { getWhatsAppRuntimeConfig } from "@/lib/whatsapp/cloud-api";

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, "settings:shop_edit");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const admin = createAdminSupabaseClient();
  const config = getWhatsAppRuntimeConfig();

  const [{ data: logs, error }, { data: shop }] = await Promise.all([
    admin
      .from("whatsapp_message_logs")
      .select("id, event_type, template_name, recipient_phone, reference_id, provider_message_id, status, error_code, error_message, created_at, updated_at")
      .eq("shop_id", access.shopId)
      .order("created_at", { ascending: false })
      .limit(20),
    admin
      .from("shops")
      .select("whatsapp_mode, whatsapp_auto_send_receipt")
      .eq("id", access.shopId)
      .maybeSingle(),
  ]);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json(
    {
      cloud_api_configured: config.isConfigured,
      cloud_api_enabled: config.enabled,
      whatsapp_mode: shop?.whatsapp_mode ?? "wa_me",
      whatsapp_auto_send_receipt: Boolean(shop?.whatsapp_auto_send_receipt),
      logs: logs ?? [],
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
