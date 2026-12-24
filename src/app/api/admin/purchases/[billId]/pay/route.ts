import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import { mapRpcErrorToHttpStatus } from "@/lib/qr-tokens";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const paySchema = z.object({
  amount: z.number().positive(),
  method: z.enum(["cash", "upi", "bank_transfer", "cheque"]),
  reference_no: z.string().trim().max(100).nullable().optional(),
  note: z.string().trim().max(240).nullable().optional(),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ billId: string }> }
) {
  const guard = await requireStaffAccess(req, "reports:branch_kpi");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  if (access.role !== "owner" && access.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const subCheck = await requireActiveSubscription(access.shopId);
  if (!subCheck.ok) return subCheck.response;

  const { billId } = await context.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(billId)) {
    return NextResponse.json({ error: "Invalid bill ID" }, { status: 400 });
  }

  const parsed = paySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid supplier payment payload", details: parsed.error.flatten() }, { status: 400 });
  }

  const actorName =
    (typeof access.user.user_metadata?.full_name === "string" && access.user.user_metadata.full_name.trim()) ||
    access.user.email ||
    access.role;

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin.rpc("record_supplier_payment", {
    p_shop_id: access.shopId,
    p_purchase_bill_id: billId,
    p_amount: parsed.data.amount,
    p_method: parsed.data.method,
    p_reference_no: parsed.data.reference_no ?? null,
    p_note: parsed.data.note ?? null,
    p_actor_id: access.user.id,
    p_actor_name: actorName,
  });

  if (error) {
    const mapped = mapRpcErrorToHttpStatus(error.message || "Failed to record supplier payment");
    return NextResponse.json({ error: mapped.error }, { status: mapped.status });
  }

  return NextResponse.json({ result: data });
}
