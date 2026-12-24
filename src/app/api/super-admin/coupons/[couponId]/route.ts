import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePlatformSuperAdmin } from "@/lib/super-admin-guard";

const patchSchema = z.object({
  is_active: z.boolean().optional(),
  max_uses: z.number().int().min(1).nullable().optional(),
  description: z.string().trim().max(160).nullable().optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ couponId: string }> }
) {
  const guard = await requirePlatformSuperAdmin();
  if (!guard.ok) return guard.response;

  const { couponId } = await context.params;
  const parsed = patchSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid update payload" }, { status: 400 });
  }

  const { data, error } = await guard.admin
    .from("platform_coupons")
    .update({ ...parsed.data, updated_at: new Date().toISOString() })
    .eq("id", couponId)
    .select("*")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ coupon: data });
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ couponId: string }> }
) {
  const guard = await requirePlatformSuperAdmin();
  if (!guard.ok) return guard.response;

  const { couponId } = await context.params;
  const { error } = await guard.admin
    .from("platform_coupons")
    .delete()
    .eq("id", couponId);

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ ok: true });
}
