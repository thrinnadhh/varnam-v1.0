import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePlatformSuperAdmin } from "@/lib/super-admin-guard";
import { evictRbacCache } from "@/lib/cache";

const patchSchema = z.object({
  is_suspended: z.boolean().optional(),
  feature_flags: z
    .object({
      max_branches: z.number().int().min(1).max(100).optional(),
      vton_enabled: z.boolean().optional(),
      vton_monthly_cap: z.number().int().min(0).max(100000).optional(),
    })
    .optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ shopId: string }> }
) {
  const guard = await requirePlatformSuperAdmin();
  if (!guard.ok) return guard.response;

  const { shopId } = await context.params;
  const parsed = patchSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid tenant update payload" }, { status: 400 });
  }

  const { admin } = guard;
  const { data: existing } = await admin
    .from("shops")
    .select("id, feature_flags")
    .eq("id", shopId)
    .maybeSingle();

  if (!existing) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });

  const updates: Record<string, unknown> = {};
  if (parsed.data.is_suspended !== undefined) updates.is_suspended = parsed.data.is_suspended;
  if (parsed.data.feature_flags) {
    updates.feature_flags = {
      ...((existing.feature_flags as Record<string, unknown>) ?? {}),
      ...parsed.data.feature_flags,
    };
  }

  const { data, error } = await admin
    .from("shops")
    .update(updates)
    .eq("id", shopId)
    .select("id, shop_code, name, is_suspended, feature_flags")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  // Evict RBAC cache for all members of this shop when suspended/updated
  const { data: members } = await admin
    .from("shop_members")
    .select("user_id")
    .eq("shop_id", shopId);

  for (const m of members ?? []) {
    await evictRbacCache({ userId: m.user_id as string, shopId });
  }

  return NextResponse.json({ tenant: data });
}
