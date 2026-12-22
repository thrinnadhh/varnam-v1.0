import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { writeAuditLog } from "@/lib/audit";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const createReconSchema = z.object({
  shift_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  declared_cash: z.number().min(0),
  declared_upi: z.number().min(0),
  declared_card: z.number().min(0),
  notes: z.string().trim().max(300).optional(),
});

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, "reports:shift_close");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const admin = createAdminSupabaseClient();

  const [reconRes, creditRes] = await Promise.all([
    admin
      .from("shift_reconciliations")
      .select("*")
      .eq("shop_id", access.shopId)
      .order("shift_date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(60),
    admin.rpc("get_store_credit_liability", {
      p_shop_id: access.shopId,
      p_branch_id: access.role === "owner" ? null : access.branchId,
    }),
  ]);

  return NextResponse.json({
    reconciliations: reconRes.data ?? [],
    store_credit: creditRes.data ?? { total_issued: 0, total_redeemed: 0, active_liability: 0 },
  });
}

export async function POST(req: Request) {
  const guard = await requireStaffAccess(req, "reports:shift_close");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const parsed = createReconSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid reconciliation payload" }, { status: 400 });
  }

  const admin = createAdminSupabaseClient();
  const dayStart = `${parsed.data.shift_date}T00:00:00+05:30`;
  const dayEnd = `${parsed.data.shift_date}T23:59:59+05:30`;

  const { data: payments } = await admin
    .from("invoice_payments")
    .select("method, amount, invoices!inner(shop_id, status, created_at)")
    .eq("invoices.shop_id", access.shopId)
    .neq("invoices.status", "voided")
    .gte("invoices.created_at", dayStart)
    .lte("invoices.created_at", dayEnd);

  let sysCash = 0;
  let sysUpi = 0;
  let sysCard = 0;
  let sysCredit = 0;

  for (const p of payments ?? []) {
    const amt = Number(p.amount ?? 0);
    if (p.method === "cash") sysCash += amt;
    else if (p.method === "upi") sysUpi += amt;
    else if (p.method === "card") sysCard += amt;
    else if (p.method === "store_credit") sysCredit += amt;
  }

  const { data, error } = await admin
    .from("shift_reconciliations")
    .insert({
      shop_id: access.shopId,
      branch_id: access.branchId,
      shift_date: parsed.data.shift_date,
      closed_by: access.user.id,
      system_cash: sysCash,
      declared_cash: parsed.data.declared_cash,
      system_upi: sysUpi,
      declared_upi: parsed.data.declared_upi,
      system_card: sysCard,
      declared_card: parsed.data.declared_card,
      system_store_credit: sysCredit,
      notes: parsed.data.notes ?? null,
    })
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  await writeAuditLog({
    shopId: access.shopId,
    branchId: access.branchId,
    actorUserId: access.user.id,
    actorRole: access.role,
    action: "shift.close",
    entityType: "shift_reconciliation",
    entityId: data.id as string,
    afterJson: {
      shift_date: parsed.data.shift_date,
      variance_total: data.variance_total,
    },
    reason: parsed.data.notes ?? null,
  });

  return NextResponse.json({ reconciliation: data }, { status: 201 });
}
