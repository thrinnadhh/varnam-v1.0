import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { recordAuditLog } from "@/lib/audit/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const schema = z.object({
  invoice_ids: z.array(z.string().uuid()).min(1).max(100),
});

/**
 * POST /api/admin/bills/approve
 * Owner-ONLY approval stamp on finalized bills.
 */
export async function POST(req: Request) {
  const guard = await requireStaffAccess(req, "staff:manage_admins");
  if (!guard.ok) return guard.response;

  if (guard.access.role !== "owner") {
    return NextResponse.json(
      { error: "Forbidden: Only Shop Owner can approve bills." },
      { status: 403 }
    );
  }

  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid invoice_ids payload" }, { status: 400 });
  }

  const admin = createAdminSupabaseClient();
  const { data: updated, error } = await admin
    .from("invoices")
    .update({
      bill_approval_status: "approved",
      bill_approved_by: guard.access.user.id,
      bill_approved_at: new Date().toISOString(),
    })
    .eq("shop_id", guard.access.shopId)
    .in("id", parsed.data.invoice_ids)
    .select("id, transaction_id");

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  await recordAuditLog({
    shopId: guard.access.shopId,
    branchId: guard.access.branchId,
    actorUserId: guard.access.user.id,
    actorRole: guard.access.role,
    action: "bill_approved",
    entityType: "invoice",
    entityId: updated?.length === 1 ? (updated[0].id as string) : `bulk:${updated?.length ?? 0}`,
    displayCode: updated?.length === 1 ? (updated[0].transaction_id as string) : null,
    summary: `Owner approved ${updated?.length ?? 0} bill(s)`,
  });

  return NextResponse.json({ ok: true, approved_count: updated?.length ?? 0 });
}
