import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import { writeAuditLog } from "@/lib/audit";
import { invalidateInventoryCache } from "@/lib/cache";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const retireSchema = z.object({
  qr_tag_id: z.string().uuid(),
  status: z.enum(["lost", "damaged", "retired"]),
  reason: z.string().trim().max(240).optional(),
});

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, "inventory:print_qr_pdf");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const admin = createAdminSupabaseClient();

  const [healthRes, batchesRes, tagsRes] = await Promise.all([
    admin.rpc("get_qr_pool_health", {
      p_shop_id: access.shopId,
      p_branch_id: access.role === "owner" ? null : access.branchId,
    }),
    admin
      .from("qr_print_batches")
      .select("id, batch_no, layout, tag_count, prefix, start_code, end_code, created_at")
      .eq("shop_id", access.shopId)
      .order("created_at", { ascending: false })
      .limit(50),
    admin
      .from("qr_tags")
      .select("id, tag_code, short_token, batch_no, status, updated_at")
      .eq("shop_id", access.shopId)
      .order("batch_no", { ascending: false })
      .order("tag_code", { ascending: false })
      .limit(100),
  ]);

  return NextResponse.json({
    shop_code: access.shopCode,
    health: healthRes.data ?? {},
    batches: batchesRes.data ?? [],
    recent_tags: tagsRes.data ?? [],
  });
}

export async function POST(req: Request) {
  const guard = await requireStaffAccess(req, "inventory:print_qr_pdf");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const subCheck = await requireActiveSubscription(access.shopId);
  if (!subCheck.ok) return subCheck.response;

  const parsed = retireSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid retire payload" }, { status: 400 });
  }

  const admin = createAdminSupabaseClient();
  const { data: tag } = await admin
    .from("qr_tags")
    .select("id, tag_code, short_token, status")
    .eq("id", parsed.data.qr_tag_id)
    .eq("shop_id", access.shopId)
    .maybeSingle();

  if (!tag) return NextResponse.json({ error: "QR tag not found" }, { status: 404 });

  // Detach from any active dress_item if bound
  await admin
    .from("dress_items")
    .update({ active_qr_tag_id: null })
    .eq("active_qr_tag_id", tag.id)
    .eq("shop_id", access.shopId);

  const { error } = await admin
    .from("qr_tags")
    .update({ status: parsed.data.status, updated_at: new Date().toISOString() })
    .eq("id", tag.id)
    .eq("shop_id", access.shopId);

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  await Promise.all([
    invalidateInventoryCache({
      shopId: access.shopId,
      shopCode: access.shopCode,
      shortTokens: [tag.short_token as string],
    }),
    writeAuditLog({
      shopId: access.shopId,
      branchId: access.branchId,
      actorUserId: access.user.id,
      actorRole: access.role,
      action: `tag.marked_${parsed.data.status}`,
      entityType: "qr_tag",
      entityId: tag.id as string,
      beforeJson: { status: tag.status, tag_code: tag.tag_code },
      afterJson: { status: parsed.data.status },
      reason: parsed.data.reason ?? null,
    }),
  ]);

  return NextResponse.json({ ok: true, tag_code: tag.tag_code, status: parsed.data.status });
}
