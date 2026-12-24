import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, "billing:checkout");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const url = new URL(req.url);
  const requestedBranch = url.searchParams.get("branch_id")?.trim() || null;

  const admin = createAdminSupabaseClient();
  let query = admin
    .from("invoices")
    .select(
      "id, shop_id, branch_id, transaction_id, invoice_number, public_token, customer_name, customer_phone, grand_total, amount_paid, balance_due, payment_status, due_at, settled_at, payment_note, status, created_at, invoice_payments(id, method, amount, reference_note, paid_at, collected_by_name, is_settlement, note)"
    )
    .eq("shop_id", access.shopId)
    .gt("balance_due", 0)
    .neq("status", "voided")
    .order("due_at", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: true });

  if (access.role === "owner") {
    if (requestedBranch && UUID_RE.test(requestedBranch)) {
      query = query.eq("branch_id", requestedBranch);
    }
  } else {
    query = query.eq("branch_id", access.branchId);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  const nowMs = Date.now();
  let totalBalanceDue = 0;
  let overdueCount = 0;

  const dues = (data ?? []).map((inv) => {
    const balanceDue = Number(inv.balance_due ?? 0);
    totalBalanceDue += balanceDue;
    const dueMs = inv.due_at ? new Date(inv.due_at as string).getTime() : null;
    const isOverdue = dueMs !== null && Number.isFinite(dueMs) && dueMs < nowMs;
    if (isOverdue) overdueCount += 1;

    const rawPayments = (inv.invoice_payments ?? []) as Array<{
      id: string;
      method: string;
      amount: number;
      reference_note?: string | null;
      paid_at?: string | null;
      collected_by_name?: string | null;
      is_settlement?: boolean;
      note?: string | null;
    }>;

    const paymentHistory = rawPayments
      .map((p) => ({
        id: p.id,
        method: p.method,
        amount: Number(p.amount),
        reference_note: p.reference_note ?? null,
        paid_at: p.paid_at ?? (inv.created_at as string),
        collected_by_name: p.collected_by_name ?? null,
        is_settlement: Boolean(p.is_settlement),
        note: p.note ?? null,
      }))
      .sort((a, b) => new Date(a.paid_at).getTime() - new Date(b.paid_at).getTime());

    return {
      id: inv.id,
      branch_id: inv.branch_id,
      transaction_id: inv.transaction_id || inv.invoice_number,
      invoice_number: inv.invoice_number,
      public_token: inv.public_token,
      receipt_url: `/r/${inv.public_token}`,
      customer_name: inv.customer_name,
      customer_phone: inv.customer_phone,
      grand_total: Number(inv.grand_total ?? 0),
      amount_paid: Number(inv.amount_paid ?? 0),
      balance_due: balanceDue,
      payment_status: inv.payment_status,
      due_at: inv.due_at ?? null,
      settled_at: inv.settled_at ?? null,
      payment_note: inv.payment_note ?? null,
      created_at: inv.created_at,
      is_overdue: isOverdue,
      payment_history: paymentHistory,
    };
  });

  return NextResponse.json({
    dues,
    summary: {
      total_pending_count: dues.length,
      total_balance_due: Math.round(totalBalanceDue * 100) / 100,
      overdue_count: overdueCount,
    },
  });
}
