import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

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

  // Attach emails safely
  const userMap = new Map<string, string>();
  try {
    const { data: users } = await admin.auth.admin.listUsers({ perPage: 200 });
    for (const u of users?.users ?? []) {
      if (u.email) userMap.set(u.id, u.email);
    }
  } catch {
    // non-fatal
  }

  const rows = ((data ?? []) as Array<Record<string, unknown>>).map((r) => ({
    ...r,
    email: userMap.get(String(r.user_id)) ?? null,
  }));

  return NextResponse.json({ rows });
}
