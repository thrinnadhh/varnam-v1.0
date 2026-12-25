import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export type CashflowPeriod = "weekly" | "monthly" | "quarterly" | "annually" | "custom";

function formatIstDate(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function resolveIstRange(params: {
  period?: string | null;
  from?: string | null;
  to?: string | null;
}): { period: CashflowPeriod; fromDate: string; toDate: string; fromIso: string; toIso: string; bucketByMonth: boolean } {
  const periodRaw = (params.period || "weekly").toLowerCase();
  const period: CashflowPeriod =
    periodRaw === "monthly" || periodRaw === "quarterly" || periodRaw === "annually" || periodRaw === "custom"
      ? periodRaw
      : "weekly";

  const now = new Date();
  const todayIst = formatIstDate(now);

  let fromDate = todayIst;
  let toDate = todayIst;

  if (period === "custom" && params.from && params.to && /^\d{4}-\d{2}-\d{2}$/.test(params.from) && /^\d{4}-\d{2}-\d{2}$/.test(params.to)) {
    fromDate = params.from;
    toDate = params.to;
  } else if (period === "weekly") {
    const start = new Date(now.getTime() - 6 * 86400_000);
    fromDate = formatIstDate(start);
  } else if (period === "monthly") {
    fromDate = `${todayIst.slice(0, 7)}-01`;
  } else if (period === "quarterly") {
    const start = new Date(now.getTime() - 89 * 86400_000);
    fromDate = formatIstDate(start);
  } else if (period === "annually") {
    fromDate = `${todayIst.slice(0, 4)}-01-01`;
  }

  const daysSpan = Math.max(
    1,
    Math.round((new Date(`${toDate}T00:00:00+05:30`).getTime() - new Date(`${fromDate}T00:00:00+05:30`).getTime()) / 86400_000) + 1
  );
  const bucketByMonth = period === "quarterly" || period === "annually" || daysSpan > 45;

  return {
    period,
    fromDate,
    toDate,
    fromIso: `${fromDate}T00:00:00.000+05:30`,
    toIso: `${toDate}T23:59:59.999+05:30`,
    bucketByMonth,
  };
}

const PAGE_SIZE = 1000;

async function fetchAllInvoices(
  admin: ReturnType<typeof createAdminSupabaseClient>,
  shopId: string,
  fromIso: string,
  toIso: string
) {
  const rows: Array<Record<string, unknown>> = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await admin
      .from("invoices")
      .select(
        "id, transaction_id, invoice_number, public_token, customer_name, customer_phone, is_walk_in, payment_mode, payment_status, discount_amount, grand_total, amount_paid, balance_due, status, created_at, invoice_items(id), invoice_payments(method, amount, paid_at, is_settlement)"
      )
      .eq("shop_id", shopId)
      .gte("created_at", fromIso)
      .lte("created_at", toIso)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + PAGE_SIZE - 1);

    if (error) throw new Error(error.message);
    const batch = (data ?? []) as Array<Record<string, unknown>>;
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return rows;
}

async function fetchAllPaymentsInWindow(
  admin: ReturnType<typeof createAdminSupabaseClient>,
  shopId: string,
  fromIso: string,
  toIso: string
) {
  const rows: Array<Record<string, unknown>> = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await admin
      .from("invoice_payments")
      .select(
        "id, invoice_id, method, amount, paid_at, is_settlement, invoices!inner(shop_id, status, payment_mode)"
      )
      .eq("invoices.shop_id", shopId)
      .neq("invoices.status", "voided")
      .gte("paid_at", fromIso)
      .lte("paid_at", toIso)
      .order("paid_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + PAGE_SIZE - 1);

    if (error) throw new Error(error.message);
    const batch = (data ?? []) as Array<Record<string, unknown>>;
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return rows;
}

async function fetchOutstandingDuesTotal(
  admin: ReturnType<typeof createAdminSupabaseClient>,
  shopId: string
): Promise<number> {
  let total = 0;
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await admin
      .from("invoices")
      .select("balance_due")
      .eq("shop_id", shopId)
      .gt("balance_due", 0)
      .neq("status", "voided")
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    const batch = (data ?? []) as Array<{ balance_due: number | null }>;
    for (const row of batch) {
      total += Number(row.balance_due ?? 0);
    }
    if (batch.length < PAGE_SIZE) break;
  }
  return Math.round(total * 100) / 100;
}

