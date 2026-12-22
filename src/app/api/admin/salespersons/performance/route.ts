import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { resolveIstRange } from "@/lib/billing/cashflow";
import { hasPermission } from "@/lib/rbac/permissions";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, ["staff:manage_branch", "staff:manage_admins"]);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const url = new URL(req.url);
  const periodRaw = (url.searchParams.get("period") || "monthly").toLowerCase();
  const fromParam = url.searchParams.get("from");
  const toParam = url.searchParams.get("to");

  // Map semi_annual to custom 180-day IST window
  let fromIso: string;
  let toIso: string;
  if (periodRaw === "semi_annual") {
    const now = new Date();
    const start = new Date(now.getTime() - 180 * 86400_000);
    const fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    fromIso = `${fmt.format(start)}T00:00:00.000+05:30`;
    toIso = `${fmt.format(now)}T23:59:59.999+05:30`;
  } else {
    const r = resolveIstRange({ period: periodRaw, from: fromParam, to: toParam });
    fromIso = r.fromIso;
    toIso = r.toIso;
  }

  const branchFilter = hasPermission(access.role, "branch:switch_all") ? null : access.branchId;
  const admin = createAdminSupabaseClient();
  const { data, error } = await admin.rpc("get_shop_salesperson_leaderboard", {
    p_shop_id: access.shopId,
    p_from: fromIso,
    p_to: toIso,
    p_branch_id: branchFilter,
  });

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  return NextResponse.json({
    range: { period: periodRaw, from: fromIso.slice(0, 10), to: toIso.slice(0, 10) },
    rows: data ?? [],
  });
}
