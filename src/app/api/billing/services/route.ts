import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const createServiceSchema = z.object({
  name: z.string().trim().min(1).max(80),
  default_price: z.number().min(0).max(1_000_000),
  hsn_code: z.string().trim().max(16).default("998822"),
  gst_rate: z.number().min(0).max(28).default(5),
  is_active: z.boolean().default(true),
});

const patchServiceSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(80).optional(),
  default_price: z.number().min(0).max(1_000_000).optional(),
  hsn_code: z.string().trim().max(16).optional(),
  gst_rate: z.number().min(0).max(28).optional(),
  is_active: z.boolean().optional(),
});

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, "billing:checkout");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  if (!["owner", "admin", "billing_manager"].includes(access.role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin
    .from("shop_service_items")
    .select("id, shop_id, name, default_price, hsn_code, gst_rate, is_active, created_at")
    .eq("shop_id", access.shopId)
    .order("created_at", { ascending: true });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({
    services: (data ?? []).map((s) => ({
      ...s,
      default_price: Number(s.default_price ?? 0),
      gst_rate: Number(s.gst_rate ?? 0),
    })),
  });
}

export async function POST(req: Request) {
  const guard = await requireStaffAccess(req, ["settings:shop_ops_edit", "settings:shop_edit"]);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  if (access.role !== "owner" && access.role !== "admin") {
    return NextResponse.json({ error: "Forbidden: Only Owner or Admin can manage counter services." }, { status: 403 });
  }

  const parsed = createServiceSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid service item payload", details: parsed.error.flatten() }, { status: 400 });
  }

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin
    .from("shop_service_items")
    .insert({
      shop_id: access.shopId,
      name: parsed.data.name,
      default_price: parsed.data.default_price,
      hsn_code: parsed.data.hsn_code,
      gst_rate: parsed.data.gst_rate,
      is_active: parsed.data.is_active,
    })
    .select("id, shop_id, name, default_price, hsn_code, gst_rate, is_active, created_at")
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ service: data }, { status: 201 });
}

export async function PATCH(req: Request) {
  const guard = await requireStaffAccess(req, ["settings:shop_ops_edit", "settings:shop_edit"]);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  if (access.role !== "owner" && access.role !== "admin") {
    return NextResponse.json({ error: "Forbidden: Only Owner or Admin can manage counter services." }, { status: 403 });
  }

  const parsed = patchServiceSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid service update payload", details: parsed.error.flatten() }, { status: 400 });
  }

  const updates: Record<string, unknown> = {};
  if (parsed.data.name !== undefined) updates.name = parsed.data.name;
  if (parsed.data.default_price !== undefined) updates.default_price = parsed.data.default_price;
  if (parsed.data.hsn_code !== undefined) updates.hsn_code = parsed.data.hsn_code;
  if (parsed.data.gst_rate !== undefined) updates.gst_rate = parsed.data.gst_rate;
  if (parsed.data.is_active !== undefined) updates.is_active = parsed.data.is_active;

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ error: "No fields provided to update" }, { status: 400 });
  }

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin
    .from("shop_service_items")
    .update(updates)
    .eq("id", parsed.data.id)
    .eq("shop_id", access.shopId)
    .select("id, shop_id, name, default_price, hsn_code, gst_rate, is_active, created_at")
    .single();

  if (error || !data) {
    return NextResponse.json({ error: error?.message || "Service not found" }, { status: error ? 400 : 404 });
  }

  return NextResponse.json({ service: data });
}
