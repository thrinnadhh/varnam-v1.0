import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import { recordAuditLog } from "@/lib/audit/logger";
import { mapRpcErrorToHttpStatus } from "@/lib/qr-tokens";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const collectBalanceSchema = z.object({
  payments: z
    .array(
      z.object({
        method: z.enum(["cash", "upi", "card", "store_credit"]),
        amount: z.number().positive(),
        reference_note: z.string().trim().max(120).optional(),
      })
    )
    .min(1),
  note: z.string().trim().max(240).optional().nullable(),
  new_due_at: z.string().trim().max(64).optional().nullable(),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ invoiceId: string }> }
) {
  const guard = await requireStaffAccess(req, "billing:checkout");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const subCheck = await requireActiveSubscription(access.shopId);
  if (!subCheck.ok) return subCheck.response;

  const { invoiceId } = await context.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(invoiceId)) {
    return NextResponse.json({ error: "Invalid invoice ID" }, { status: 400 });
  }

  const parsed = collectBalanceSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid balance collection payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const admin = createAdminSupabaseClient();
  const { data: invoice } = await admin
    .from("invoices")
    .select("id, shop_id, branch_id, transaction_id, invoice_number, public_token, status, balance_due")
    .eq("id", invoiceId)
    .eq("shop_id", access.shopId)
    .maybeSingle();

  if (!invoice) {
    return NextResponse.json({ error: "Invoice not found" }, { status: 404 });
  }

  if (access.role !== "owner" && invoice.branch_id && invoice.branch_id !== access.branchId) {
    return NextResponse.json(
      { error: "Forbidden: Cannot collect balance for another branch's invoice." },
      { status: 403 }
    );
  }

  const actorName =
    (typeof access.user.user_metadata?.full_name === "string" && access.user.user_metadata.full_name.trim()) ||
    access.user.email ||
    access.role;

  const { data, error } = await admin.rpc("collect_invoice_balance", {
    p_shop_id: access.shopId,
    p_branch_id: access.branchId ?? access.shopId,
    p_invoice_id: invoiceId,
    p_actor_user_id: access.user.id,
    p_actor_name: actorName,
    p_payments: parsed.data.payments,
    p_note: parsed.data.note ?? null,
    p_new_due_at: parsed.data.new_due_at ?? null,
  });

  if (error) {
    const mapped = mapRpcErrorToHttpStatus(error.message || "Failed to collect balance");
    return NextResponse.json({ error: mapped.error }, { status: mapped.status });
  }

  const result = (data ?? {}) as Record<string, unknown>;
  const collectedTotal = parsed.data.payments.reduce((s, p) => s + p.amount, 0);

  await recordAuditLog({
    shopId: access.shopId,
    branchId: access.branchId,
    actorUserId: access.user.id,
    actorRole: access.role,
    action: "balance_collected",
    entityType: "invoice",
    entityId: invoiceId,
    displayCode: (invoice.transaction_id as string) || (invoice.invoice_number as string),
    after: {
      collected_amount: Math.round(collectedTotal * 100) / 100,
      payment_status: result.payment_status,
      amount_paid: result.amount_paid,
      balance_due: result.balance_due,
      methods: parsed.data.payments.map((p) => ({ method: p.method, amount: p.amount })),
      note: parsed.data.note ?? null,
    },
    summary: `Collected ₹${collectedTotal.toFixed(2)} balance on ${invoice.invoice_number}`,
  });

  return NextResponse.json({
    ...result,
    receipt_url: `/r/${invoice.public_token}`,
  });
}
