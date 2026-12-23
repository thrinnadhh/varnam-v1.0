import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient, resolveAdminUsersByIds } from "@/lib/supabase/admin";

function toIstRangeIso(dateStr: string, endOfDay: boolean): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  return `${dateStr}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}+05:30`;
}

/**
 * GET /api/admin/permission-logs
 * STRICTLY Shop Owner ONLY (returns 403 for admin, billing_manager, salesperson).
 */
export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, "staff:manage_admins");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  if (access.role !== "owner") {
    return NextResponse.json(
      { error: "Forbidden: Permission assignment logs are visible to Shop Owner only." },
      { status: 403 }
    );
  }

  const url = new URL(req.url);
  const targetUserId = (url.searchParams.get("target_user_id") || "").trim();
  const changedBy = (url.searchParams.get("changed_by") || "").trim();
  const permissionKey = (url.searchParams.get("permission_key") || "").trim();
  const fromDate = (url.searchParams.get("from") || "").trim();
  const toDate = (url.searchParams.get("to") || "").trim();
  const page = Math.max(1, Number(url.searchParams.get("page") || 1));
  const limit = Math.min(100, Math.max(10, Number(url.searchParams.get("limit") || 40)));
  const offset = (page - 1) * limit;

  const admin = createAdminSupabaseClient();
  let query = admin
    .from("permission_assignment_logs")
    .select(
      "id, target_user_id, target_staff_code, permission_key, old_value, new_value, changed_by, changed_by_role, note, created_at",
      { count: "exact" }
    )
    .eq("shop_id", access.shopId)
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);

  if (targetUserId) query = query.eq("target_user_id", targetUserId);
  if (changedBy) query = query.eq("changed_by", changedBy);
  if (permissionKey && permissionKey !== "all") query = query.eq("permission_key", permissionKey);
  const fromIso = fromDate ? toIstRangeIso(fromDate, false) : null;
  const toIso = toDate ? toIstRangeIso(toDate, true) : null;
  if (fromIso) query = query.gte("created_at", fromIso);
  if (toIso) query = query.lte("created_at", toIso);

  const [{ data, error, count }, { data: members }] = await Promise.all([
    query,
    admin
      .from("shop_members")
      .select("user_id, staff_code, role")
      .eq("shop_id", access.shopId),
  ]);

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  const memberCodeMap = new Map(
    (members ?? []).map((m) => [m.user_id as string, (m.staff_code as string | null) ?? null])
  );
  const userMap = await resolveAdminUsersByIds(admin, [
    ...(members ?? []).map((m) => m.user_id as string),
    ...(data ?? []).map((row) => row.target_user_id as string | null),
    ...(data ?? []).map((row) => row.changed_by as string | null),
  ]);
  const userNameMap = new Map(
    Array.from(userMap.entries()).map(([id, u]) => [id, u.name])
  );

  const logs = (data ?? []).map((row) => ({
    ...row,
    target_name: row.target_user_id
      ? userNameMap.get(row.target_user_id as string) || "Staff"
      : "—",
    target_staff_code:
      (row.target_staff_code as string | null) ??
      (row.target_user_id ? memberCodeMap.get(row.target_user_id as string) ?? null : null),
    changed_by_name: row.changed_by
      ? userNameMap.get(row.changed_by as string) || "Staff"
      : "System",
  }));

  const resolvedMembers = (members ?? []).map((m) => ({
    user_id: m.user_id as string,
    name: userNameMap.get(m.user_id as string) || "Staff",
    staff_code: (m.staff_code as string | null) ?? null,
    role: m.role as string,
  }));

  return NextResponse.json({
    logs,
    members: resolvedMembers,
    page,
    limit,
    total: count ?? logs.length,
    has_more: offset + logs.length < (count ?? 0),
  });
}
