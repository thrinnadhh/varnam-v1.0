import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient, resolveAdminUsersByIds } from "@/lib/supabase/admin";

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, ["staff:manage_branch", "staff:manage_admins"]);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const admin = createAdminSupabaseClient();
  const { data, error } = await admin.rpc("get_staff_accountability", {
    p_shop_id: access.shopId,
    p_branch_id: access.role === "owner" ? null : access.branchId,
  });

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  const rawRows = (data ?? []) as Array<Record<string, unknown>>;
  const userMap = await resolveAdminUsersByIds(
    admin,
    rawRows.map((r) => (r.user_id ? String(r.user_id) : null))
  );

  const rows = rawRows.map((r) => ({
    ...r,
    email: userMap.get(String(r.user_id))?.email ?? null,
  }));

  return NextResponse.json({ rows });
}
