import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePlatformSuperAdmin } from "@/lib/super-admin-guard";

const createCouponSchema = z.object({
  code: z.string().trim().min(2).max(40),
  description: z.string().trim().max(160).optional().nullable(),
  discount_type: z.enum(["percent", "flat", "free_trial"]),
  discount_value: z.number().min(0).default(0),
  trial_days: z.number().int().min(1).max(365).default(14),
  max_uses: z.number().int().min(1).optional().nullable(),
  expires_at: z.string().datetime().optional().nullable(),
  is_active: z.boolean().default(true),
});

export async function GET() {
  const guard = await requirePlatformSuperAdmin();
  if (!guard.ok) return guard.response;

  const { data, error } = await guard.admin
    .from("platform_coupons")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ coupons: data ?? [] });
}

export async function POST(req: Request) {
  const guard = await requirePlatformSuperAdmin();
  if (!guard.ok) return guard.response;

  const parsed = createCouponSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid coupon payload" },
      { status: 400 }
    );
  }

  const d = parsed.data;
  const { data, error } = await guard.admin
    .from("platform_coupons")
    .insert({
      code: d.code.toUpperCase(),
      description: d.description ?? null,
      discount_type: d.discount_type,
      discount_value: d.discount_type === "free_trial" ? 0 : d.discount_value,
      trial_days: d.trial_days,
      max_uses: d.max_uses ?? null,
      expires_at: d.expires_at ?? null,
      is_active: d.is_active,
    })
    .select("*")
    .single();

  if (error) {
    return NextResponse.json(
      { error: error.code === "23505" ? "Coupon code already exists." : error.message },
      { status: error.code === "23505" ? 409 : 400 }
    );
  }
  return NextResponse.json({ coupon: data }, { status: 201 });
}
