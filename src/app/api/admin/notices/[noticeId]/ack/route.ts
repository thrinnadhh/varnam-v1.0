import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export async function POST(
  req: Request,
  context: { params: Promise<{ noticeId: string }> }
) {
  const guard = await requireStaffAccess(req, ["settings:shop_ops_edit", "settings:shop_edit"]);
  if (!guard.ok) return guard.response;

  const { noticeId } = await context.params;
  const admin = createAdminSupabaseClient();

  const { data: existing } = await admin
    .from("owner_notices")
    .select("id, severity")
    .eq("id", noticeId)
    .eq("shop_id", guard.access.shopId)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: "Notice not found" }, { status: 404 });
  }

  // Urgent platform notices can only be acknowledged/dismissed by the Shop Owner (AUD-06)
  if (existing.severity === "urgent" && guard.access.role !== "owner") {
    return NextResponse.json(
      { error: "Forbidden: Urgent platform notices must be acknowledged by the Shop Owner." },
      { status: 403 }
    );
  }

  const { data, error } = await admin
    .from("owner_notices")
    .update({
      acknowledged_at: new Date().toISOString(),
      acknowledged_by: guard.access.user.id,
    })
    .eq("id", noticeId)
    .eq("shop_id", guard.access.shopId)
    .select("id, acknowledged_at")
    .maybeSingle();

  if (error || !data) {
    return NextResponse.json({ error: "Notice not found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true, notice: data });
}
