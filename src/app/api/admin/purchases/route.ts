import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import { mapRpcErrorToHttpStatus } from "@/lib/qr-tokens";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const createPurchaseSchema = z.object({
  supplier_id: z.string().uuid(),
  bill_number: z.string().trim().min(1).max(60),
  bill_date: z.string().regex(DATE_RE),
  due_date: z.string().regex(DATE_RE).nullable().optional(),
  subtotal: z.number().min(0),
  tax_amount: z.number().min(0).default(0),
  grand_total: z.number().positive(),
  initial_paid: z.number().min(0).default(0),
  initial_method: z.enum(["cash", "upi", "bank_transfer", "cheque"]).nullable().optional(),
  initial_ref: z.string().trim().max(100).nullable().optional(),
  notes: z.string().trim().max(400).nullable().optional(),
});

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, "reports:branch_kpi");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  if (access.role !== "owner" && access.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const url = new URL(req.url);
  const supplierId = url.searchParams.get("supplierId")?.trim() || url.searchParams.get("supplier_id")?.trim() || "";
  const status = url.searchParams.get("status")?.trim() || "";
  const from = url.searchParams.get("from")?.trim() || "";
  const to = url.searchParams.get("to")?.trim() || "";

  const admin = createAdminSupabaseClient();
  let query = admin
    .from("purchase_bills")
    .select(
      "id, shop_id, branch_id, supplier_id, bill_number, bill_date, due_date, subtotal, tax_amount, grand_total, amount_paid, balance_due, payment_status, notes, created_at, suppliers(id, name, phone, city), supplier_payments(id, amount, method, reference_no, paid_at, recorded_by_name, note)"
    )
    .eq("shop_id", access.shopId)
    .order("bill_date", { ascending: false })
    .order("created_at", { ascending: false });

  if (supplierId && /^[0-9a-f-]{36}$/i.test(supplierId)) {
    query = query.eq("supplier_id", supplierId);
  }
  if (status && ["paid", "partial", "unpaid"].includes(status)) {
    query = query.eq("payment_status", status);
  }
  if (from && DATE_RE.test(from)) {
    query = query.gte("bill_date", from);
  }
  if (to && DATE_RE.test(to)) {
    query = query.lte("bill_date", to);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  let totalBilled = 0;
  let totalPayable = 0;
  let overdueCount = 0;

  const bills = (data ?? []).map((row) => {
    const gt = Number(row.grand_total ?? 0);
    const paid = Number(row.amount_paid ?? 0);
    const bal = Number(row.balance_due ?? 0);
    totalBilled = round2(totalBilled + gt);
    totalPayable = round2(totalPayable + bal);

    const isOverdue = Boolean(bal > 0 && row.due_date && String(row.due_date) < today);
    if (isOverdue) overdueCount += 1;

    const supRel = row.suppliers as
      | { id: string; name: string; phone?: string | null; city?: string | null }
      | Array<{ id: string; name: string; phone?: string | null; city?: string | null }>
      | null;
    const supplier = Array.isArray(supRel) ? supRel[0] : supRel;

    return {
      ...row,
      subtotal: Number(row.subtotal ?? 0),
      tax_amount: Number(row.tax_amount ?? 0),
      grand_total: gt,
      amount_paid: paid,
      balance_due: bal,
      is_overdue: isOverdue,
      supplier_name: supplier?.name ?? "Supplier",
      payments: ((row.supplier_payments ?? []) as Array<Record<string, unknown>>).map((p) => ({
        ...p,
        amount: Number(p.amount ?? 0),
      })),
    };
  });

  return NextResponse.json({
    bills,
    summary: {
      total_billed: totalBilled,
      total_payable: totalPayable,
      overdue_count: overdueCount,
    },
  });
}

export async function POST(req: Request) {
  const guard = await requireStaffAccess(req, "reports:branch_kpi");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  if (access.role !== "owner" && access.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const subCheck = await requireActiveSubscription(access.shopId);
  if (!subCheck.ok) return subCheck.response;

  const parsed = createPurchaseSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid purchase bill payload", details: parsed.error.flatten() }, { status: 400 });
  }

  const d = parsed.data;
  const actorName =
    (typeof access.user.user_metadata?.full_name === "string" && access.user.user_metadata.full_name.trim()) ||
    access.user.email ||
    access.role;

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin.rpc("create_purchase_bill", {
    p_shop_id: access.shopId,
    p_branch_id: access.branchId ?? access.shopId,
    p_supplier_id: d.supplier_id,
    p_bill_number: d.bill_number,
    p_bill_date: d.bill_date,
    p_due_date: d.due_date ?? null,
    p_subtotal: d.subtotal,
    p_tax_amount: d.tax_amount,
    p_grand_total: d.grand_total,
    p_initial_paid: d.initial_paid,
    p_initial_method: d.initial_paid > 0 ? d.initial_method || "bank_transfer" : null,
    p_initial_ref: d.initial_ref ?? null,
    p_notes: d.notes ?? null,
    p_actor_id: access.user.id,
    p_actor_name: actorName,
  });

  if (error) {
    const rawMsg = error.message || "Failed to create purchase bill";
    if (error.code === "23505" || /duplicate key/i.test(rawMsg)) {
      return NextResponse.json(
        {
          error: {
            code: "DUPLICATE_BILL_NUMBER",
            message: "A purchase bill with this bill number already exists for this supplier.",
          },
        },
        { status: 409 }
      );
    }
    const mapped = mapRpcErrorToHttpStatus(rawMsg);
    return NextResponse.json({ error: mapped.error }, { status: mapped.status });
  }

  return NextResponse.json({ bill: data }, { status: 201 });
}
