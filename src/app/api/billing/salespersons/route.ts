import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

/**
 * GET /api/billing/salespersons
 * Returns active salespersons in the caller's shop for counter billing attribution.
 */
export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, "billing:checkout");
  if (!guard.ok) return guard.response;

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin
    .from("shop_members")
    .select("user_id, display_name, staff_code, role")
    .eq("shop_id", guard.access.shopId)
    .eq("is_active", true)
    .in("role", ["salesperson", "admin", "owner"])
    .order("role", { ascending: false })
    .order("staff_code", { ascending: true });

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  return NextResponse.json({
    salespersons: (data ?? []).map((m) => ({
      user_id: m.user_id as string,
      name: (m.display_name as string | null) || "Staff",
      staff_code: (m.staff_code as string | null) ?? null,
      role: m.role as string,
    })),
  });
}
