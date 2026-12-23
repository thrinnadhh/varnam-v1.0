import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export async function recordPlatformAudit(params: {
  actorId: string | null;
  action: string;
  targetShopId?: string | null;
  metadata?: Record<string, unknown>;
}) {
  try {
    const admin = createAdminSupabaseClient();
    await admin.from("platform_audit_logs").insert({
      actor_id: params.actorId,
      action: params.action,
      target_shop_id: params.targetShopId ?? null,
      metadata: params.metadata ?? {},
    });
  } catch (err) {
    console.error("recordPlatformAudit failed:", err);
  }
}
