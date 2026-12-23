import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { recordAuditLog } from "@/lib/audit/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

function istDateToday(): string {
  const nowIst = new Date(Date.now() + 5.5 * 3600 * 1000);
  return nowIst.toISOString().slice(0, 10);
}

function istDayRangeUtc(dateStr: string): { from: string; to: string } {
  const start = new Date(`${dateStr}T00:00:00+05:30`);
  const end = new Date(`${dateStr}T23:59:59.999+05:30`);
  return { from: start.toISOString(), to: end.toISOString() };
}

async function computeExpectedCash(
  admin: ReturnType<typeof createAdminSupabaseClient>,
  shopId: string,
  branchId: string | null,
  dateStr: string
) {
  const { from, to } = istDayRangeUtc(dateStr);

  let invQuery = admin
    .from("invoices")
    .select("id, invoice_payments(method, amount)")
    .eq("shop_id", shopId)
    .neq("status", "voided")
    .gte("created_at", from)
    .lte("created_at", to);
  let retQuery = admin
    .from("invoice_returns")
    .select("refund_amount, refund_method")
    .eq("shop_id", shopId)
    .eq("refund_method", "cash")
    .gte("created_at", from)
    .lte("created_at", to);

  if (branchId && branchId !== shopId) {
    invQuery = invQuery.eq("branch_id", branchId);
    retQuery = retQuery.eq("branch_id", branchId);
  }

  const [{ data: invRows, error: invErr }, { data: retRows, error: retErr }] = await Promise.all([
    invQuery,
    retQuery,
  ]);
  if (invErr || retErr) {
    throw new Error(invErr?.message || retErr?.message || "Failed to compute expected cash drawer totals");
  }

  let cashSales = 0;
  for (const inv of invRows ?? []) {
    const pays = (inv.invoice_payments as Array<{ method: string; amount: number }>) ?? [];
    for (const p of pays) {
      if (p.method === "cash") cashSales += Number(p.amount ?? 0);
    }
  }

  let cashRefunds = 0;
  for (const r of retRows ?? []) {
    cashRefunds += Number(r.refund_amount ?? 0);
  }

  return {
    expected_cash_sales: Math.round(cashSales * 100) / 100,
    expected_cash_refunds: Math.round(cashRefunds * 100) / 100,
  };
}

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, "billing:checkout");
  if (!guard.ok) return guard.response;

  const dateParam = new URL(req.url).searchParams.get("date");
  const dateStr = dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : istDateToday();
  const admin = createAdminSupabaseClient();

  let existingQuery = admin
    .from("eod_cash_drawer_closes")
    .select("*")
    .eq("shop_id", guard.access.shopId)
    .eq("business_date", dateStr);
  if (guard.access.branchId) {
    existingQuery = existingQuery.eq("branch_id", guard.access.branchId);
  }

  try {
    const [expected, existingRes] = await Promise.all([
      computeExpectedCash(admin, guard.access.shopId, guard.access.branchId ?? null, dateStr),
      existingQuery.maybeSingle(),
    ]);

    return NextResponse.json({
      business_date: dateStr,
      ...expected,
      existing_close: existingRes.data ?? null,
    });
  } catch (err) {
    console.error("GET /api/billing/eod-close error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load EOD drawer summary" },
      { status: 500 }
    );
  }
}

const closeSchema = z.object({
  business_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  opening_float: z.number().min(0).default(0),
  counted_physical_cash: z.number().min(0),
  notes: z.string().trim().max(500).optional().nullable(),
});

export async function POST(req: Request) {
  const guard = await requireStaffAccess(req, "billing:checkout");
  if (!guard.ok) return guard.response;

  const parsed = closeSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid EOD close payload" },
      { status: 400 }
    );
  }

  const dateStr = parsed.data.business_date || istDateToday();
  const admin = createAdminSupabaseClient();
  let expected: { expected_cash_sales: number; expected_cash_refunds: number };
  try {
    expected = await computeExpectedCash(
      admin,
      guard.access.shopId,
      guard.access.branchId ?? null,
      dateStr
    );
  } catch (err) {
    console.error("POST /api/billing/eod-close error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to compute expected cash drawer totals" },
      { status: 500 }
    );
  }
  const expectedDrawerCash =
    Math.round(
      (parsed.data.opening_float + expected.expected_cash_sales - expected.expected_cash_refunds) * 100
    ) / 100;
  const variance =
    Math.round((parsed.data.counted_physical_cash - expectedDrawerCash) * 100) / 100;

  const { data: row, error } = await admin
    .from("eod_cash_drawer_closes")
    .insert({
      shop_id: guard.access.shopId,
      branch_id: guard.access.branchId ?? null,
      business_date: dateStr,
      opening_float: parsed.data.opening_float,
      expected_cash_sales: expected.expected_cash_sales,
      expected_cash_refunds: expected.expected_cash_refunds,
      expected_drawer_cash: expectedDrawerCash,
      counted_physical_cash: parsed.data.counted_physical_cash,
      variance,
      notes: parsed.data.notes || null,
      closed_by: guard.access.user.id,
    })
    .select("*")
    .single();

  if (error) {
    const isDup = error.message?.includes("duplicate") || error.code === "23505";
    return NextResponse.json(
      { error: isDup ? `Cash drawer is already closed for ${dateStr}.` : error.message },
      { status: isDup ? 409 : 400 }
    );
  }

  await recordAuditLog({
    shopId: guard.access.shopId,
    branchId: guard.access.branchId,
    actorUserId: guard.access.user.id,
    actorRole: guard.access.role,
    action: "eod_drawer_closed",
    entityType: "eod_cash_drawer_close",
    entityId: row.id as string,
    displayCode: dateStr,
    after: {
      business_date: dateStr,
      opening_float: parsed.data.opening_float,
      expected_drawer_cash: expectedDrawerCash,
      counted_physical_cash: parsed.data.counted_physical_cash,
      variance,
    },
    summary: `Closed cash drawer for ${dateStr} · Variance ₹${variance}`,
  });

  return NextResponse.json({ close: row }, { status: 201 });
}
