import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, ["settings:shop_ops_edit", "settings:shop_edit"]);
  if (!guard.ok) return guard.response;

  const nowIso = new Date().toISOString();
  const admin = createAdminSupabaseClient();

  const { data, error } = await admin
    .from("owner_notices")
    .select("id, title, message, severity, is_dismissible, created_at, expires_at")
    .eq("shop_id", guard.access.shopId)
    .eq("show_as_popup", true)
    .is("acknowledged_at", null)
    .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
    .order("created_at", { ascending: false })
    .limit(5);

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ notices: data ?? [] });
}
