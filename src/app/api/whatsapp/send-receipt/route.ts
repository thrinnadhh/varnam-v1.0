import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { buildWhatsAppBillUrl } from "@/lib/whatsapp";
import {
  buildReceiptTemplateParams,
  getWhatsAppRuntimeConfig,
  normalizeIndianWhatsAppPhone,
  sendWhatsAppTemplate,
} from "@/lib/whatsapp/cloud-api";

const schema = z.object({
  invoice_id: z.string().uuid(),
  phone: z.string().trim().max(24).optional().nullable(),
});

export async function POST(req: Request) {
  const guard = await requireStaffAccess(req, "billing:checkout");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request payload" }, { status: 400 });
  }

  const admin = createAdminSupabaseClient();
  const { data: inv, error } = await admin
    .from("invoices")
    .select("id, shop_id, invoice_number, grand_total, amount_paid, balance_due, customer_phone, public_token, created_at")
    .eq("id", parsed.data.invoice_id)
    .maybeSingle();

  // Strict tenant isolation
  if (error || !inv || inv.shop_id !== access.shopId) {
    return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
  }

  const rawPhone = parsed.data.phone || (inv.customer_phone as string | null) || "";
  const normalizedPhone = normalizeIndianWhatsAppPhone(rawPhone);
  if (!normalizedPhone) {
    return NextResponse.json(
      { error: "Please provide a valid 10-digit Indian mobile number." },
      { status: 400 }
    );
  }

  const appOrigin = (process.env.NEXT_PUBLIC_APP_URL || "https://vastramqr.com").replace(/\/+$/, "");
  const receiptUrl = `${appOrigin}/r/${inv.public_token}`;
  const fallbackWaMeUrl = buildWhatsAppBillUrl({
    phone: normalizedPhone,
    shopName: access.shop.name,
    invoiceNumber: inv.invoice_number as string,
    grandTotal: Number(inv.grand_total ?? 0),
    amountPaid: Number(inv.amount_paid ?? inv.grand_total ?? 0),
    balanceDue: Number(inv.balance_due ?? 0),
    receiptUrl,
    mode: "receipt",
  });

  const config = getWhatsAppRuntimeConfig();
  const sendResult = await sendWhatsAppTemplate({
    shopId: access.shopId,
    idempotencyKey: `receipt:${inv.id}:${normalizedPhone}`,
    eventType: "receipt",
    templateName: config.tplReceipt,
    recipientPhone: normalizedPhone,
    referenceId: inv.id as string,
    bodyParameters: buildReceiptTemplateParams({
      shopName: access.shop.name,
      invoiceNumber: inv.invoice_number as string,
      grandTotal: Number(inv.grand_total ?? 0),
      receiptUrl,
    }),
  });

  return NextResponse.json({
    ...sendResult,
    fallback_wa_me_url: fallbackWaMeUrl,
  });
}
