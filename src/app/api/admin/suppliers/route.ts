import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const createSupplierSchema = z.object({
  name: z.string().trim().min(2).max(120),
  contact_person: z.string().trim().max(100).nullable().optional(),
  phone: z.string().trim().max(24).nullable().optional(),
  gstin: z.string().trim().max(20).nullable().optional(),
  city: z.string().trim().max(80).nullable().optional(),
  notes: z.string().trim().max(400).nullable().optional(),
});

const patchSupplierSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(2).max(120).optional(),
  contact_person: z.string().trim().max(100).nullable().optional(),
  phone: z.string().trim().max(24).nullable().optional(),
  gstin: z.string().trim().max(20).nullable().optional(),
  city: z.string().trim().max(80).nullable().optional(),
  notes: z.string().trim().max(400).nullable().optional(),
  is_active: z.boolean().optional(),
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

  const admin = createAdminSupabaseClient();
  const [{ data: suppliers, error }, { data: bills }] = await Promise.all([
    admin
      .from("suppliers")
      .select("id, shop_id, name, contact_person, phone, gstin, city, notes, is_active, created_at")
      .eq("shop_id", access.shopId)
      .order("name", { ascending: true }),
    admin
      .from("purchase_bills")
      .select("supplier_id, grand_total, amount_paid, balance_due")
      .eq("shop_id", access.shopId),
  ]);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  const agg = new Map<string, { billed: number; paid: number; payable: number }>();
  for (const b of bills ?? []) {
    const sid = b.supplier_id as string;
    const cur = agg.get(sid) ?? { billed: 0, paid: 0, payable: 0 };
    cur.billed = round2(cur.billed + Number(b.grand_total ?? 0));
    cur.paid = round2(cur.paid + Number(b.amount_paid ?? 0));
    cur.payable = round2(cur.payable + Number(b.balance_due ?? 0));
    agg.set(sid, cur);
  }

  return NextResponse.json({
    suppliers: (suppliers ?? []).map((s) => {
      const totals = agg.get(s.id as string) ?? { billed: 0, paid: 0, payable: 0 };
      return {
        ...s,
        total_billed: totals.billed,
        total_paid: totals.paid,
        total_payable: totals.payable,
      };
    }),
  });
}

export async function POST(req: Request) {
  const guard = await requireStaffAccess(req, "reports:branch_kpi");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  if (access.role !== "owner" && access.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const parsed = createSupplierSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid supplier payload", details: parsed.error.flatten() }, { status: 400 });
  }

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin
    .from("suppliers")
    .insert({
      shop_id: access.shopId,
      name: parsed.data.name,
      contact_person: parsed.data.contact_person ?? null,
      phone: parsed.data.phone ?? null,
      gstin: parsed.data.gstin ? parsed.data.gstin.toUpperCase() : null,
      city: parsed.data.city ?? null,
      notes: parsed.data.notes ?? null,
      is_active: true,
    })
    .select("id, shop_id, name, contact_person, phone, gstin, city, notes, is_active, created_at")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json(
    { supplier: { ...data, total_billed: 0, total_paid: 0, total_payable: 0 } },
    { status: 201 }
  );
}

export async function PATCH(req: Request) {
  const guard = await requireStaffAccess(req, "reports:branch_kpi");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  if (access.role !== "owner" && access.role !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const parsed = patchSupplierSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid supplier update payload", details: parsed.error.flatten() }, { status: 400 });
  }

  const updates: Record<string, unknown> = {};
  if (parsed.data.name !== undefined) updates.name = parsed.data.name;
  if (parsed.data.contact_person !== undefined) updates.contact_person = parsed.data.contact_person;
  if (parsed.data.phone !== undefined) updates.phone = parsed.data.phone;
  if (parsed.data.gstin !== undefined) updates.gstin = parsed.data.gstin ? parsed.data.gstin.toUpperCase() : null;
  if (parsed.data.city !== undefined) updates.city = parsed.data.city;
  if (parsed.data.notes !== undefined) updates.notes = parsed.data.notes;
  if (parsed.data.is_active !== undefined) updates.is_active = parsed.data.is_active;

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: "No fields provided to update" }, { status: 400 });
  }

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin
    .from("suppliers")
    .update(updates)
    .eq("id", parsed.data.id)
    .eq("shop_id", access.shopId)
    .select("id, shop_id, name, contact_person, phone, gstin, city, notes, is_active, created_at")
    .single();

  if (error || !data) {
    return NextResponse.json({ error: error?.message || "Supplier not found" }, { status: error ? 400 : 404 });
  }

  return NextResponse.json({ supplier: data });
}