async function fetchAllReturns(
  admin: ReturnType<typeof createAdminSupabaseClient>,
  shopId: string,
  fromIso: string,
  toIso: string
) {
  const rows: Array<Record<string, unknown>> = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await admin
      .from("invoice_returns")
      .select("id, invoice_id, refund_amount, refund_method, reason, created_at, invoices!invoice_returns_invoice_id_fkey(transaction_id, customer_name)")
      .eq("shop_id", shopId)
      .gte("created_at", fromIso)
      .lte("created_at", toIso)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + PAGE_SIZE - 1);

    if (error) throw new Error(error.message);
    const batch = (data ?? []) as Array<Record<string, unknown>>;
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return rows;
}

export async function computeShopCashflow(params: {
  shopId: string;
  period?: string | null;
  from?: string | null;
  to?: string | null;
  paymentMode?: string | null;
}) {
  const range = resolveIstRange(params);
  const modeFilter = (params.paymentMode || "all").toLowerCase();
  const admin = createAdminSupabaseClient();

  const [invoices, returns, windowPayments, totalOutstandingDues] = await Promise.all([
    fetchAllInvoices(admin, params.shopId, range.fromIso, range.toIso),
    fetchAllReturns(admin, params.shopId, range.fromIso, range.toIso),
    fetchAllPaymentsInWindow(admin, params.shopId, range.fromIso, range.toIso),
    fetchOutstandingDuesTotal(admin, params.shopId),
  ]);

  let grossTotal = 0;
  let billedSalesTotal = 0;
  let newDuesCreated = 0;
  let grossCash = 0;
  let grossUpi = 0;
  let grossOther = 0;
  let collectedToday = 0;
  let totalDiscounts = 0;

  const bucketMap = new Map<
    string,
    { period: string; bills: number; cash_in: number; upi_in: number; refunds: number; net_flow: number }
  >();

  const ensureBucket = (key: string) => {
    let b = bucketMap.get(key);
    if (!b) {
      b = { period: key, bills: 0, cash_in: 0, upi_in: 0, refunds: 0, net_flow: 0 };
      bucketMap.set(key, b);
    }
    return b;
  };

  const ledger: Array<{
    id: string;
    type: "sale" | "return";
    transaction_id: string;
    public_token: string | null;
    timestamp: string;
    customer: string;
    items_count: number;
    payment_mode: string;
    cash_amount: number;
    upi_amount: number;
    discount_amount: number;
    net_total: number;
    status: string;
  }> = [];

  for (const inv of invoices ?? []) {
    if (inv.status === "voided") continue;
    const payments = (inv.invoice_payments ?? []) as Array<{ method: string; amount: number }>;
    const cashAmt = payments
      .filter((p) => p.method === "cash")
      .reduce((s, p) => s + Number(p.amount), 0);
    const upiAmt = payments
      .filter((p) => p.method === "upi")
      .reduce((s, p) => s + Number(p.amount), 0);
    const otherAmt = payments
      .filter((p) => p.method !== "cash" && p.method !== "upi")
      .reduce((s, p) => s + Number(p.amount), 0);

    const derivedMode =
      (inv.payment_mode as string | null) ||
      (cashAmt > 0 && upiAmt > 0 ? "upi_cash" : upiAmt > 0 ? "upi" : cashAmt > 0 ? "cash" : "mixed");

    if (modeFilter !== "all" && derivedMode !== modeFilter) continue;

    const gt = Number(inv.grand_total ?? 0);
    const bal = Math.max(0, Number(inv.balance_due ?? 0));
    const disc = Number(inv.discount_amount ?? 0);
    grossTotal += gt;
    billedSalesTotal += gt;
    newDuesCreated += bal;
    totalDiscounts += disc;

    const istDate = formatIstDate(new Date(inv.created_at as string));
    const bucketKey = range.bucketByMonth ? istDate.slice(0, 7) : istDate;
    const b = ensureBucket(bucketKey);
    b.bills += 1;
    b.net_flow += gt;

    ledger.push({
      id: inv.id as string,
      type: "sale",
      transaction_id: (inv.transaction_id as string) || (inv.invoice_number as string),
      public_token: (inv.public_token as string | null) ?? null,
      timestamp: inv.created_at as string,
      customer: inv.is_walk_in
        ? "Walk-in"
        : (inv.customer_name as string | null) || (inv.customer_phone as string | null) || "Walk-in",
      items_count: Array.isArray(inv.invoice_items) ? inv.invoice_items.length : 0,
      payment_mode: derivedMode,
      cash_amount: cashAmt,
      upi_amount: upiAmt,
      discount_amount: disc,
      net_total: gt,
      status: inv.status as string,
    });
  }

  // Count actual cash/UPI/other drawer collections by paid_at (includes balance settlements)
  for (const pay of windowPayments) {
    const amt = Number(pay.amount ?? 0);
    const method = String(pay.method || "").toLowerCase();
    const invRel = pay.invoices as
      | { payment_mode?: string | null }
      | Array<{ payment_mode?: string | null }>
      | null;
    const invObj = Array.isArray(invRel) ? invRel[0] : invRel;
    const invMode = String(invObj?.payment_mode || "").toLowerCase();

    if (modeFilter !== "all") {
      if (modeFilter === "upi_cash") {
        if (method !== "cash" && method !== "upi") continue;
      } else if (method !== modeFilter && invMode !== modeFilter) {
        continue;
      }
    }

    collectedToday += amt;
    if (method === "cash") grossCash += amt;
    else if (method === "upi") grossUpi += amt;
    else grossOther += amt;

    const istDate = formatIstDate(new Date(pay.paid_at as string));
    const bucketKey = range.bucketByMonth ? istDate.slice(0, 7) : istDate;
    const b = ensureBucket(bucketKey);
    if (method === "cash") b.cash_in += amt;
    else if (method === "upi") b.upi_in += amt;
  }

  let refundsTotal = 0;
  let refundsCash = 0;
  let refundsUpi = 0;
  let refundsStoreCredit = 0;
  let refundsOther = 0;

  for (const r of returns) {
    const amt = Number(r.refund_amount ?? 0);
    const method = String(r.refund_method || "").toLowerCase();
    if (modeFilter !== "all") {
      if (modeFilter === "upi_cash") {
        if (method !== "cash" && method !== "upi") continue;
      } else if (method !== modeFilter) {
        continue;
      }
    }

    refundsTotal += amt;
    if (method === "cash") refundsCash += amt;
    else if (method === "upi") refundsUpi += amt;
    else if (method === "store_credit") refundsStoreCredit += amt;
    else refundsOther += amt;

    const istDate = formatIstDate(new Date(r.created_at as string));
    const bucketKey = range.bucketByMonth ? istDate.slice(0, 7) : istDate;
    const b = ensureBucket(bucketKey);
    b.refunds += amt;
    b.net_flow -= amt;

    const invRel = r.invoices as { transaction_id?: string; customer_name?: string } | Array<{ transaction_id?: string; customer_name?: string }> | null;
    const invObj = Array.isArray(invRel) ? invRel[0] : invRel;
    ledger.push({
      id: r.id as string,
      type: "return",
      transaction_id: invObj?.transaction_id || "RETURN",
      public_token: null,
      timestamp: r.created_at as string,
      customer: invObj?.customer_name || "Customer",
      items_count: 1,
      payment_mode: method,
      cash_amount: method === "cash" ? -amt : 0,
      upi_amount: method === "upi" ? -amt : 0,
      discount_amount: 0,
      net_total: -amt,
      status: "returned",
    });
  }

  ledger.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

  const periods = Array.from(bucketMap.values()).sort((a, b) => b.period.localeCompare(a.period));

  return {
    range: {
      period: range.period,
      from: range.fromDate,
      to: range.toDate,
      bucket_by: range.bucketByMonth ? "month" : "day",
    },
    summary: {
      gross_total: Math.round(grossTotal * 100) / 100,
      billed_sales_total: Math.round(billedSalesTotal * 100) / 100,
      collected_today: Math.round(collectedToday * 100) / 100,
      new_dues_created: Math.round(newDuesCreated * 100) / 100,
      total_outstanding_dues: totalOutstandingDues,
      gross_cash: Math.round(grossCash * 100) / 100,
      gross_upi: Math.round(grossUpi * 100) / 100,
      gross_other: Math.round(grossOther * 100) / 100,
      refunds_total: Math.round(refundsTotal * 100) / 100,
      refunds_cash: Math.round(refundsCash * 100) / 100,
      refunds_upi: Math.round(refundsUpi * 100) / 100,
      refunds_store_credit: Math.round(refundsStoreCredit * 100) / 100,
      refunds_other: Math.round(refundsOther * 100) / 100,
      net_cash_flow: Math.round((grossTotal - refundsTotal) * 100) / 100,
      net_cash: Math.round((grossCash - refundsCash) * 100) / 100,
      net_upi: Math.round((grossUpi - refundsUpi) * 100) / 100,
      net_other: Math.round((grossOther - refundsOther) * 100) / 100,
      total_transactions: ledger.filter((l) => l.type === "sale").length,
      returns_count: ledger.filter((l) => l.type === "return").length,
      total_discounts_given: Math.round(totalDiscounts * 100) / 100,
    },
    periods,
    ledger,
  };
}
