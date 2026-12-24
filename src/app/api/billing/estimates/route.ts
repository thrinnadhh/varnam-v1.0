import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import { mapRpcErrorToHttpStatus } from "@/lib/qr-tokens";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const estimateSchema = z.object({
  estimate_type: z.enum(["estimate", "alteration"]).default("estimate"),
  customer_name: z.string().trim().max(120).nullable().optional(),
  customer_phone: z.string().trim().max(24).nullable().optional(),
  pickup_at: z.string().trim().max(64).nullable().optional(),
  expires_at: z.string().trim().max(64).nullable().optional(),
  notes: z.string().trim().max(400).nullable().optional(),
  discount_amount: z.number().min(0).default(0),
  items: z
    .array(
      z.object({
        piece_id: z.string().uuid().nullable().optional(),
        variant_id: z.string().uuid().nullable().optional(),
        item_name: z.string().trim().min(1).max(160),
        size: z.string().trim().max(20).nullable().optional(),
        hsn_code: z.string().trim().max(16).nullable().optional(),
        qty: z.number().int().min(1).default(1),
        unit_price: z.number().min(0),
        tax_rate: z.number().min(0).max(50).default(5),
        alteration_note: z.string().trim().max(240).nullable().optional(),
      })
    )
    .min(1),
});

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, "billing:checkout");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const url = new URL(req.url);
  const status = url.searchParams.get("status")?.trim() || "";
  const estimateType = url.searchParams.get("type")?.trim() || "";
  const requestedBranch = url.searchParams.get("branch_id")?.trim() || "";

  const admin = createAdminSupabaseClient();
  let query = admin
    .from("estimates")
    .select(
      "id, shop_id, branch_id, estimate_number, estimate_type, status, customer_name, customer_phone, pickup_at, notes, subtotal, discount_amount, tax_amount, grand_total, converted_invoice_id, created_by_name, created_at, expires_at, estimate_items(id, piece_id, variant_id, item_name, size, hsn_code, qty, unit_price, tax_rate, line_total, alteration_note)"
    )
    .eq("shop_id", access.shopId)
    .order("created_at", { ascending: false })
    .limit(200);

  if (access.role === "owner") {
    if (requestedBranch && /^[0-9a-f-]{36}$/i.test(requestedBranch)) {
      query = query.eq("branch_id", requestedBranch);
    }
  } else {
    query = query.eq("branch_id", access.branchId);
  }

  if (status && ["open", "converted", "cancelled", "expired"].includes(status)) {
    query = query.eq("status", status);
  }
  if (estimateType && ["estimate", "alteration"].includes(estimateType)) {
    query = query.eq("estimate_type", estimateType);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  const estimates = (data ?? []).map((row) => ({
    ...row,
    subtotal: Number(row.subtotal ?? 0),
    discount_amount: Number(row.discount_amount ?? 0),
    tax_amount: Number(row.tax_amount ?? 0),
    grand_total: Number(row.grand_total ?? 0),
    items: ((row.estimate_items ?? []) as Array<Record<string, unknown>>).map((it) => ({
      ...it,
      qty: Number(it.qty ?? 1),
      unit_price: Number(it.unit_price ?? 0),
      tax_rate: Number(it.tax_rate ?? 0),
      line_total: Number(it.line_total ?? 0),
    })),
  }));

  return NextResponse.json({
    estimates,
    open_count: estimates.filter((e) => e.status === "open").length,
  });
}

export async function POST(req: Request) {
  const guard = await requireStaffAccess(req, "billing:checkout");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const subCheck = await requireActiveSubscription(access.shopId);
  if (!subCheck.ok) return subCheck.response;

  const parsed = estimateSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid estimate payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const actorName =
    (typeof access.user.user_metadata?.full_name === "string" && access.user.user_metadata.full_name.trim()) ||
    access.user.email ||
    access.role;

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin.rpc("create_estimate_slip", {
    p_shop_id: access.shopId,
    p_branch_id: access.branchId ?? access.shopId,
    p_payload: parsed.data,
    p_actor_id: access.user.id,
    p_actor_name: actorName,
  });

  if (error) {
    const mapped = mapRpcErrorToHttpStatus(error.message || "Failed to create estimate");
    return NextResponse.json({ error: mapped.error }, { status: mapped.status });
  }

  return NextResponse.json({ estimate: data }, { status: 201 });
}
