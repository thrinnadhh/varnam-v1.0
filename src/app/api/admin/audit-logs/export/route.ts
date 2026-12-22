import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { hasPermission } from "@/lib/rbac/permissions";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

function sanitizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  // Formula-injection neutralization for Excel/Sheets
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function toIstRangeIso(dateStr: string, endOfDay: boolean): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  return `${dateStr}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}+05:30`;
}

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, ["staff:manage_branch", "staff:manage_admins"]);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const url = new URL(req.url);
  const actorId = (url.searchParams.get("actor_id") || "").trim();
  const actionFilter = (url.searchParams.get("action") || "").trim();
  const requestedBranchId = (url.searchParams.get("branch_id") || "").trim();
  const branchId = hasPermission(access.role, "branch:switch_all")
    ? requestedBranchId
    : access.branchId;
  const roleGroup = (url.searchParams.get("role_group") || "").trim().toLowerCase();
  const q = (url.searchParams.get("q") || "").trim().toLowerCase();
  const fromDate = (url.searchParams.get("from") || "").trim();
  const toDate = (url.searchParams.get("to") || "").trim();

  const admin = createAdminSupabaseClient();
  let query = admin
    .from("audit_logs")
    .select(
      "id, actor_user_id, actor_role, action, entity_type, entity_id, display_code, before_json, after_json, reason, created_at"
    )
    .eq("shop_id", access.shopId)
    .order("created_at", { ascending: false })
    .limit(1000);

  if (actorId) query = query.eq("actor_user_id", actorId);
  if (branchId && branchId !== "all") query = query.eq("branch_id", branchId);
  if (actionFilter && actionFilter !== "all") query = query.eq("action", actionFilter);
  if (roleGroup === "salesperson") query = query.eq("actor_role", "salesperson");
  else if (roleGroup === "admin") query = query.in("actor_role", ["admin", "owner"]);

  const fromIso = fromDate ? toIstRangeIso(fromDate, false) : null;
  const toIso = toDate ? toIstRangeIso(toDate, true) : null;
  if (fromIso) query = query.gte("created_at", fromIso);
  if (toIso) query = query.lte("created_at", toIso);

  const [{ data, error }, { data: members }] = await Promise.all([
    query,
    admin.from("shop_members").select("user_id, staff_code").eq("shop_id", access.shopId),
  ]);

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  const memberCodeMap = new Map(
    (members ?? []).map((m) => [m.user_id as string, (m.staff_code as string | null) ?? ""])
  );
  const userNameMap = new Map<string, string>();
  try {
    const { data: users } = await admin.auth.admin.listUsers({ perPage: 200 });
    for (const u of users?.users ?? []) {
      userNameMap.set(
        u.id,
        (u.user_metadata?.full_name as string | undefined) || u.email?.split("@")[0] || "Staff"
      );
    }
  } catch {
    // non-fatal
  }

  let rows = (data ?? []).map((row) => {
    const before = (row.before_json ?? {}) as Record<string, unknown>;
    const after = (row.after_json ?? {}) as Record<string, unknown>;
    const displayCode =
      (row.display_code as string | null) ||
      (after.display_code as string | undefined) ||
      (before.display_code as string | undefined) ||
      "";
    return {
      created_at: row.created_at as string,
      actor_name: row.actor_user_id
        ? userNameMap.get(row.actor_user_id as string) || "Staff"
        : "System",
      actor_staff_code: row.actor_user_id ? memberCodeMap.get(row.actor_user_id as string) || "" : "",
      actor_role: row.actor_role as string,
      action: row.action as string,
      entity_type: row.entity_type as string,
      display_code: displayCode,
      before_price: before.retail_price ?? "",
      after_price: after.retail_price ?? "",
      before_summary: JSON.stringify(before),
      after_summary: JSON.stringify(after),
      reason: (row.reason as string | null) ?? "",
    };
  });

  if (q) {
    rows = rows.filter((r) => JSON.stringify(r).toLowerCase().includes(q));
  }

  const headers = [
    "Timestamp (IST)",
    "Actor Name",
    "Staff Code",
    "Role",
    "Action",
    "Entity Type",
    "Tag ID",
    "Before Price",
    "After Price",
    "Before",
    "After",
    "Note / Reason",
  ];

  const lines = [
    headers.map(sanitizeCsvCell).join(","),
    ...rows.map((r) =>
      [
        new Date(r.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }),
        r.actor_name,
        r.actor_staff_code,
        r.actor_role,
        r.action,
        r.entity_type,
        r.display_code,
        r.before_price,
        r.after_price,
        r.before_summary,
        r.after_summary,
        r.reason,
      ]
        .map(sanitizeCsvCell)
        .join(",")
    ),
  ];

  const csv = "\uFEFF" + lines.join("\r\n");
  const safeShopCode = access.shopCode.replace(/[^A-Za-z0-9._-]/g, "");
  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="audit-logs-${safeShopCode}-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
