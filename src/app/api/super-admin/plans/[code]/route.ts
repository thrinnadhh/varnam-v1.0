import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePlatformSuperAdmin } from "@/lib/super-admin-guard";

import { recordPlatformAudit } from "@/lib/platform-audit";

const patchPlanSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  description: z.string().trim().max(300).optional().nullable(),
  price_inr_monthly: z.number().int().min(0).optional(),
  annual_price_inr: z.number().min(0).optional().nullable(),
  max_active_dresses: z.number().int().min(1).optional(),
  max_images: z.number().int().min(1).optional(),
  max_photos_per_dress: z.number().int().min(1).max(20).optional(),
  max_branches: z.number().int().min(1).max(100).optional(),
  max_staff: z.number().int().min(1).max(500).optional(),
  is_active: z.boolean().optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ code: string }> }
) {
  const guard = await requirePlatformSuperAdmin();
  if (!guard.ok) return guard.response;

  const { code } = await context.params;
  const parsed = patchPlanSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid plan payload" }, { status: 400 });
  }

  const { data, error } = await guard.admin
    .from("subscription_plans")
    .update({ ...parsed.data, updated_at: new Date().toISOString() })
    .eq("code", code)
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  await recordPlatformAudit({
    actorId: guard.user.id,
    action: "plan.updated",
    metadata: { code, updates: parsed.data },
  });
  return NextResponse.json({ plan: data });
}
