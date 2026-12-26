import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import {
  buildReceiptTemplateParams,
  getWhatsAppRuntimeConfig,
  normalizeIndianWhatsAppPhone,
  sendWhatsAppTemplate,
  WHATSAPP_SETUP_MESSAGE,
} from "@/lib/whatsapp/cloud-api";

const schema = z.object({
  phone: z.string().trim().max(24).optional().nullable(),
});

export async function POST(req: Request) {
  const guard = await requireStaffAccess(req, "settings:shop_edit");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid phone payload" }, { status: 400 });
  }

  const admin = createAdminSupabaseClient();
  const { data: shop } = await admin
    .from("shops")
    .select("phone")
    .eq("id", access.shopId)
    .maybeSingle();

  const rawPhone = parsed.data.phone || (shop?.phone as string | null) || "";
  const normalizedPhone = normalizeIndianWhatsAppPhone(rawPhone);
  if (!normalizedPhone) {
    return NextResponse.json(
      { error: "Enter a valid 10-digit Indian mobile number to send a test message." },
      { status: 400 }
    );
  }

  const config = getWhatsAppRuntimeConfig();
  if (!config.isConfigured) {
    const res = await sendWhatsAppTemplate({
      shopId: access.shopId,
      idempotencyKey: `test:${access.shopId}:${Date.now()}`,
      eventType: "test",
      templateName: config.tplReceipt,
      recipientPhone: normalizedPhone,
      bodyParameters: buildReceiptTemplateParams({
        shopName: access.shop.name,
        invoiceNumber: "TEST-001",
        grandTotal: 1999,
        receiptUrl: "https://vastramqr.com",
      }),
    });
    return NextResponse.json({
      ...res,
      message: WHATSAPP_SETUP_MESSAGE,
    });
  }

  const res = await sendWhatsAppTemplate({
    shopId: access.shopId,
    idempotencyKey: `test:${access.shopId}:${Date.now()}`,
    eventType: "test",
    templateName: config.tplReceipt,
    recipientPhone: normalizedPhone,
    bodyParameters: buildReceiptTemplateParams({
      shopName: access.shop.name,
      invoiceNumber: "TEST-001",
      grandTotal: 1999,
      receiptUrl: "https://vastramqr.com",
    }),
  });

  return NextResponse.json(res);
}
