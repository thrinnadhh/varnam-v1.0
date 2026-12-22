import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

/**
 * GET /api/admin/recruits
 * Owner-ONLY list of staff recruits awaiting Owner approval (submitted by Admins).
 */
export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, "staff:manage_admins");
  if (!guard.ok) return guard.response;

  if (guard.access.role !== "owner") {
    return NextResponse.json(
      { error: "Forbidden: Only Shop Owner can review pending recruits." },
      { status: 403 }
    );
  }

  const admin = createAdminSupabaseClient();
  const [{ data, error }, { data: usersPage }] = await Promise.all([
    admin
      .from("shop_members")
      .select(
        "id, user_id, display_name, staff_code, role, product_table_access, date_of_joining, phone, recruitment_status, recruited_by, recruitment_note, created_at"
      )
      .eq("shop_id", guard.access.shopId)
      .in("recruitment_status", ["pending_owner_approval", "rejected"])
      .order("created_at", { ascending: false }),
    admin.auth.admin.listUsers({ perPage: 200 }),
  ]);

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  const userMap = new Map(
    (usersPage?.users ?? []).map((u) => [
      u.id,
      {
        email: u.email ?? null,
        name: (u.user_metadata?.full_name as string | undefined) || u.email?.split("@")[0] || "Staff",
      },
    ])
  );

  const recruits = (data ?? []).map((r) => ({
    ...r,
    email: userMap.get(r.user_id as string)?.email ?? null,
    recruited_by_name: r.recruited_by
      ? userMap.get(r.recruited_by as string)?.name ?? "Admin"
      : "Admin",
  }));

  const pending_count = recruits.filter((r) => r.recruitment_status === "pending_owner_approval").length;
  return NextResponse.json({ recruits, pending_count });
}
