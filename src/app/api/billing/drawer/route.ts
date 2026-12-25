import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import {
  checkPinLockout,
  clearPinFailures,
  MAX_PIN_ATTEMPTS,
  recordPinFailure,
} from "@/lib/cache";
import { verifyPinHash } from "@/lib/pin-hash";
import { buildUtf8Csv } from "@/lib/audit";
import { computeCashInHand } from "@/lib/billing/drawer-math";
import { mapRpcErrorToHttpStatus } from "@/lib/qr-tokens";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function todayIst(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

const createEntrySchema = z.object({
  entry_type: z.enum(["opening_float", "cash_in", "cash_out", "owner_drop"]),
  category: z.string().trim().min(1).max(60),
  amount: z.number().positive().max(10_000_000),
  note: z.string().trim().min(1).max(240),
  owner_pin: z.string().regex(/^\d{4}$/).optional().nullable(),
});

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, "billing:checkout");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const url = new URL(req.url);
  const dateParam = url.searchParams.get("date")?.trim() || todayIst();
  const format = (url.searchParams.get("format") || "json").toLowerCase();
  const requestedBranch = url.searchParams.get("branchId")?.trim() || url.searchParams.get("branch_id")?.trim() || "";

  if (!DATE_RE.test(dateParam)) {
    return NextResponse.json({ error: "date must be YYYY-MM-DD" }, { status: 400 });
  }

  const branchId =
    access.role === "owner" && requestedBranch && /^[0-9a-f-]{36}$/i.test(requestedBranch)
      ? requestedBranch
      : access.role === "owner"
        ? null
        : access.branchId;

  const fromIso = `${dateParam}T00:00:00.000+05:30`;
  const toIso = `${dateParam}T23:59:59.999+05:30`;

  const admin = createAdminSupabaseClient();

  let entriesQuery = admin
    .from("cash_drawer_entries")
    .select("id, branch_id, entry_type, category, amount, note, pin_verified, recorded_by_name, recorded_at")
    .eq("shop_id", access.shopId)
    .gte("recorded_at", fromIso)
    .lte("recorded_at", toIso)
    .order("recorded_at", { ascending: true });

  let cashPaymentsQuery = admin
    .from("invoice_payments")
    .select("id, invoice_id, branch_id, method, amount, paid_at, collected_by_name, is_settlement, note, invoices!inner(shop_id, invoice_number, transaction_id, status)")
    .eq("invoices.shop_id", access.shopId)
    .neq("invoices.status", "voided")
    .eq("method", "cash")
    .gte("paid_at", fromIso)
    .lte("paid_at", toIso)
    .order("paid_at", { ascending: true });

  let cashReturnsQuery = admin
    .from("invoice_returns")
    .select("id, invoice_id, refund_amount, refund_method, reason, created_at, invoices!invoice_returns_invoice_id_fkey(invoice_number, transaction_id, branch_id)")
    .eq("shop_id", access.shopId)
    .eq("refund_method", "cash")
    .gte("created_at", fromIso)
    .lte("created_at", toIso)
    .order("created_at", { ascending: true });

  if (branchId) {
    entriesQuery = entriesQuery.eq("branch_id", branchId);
    cashPaymentsQuery = cashPaymentsQuery.eq("branch_id", branchId);
  }

  const [
    { data: entries, error: entriesErr },
    { data: cashPayments, error: paymentsErr },
    { data: cashReturns, error: returnsErr },
    { data: shopRow },
  ] = await Promise.all([
    entriesQuery,
    cashPaymentsQuery,
    cashReturnsQuery,
    admin
      .from("shops")
      .select("max_cash_out_without_pin")
      .eq("id", access.shopId)
      .maybeSingle(),
  ]);

  if (entriesErr || paymentsErr || returnsErr) {
    const msg = entriesErr?.message || paymentsErr?.message || returnsErr?.message || "Failed to load cash drawer";
    console.error("GET /api/billing/drawer error:", msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }

  let openingFloat = 0;
  let cashIn = 0;
  let cashOut = 0;
  let ownerDrops = 0;

  const dayBookEntries: Array<{
    id: string;
    timestamp: string;
    type: string;
    category: string;
    description: string;
    direction: "in" | "out";
    amount: number;
    actor: string;
  }> = [];

  for (const e of entries ?? []) {
    const amt = Number(e.amount ?? 0);
    if (e.entry_type === "opening_float") openingFloat += amt;
    else if (e.entry_type === "cash_in") cashIn += amt;
    else if (e.entry_type === "cash_out") cashOut += amt;
    else if (e.entry_type === "owner_drop") ownerDrops += amt;

    dayBookEntries.push({
      id: e.id as string,
      timestamp: e.recorded_at as string,
      type: e.entry_type as string,
      category: e.category as string,
      description: e.note as string,
      direction: e.entry_type === "cash_out" || e.entry_type === "owner_drop" ? "out" : "in",
      amount: amt,
      actor: (e.recorded_by_name as string | null) || "Staff",
    });
  }

  let cashCollected = 0;
  for (const p of cashPayments ?? []) {
    const amt = Number(p.amount ?? 0);
    cashCollected += amt;
    const invRel = p.invoices as
      | { invoice_number?: string; transaction_id?: string }
      | Array<{ invoice_number?: string; transaction_id?: string }>
      | null;
    const invObj = Array.isArray(invRel) ? invRel[0] : invRel;
    dayBookEntries.push({
      id: p.id as string,
      timestamp: p.paid_at as string,
      type: p.is_settlement ? "balance_settlement" : "cash_sale",
      category: p.is_settlement ? "Due Collected" : "Sale",
      description: `${invObj?.invoice_number || invObj?.transaction_id || "Invoice"}${p.note ? ` · ${p.note}` : ""}`,
      direction: "in",
      amount: amt,
      actor: (p.collected_by_name as string | null) || "Cashier",
    });
  }

  let cashRefunds = 0;
  for (const r of cashReturns ?? []) {
    const invRel = r.invoices as
      | { invoice_number?: string; transaction_id?: string; branch_id?: string }
      | Array<{ invoice_number?: string; transaction_id?: string; branch_id?: string }>
      | null;
    const invObj = Array.isArray(invRel) ? invRel[0] : invRel;
    if (branchId && invObj?.branch_id && invObj.branch_id !== branchId) continue;

    const amt = Number(r.refund_amount ?? 0);
    cashRefunds += amt;
    dayBookEntries.push({
      id: r.id as string,
      timestamp: r.created_at as string,
      type: "cash_refund",
      category: "Refund",
      description: `${invObj?.invoice_number || invObj?.transaction_id || "Return"}${r.reason ? ` · ${r.reason}` : ""}`,
      direction: "out",
      amount: amt,
      actor: "Staff",
    });
  }

  dayBookEntries.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

  const summary = {
    date: dateParam,
    max_cash_out_without_pin: Number(shopRow?.max_cash_out_without_pin ?? 1000),
    ...computeCashInHand({
      openingFloat,
      cashCollected,
      cashIn,
      cashRefunds,
      cashOut,
      ownerDrops,
    }),
  };

  if (format === "csv") {
    const csv = buildUtf8Csv(
      ["Timestamp", "Type", "Category", "Description", "Direction", "Amount", "Recorded By"],
      dayBookEntries.map((row) => [
        row.timestamp,
        row.type,
        row.category,
        row.description,
        row.direction.toUpperCase(),
        row.amount.toFixed(2),
        row.actor,
      ])
    );
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="day-book-${dateParam}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  }

  return NextResponse.json({ summary, dayBookEntries });
}

export async function POST(req: Request) {
  const guard = await requireStaffAccess(req, "billing:checkout");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const subCheck = await requireActiveSubscription(access.shopId);
  if (!subCheck.ok) return subCheck.response;

  const parsed = createEntrySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid cash drawer entry", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const admin = createAdminSupabaseClient();
  let pinVerified = access.role === "owner";

  if (parsed.data.entry_type === "cash_out" && access.role !== "owner") {
    const { data: shopCfg } = await admin
      .from("shops")
      .select("max_cash_out_without_pin, staff_pin_hash")
      .eq("id", access.shopId)
      .maybeSingle();

    const maxWithoutPin = Number(shopCfg?.max_cash_out_without_pin ?? 1000);
    if (parsed.data.amount > maxWithoutPin) {
      const lockout = await checkPinLockout(access.shopId, access.user.id);
      if (lockout.locked) {
        return NextResponse.json(
          { error: { code: "PIN_LOCKED", message: "Too many failed PIN attempts. Try again later." } },
          { status: 429, headers: { "Retry-After": String(lockout.retryAfterSec) } }
        );
      }

      if (!parsed.data.owner_pin || !shopCfg?.staff_pin_hash) {
        return NextResponse.json(
          {
            error: {
              code: "OWNER_PIN_REQUIRED",
              message: `Owner PIN is required for cash-out above ₹${maxWithoutPin.toFixed(2)}.`,
            },
          },
          { status: 403 }
        );
      }

      if (!verifyPinHash(parsed.data.owner_pin, shopCfg.staff_pin_hash)) {
        const fail = await recordPinFailure(access.shopId, access.user.id);
        const remaining = Math.max(0, MAX_PIN_ATTEMPTS - fail.attempts);
        return NextResponse.json(
          {
            error: {
              code: fail.locked ? "PIN_LOCKED" : "OWNER_PIN_REQUIRED",
              message: fail.locked
                ? "PIN locked for 15 minutes due to repeated failures."
                : `Invalid Owner PIN (${remaining} attempt${remaining === 1 ? "" : "s"} left).`,
            },
          },
          { status: fail.locked ? 429 : 403 }
        );
      }

      pinVerified = true;
      await clearPinFailures(access.shopId, access.user.id);
    }
  }

  const actorName =
    (typeof access.user.user_metadata?.full_name === "string" && access.user.user_metadata.full_name.trim()) ||
    access.user.email ||
    access.role;

  const { data, error } = await admin.rpc("record_cash_drawer_entry", {
    p_shop_id: access.shopId,
    p_branch_id: access.branchId ?? access.shopId,
    p_entry_type: parsed.data.entry_type,
    p_category: parsed.data.category,
    p_amount: parsed.data.amount,
    p_note: parsed.data.note,
    p_pin_verified: pinVerified,
    p_actor_id: access.user.id,
    p_actor_name: actorName,
  });

  if (error) {
    const mapped = mapRpcErrorToHttpStatus(error.message || "Failed to record cash drawer entry");
    return NextResponse.json({ error: mapped.error }, { status: mapped.status });
  }

  return NextResponse.json({ entry: data }, { status: 201 });
}
