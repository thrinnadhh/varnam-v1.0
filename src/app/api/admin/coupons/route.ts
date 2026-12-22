import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { recordAuditLog } from "@/lib/audit/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const createCouponSchema = z.object({
  code: z
    .string()
    .trim()
    .min(3)
    .max(32)
    .transform((v) => v.toUpperCase().replace(/[^A-Z0-9_-]/g, "")),
  description: z.string().trim().max(180).optional().nullable(),
  discount_type: z.enum(["flat", "percent"]),
  discount_value: z.number().finite().positive(),
  max_discount_cap: z.number().finite().positive().optional().nullable(),
  min_order_amount: z.number().finite().min(0).default(0),
  valid_until: z.string().optional().nullable(),
  max_uses: z.number().int().positive().optional().nullable(),
  allow_stacking: z.boolean().default(false),
});

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, ["staff:manage_branch", "staff:manage_admins"]);
  if (!guard.ok) return guard.response;

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin
    .from("shop_coupons")
    .select("*")
    .eq("shop_id", guard.access.shopId)
    .order("created_at", { ascending: false });

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ coupons: data ?? [] });
}

export async function POST(req: Request) {
  const guard = await requireStaffAccess(req, ["staff:manage_branch", "staff:manage_admins"]);
  if (!guard.ok) return guard.response;

  const parsed = createCouponSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid coupon payload" },
      { status: 400 }
    );
  }

  const input = parsed.data;
  if (input.discount_type === "percent" && input.discount_value > 100) {
    return NextResponse.json({ error: "Percentage discount cannot exceed 100%." }, { status: 400 });
  }

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin
    .from("shop_coupons")
    .insert({
      shop_id: guard.access.shopId,
      code: input.code,
      description: input.description ?? null,
      discount_type: input.discount_type,
      discount_value: input.discount_value,
      max_discount_cap: input.max_discount_cap ?? null,
      min_order_amount: input.min_order_amount,
      valid_until: input.valid_until ? new Date(input.valid_until).toISOString() : null,
      max_uses: input.max_uses ?? null,
      allow_stacking: input.allow_stacking,
      is_active: true,
      created_by: guard.access.user.id,
    })
    .select()
    .single();

  if (error) {
    const dup = /duplicate|unique/i.test(error.message);
    return NextResponse.json({ error: error.message }, { status: dup ? 409 : 400 });
  }

  await recordAuditLog({
    shopId: guard.access.shopId,
    branchId: guard.access.branchId,
    actorUserId: guard.access.user.id,
    actorRole: guard.access.role,
    action: "coupon_created",
    entityType: "shop_coupon",
    entityId: data.id as string,
    displayCode: input.code,
    after: {
      code: input.code,
      discount_type: input.discount_type,
      discount_value: input.discount_value,
      max_uses: input.max_uses ?? null,
    },
    summary: `Created coupon ${input.code}`,
  });

  return NextResponse.json({ coupon: data }, { status: 201 });
}
