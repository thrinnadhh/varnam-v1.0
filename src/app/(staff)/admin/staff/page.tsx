"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  UserPlus,
  ShieldCheck,
  KeyRound,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Power,
  ScrollText,
} from "lucide-react";
import { RouteGuard } from "@/components/rbac/RouteGuard";
import { AuditLogsSplitView } from "@/components/admin/AuditLogsSplitView";
import { PermissionLogsTable } from "@/components/admin/PermissionLogsTable";
import { ProvisionStaffModal } from "@/components/admin/ProvisionStaffModal";
import { SalespersonPerformancePanel } from "@/components/admin/SalespersonPerformancePanel";
import { PendingRecruitsPanel } from "@/components/admin/PendingRecruitsPanel";
import { DepartmentsPanel } from "@/components/admin/DepartmentsPanel";
import {
  canManageTargetRole,
  getRoleDisplayLabel,
  STAFF_ROLES,
  type StaffRole,
} from "@/lib/rbac/permissions";
import { useStaffSession } from "@/hooks/useStaffSession";

interface StaffMemberRow {
  id: string;
  shop_id: string;
  branch_id: string;
  user_id: string;
  role: StaffRole;
  custom_role_label?: string | null;
  staff_code?: string | null;
  product_table_access?: "off" | "read_only" | "read_write";
  date_of_joining?: string | null;
  phone?: string | null;
  can_update_bills?: boolean;
  can_approve_prices?: boolean;
  can_update_permissions?: boolean;
  is_active: boolean;
  email: string | null;
  name: string;
  created_at: string;
}

type StaffTab = "directory" | "departments" | "recruits" | "performance" | "accountability" | "audit-logs" | "permission-logs";

function StaffManagementInner() {
  const { user } = useStaffSession();
  const actorRole = user?.role ?? null;
  const router = useRouter();
  const searchParams = useSearchParams();

  const rawTab = searchParams.get("tab") || "directory";
  const initialTab: StaffTab =
    rawTab === "audit" || rawTab === "audit-logs"
      ? "audit-logs"
      : rawTab === "permission-logs" || rawTab === "perms"
      ? actorRole === "owner"
        ? "permission-logs"
        : "directory"
      : rawTab === "recruits"
      ? actorRole === "owner"
        ? "recruits"
        : "directory"
      : rawTab === "departments"
      ? "departments"
      : rawTab === "performance"
      ? "performance"
      : rawTab === "accountability"
      ? "accountability"
      : "directory";

  const [tab, setTab] = useState<StaffTab>(initialTab);
  const [auditActorId, setAuditActorId] = useState(searchParams.get("actor_id") || "");
  const [permTargetUserId, setPermTargetUserId] = useState(
    searchParams.get("target_user_id") || ""
  );

  // Enforce Owner-only fallback if an admin navigates to ?tab=permission-logs
  useEffect(() => {
    if (tab === "permission-logs" && actorRole && actorRole !== "owner") {
      setTab("directory");
      router.replace("/admin/staff");
    }
  }, [tab, actorRole, router]);

  const [members, setMembers] = useState<StaffMemberRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [accountability, setAccountability] = useState<
    Array<{
      user_id: string;
      email: string | null;
      role: string;
      bills_closed: number;
      net_revenue: number;
      avg_discount_pct: number;
      override_count: number;
      void_count: number;
      return_count: number;
    }>
  >([]);

  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [newRole, setNewRole] = useState<StaffRole>("salesperson");
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [provisionOpen, setProvisionOpen] = useState(false);
  const [roleFilter, setRoleFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");

  const customRoles = Array.from(
    new Set(
      members
        .map((m) => m.custom_role_label?.trim())
        .filter((r): r is string => Boolean(r))
    )
  ).sort((a, b) => a.localeCompare(b));

  const filteredMembers = members.filter((m) => {
    if (roleFilter !== "all") {
      if (roleFilter.startsWith("custom:")) {
        const targetLabel = roleFilter.slice(7).toLowerCase();
        if ((m.custom_role_label || "").trim().toLowerCase() !== targetLabel) return false;
      } else if (m.role !== roleFilter) {
        return false;
      }
    }
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      const hit =
        m.name.toLowerCase().includes(q) ||
        (m.email || "").toLowerCase().includes(q) ||
        (m.staff_code || "").toLowerCase().includes(q) ||
        (m.custom_role_label || "").toLowerCase().includes(q) ||
        getRoleDisplayLabel(m.role).toLowerCase().includes(q);
      if (!hit) return false;
    }
    return true;
  });

  const allowedNewRoles = STAFF_ROLES.filter((r) => canManageTargetRole(actorRole, r));

  const switchTab = useCallback(
    (next: StaffTab, extra?: { actor_id?: string; target_user_id?: string }) => {
      if (next === "permission-logs" && actorRole !== "owner") return;
      setTab(next);
      if (extra?.actor_id !== undefined) setAuditActorId(extra.actor_id);
      if (extra?.target_user_id !== undefined) setPermTargetUserId(extra.target_user_id);
      const sp = new URLSearchParams();
      if (next !== "directory") sp.set("tab", next);
      if (next === "audit-logs" && extra?.actor_id) sp.set("actor_id", extra.actor_id);
      if (next === "permission-logs" && extra?.target_user_id) {
        sp.set("target_user_id", extra.target_user_id);
      }
      const qs = sp.toString();
      router.replace(qs ? `/admin/staff?${qs}` : "/admin/staff", { scroll: false });
    },
    [actorRole, router]
  );

  const loadMembers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [memRes, accRes] = await Promise.all([
        fetch("/api/admin/members", { cache: "no-store" }),
        fetch("/api/admin/staff/accountability", { cache: "no-store" }),
      ]);
      const data = (await memRes.json()) as { error?: string; members?: StaffMemberRow[] };
      if (!memRes.ok) throw new Error(data.error || "Failed to load staff");
      setMembers(data.members ?? []);
      if (accRes.ok) {
        setAccountability(((await accRes.json()) as { rows?: typeof accountability }).rows ?? []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load staff");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  async function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setToast(null);
    try {
      const res = await fetch("/api/admin/members", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: email.trim(),
          name: name.trim() || undefined,
          password: password || undefined,
          role: newRole,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Failed to add staff member");
      setEmail("");
      setName("");
      setPassword("");
      setToast("Staff member added and RBAC cache updated.");
      await loadMembers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add staff");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUpdate(
    member: StaffMemberRow,
    patch: { role?: StaffRole; is_active?: boolean; action?: "clear_pin_lock" }
  ) {
    setError(null);
    setToast(null);
    try {
      const res = await fetch("/api/admin/members", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          member_id: member.id,
          ...patch,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || "Update failed");
      setToast(
        patch.action === "clear_pin_lock"
          ? `Cleared PIN lockout for ${member.email || member.name}.`
          : patch.is_active === false
          ? `${member.email || member.name} disabled and sessions revoked.`
          : `Updated ${member.email || member.name}.`
      );
      await loadMembers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed");
    }
  }

  async function toggleAdminFlag(
    member: StaffMemberRow,
    flag: "can_update_bills" | "can_approve_prices" | "can_update_permissions",
    nextVal: boolean
  ) {
    setError(null);
    setToast(null);
    setBusyId(member.id);
    try {
      const res = await fetch(`/api/admin/staff/${member.id}/admin-permissions`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [flag]: nextVal }),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: unknown };
      if (!res.ok) {
        const msg =
          typeof d.error === "string"
            ? d.error
            : d.error && typeof d.error === "object" && "message" in d.error
            ? String((d.error as { message?: unknown }).message ?? "")
            : "";
        setError(msg || "Failed to toggle admin permission");
        return;
      }
      setToast(`Updated ${member.name}'s ${flag.replace(/_/g, " ")} → ${nextVal ? "ON" : "OFF"}.`);
      await loadMembers();
    } catch {
      setError("Network error while updating admin permission.");
    } finally {
      setBusyId(null);
    }
  }

  async function updateTableAccess(
    member: StaffMemberRow,
    access: "off" | "read_only" | "read_write"
  ) {
    setError(null);
    setToast(null);
    const res = await fetch(`/api/admin/staff/${member.id}/table-permission`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ product_table_access: access }),
    });
    const d = (await res.json()) as { error?: string };
    if (!res.ok) {
      setError(d.error || "Failed to update table permission");
      return;
    }
    setToast(`Updated ${member.email || member.name} table access → ${access}.`);
    await loadMembers();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-[var(--ink)]">
            Staff, Audit &amp; Permissions
          </h1>
          <p className="mt-1 text-xs text-[var(--muted)]">
            {actorRole === "owner"
              ? "Owner access: manage all roles, view split Salesperson/Admin audit logs, and inspect immutable permission assignment history."
              : "Branch Admin access: manage Billing Managers & Salespersons and review split Salesperson/Admin audit logs."}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setProvisionOpen(true)}
          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#B45309] px-4 text-xs font-semibold text-white shadow-xs hover:opacity-95"
        >
          <UserPlus className="h-4 w-4" />
          + Add Staff Member
        </button>
      </div>

      {provisionOpen && (
        <ProvisionStaffModal
          actorRole={actorRole}
          onClose={() => setProvisionOpen(false)}
          onProvisioned={() => void loadMembers()}
        />
      )}

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {toast && (
        <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      <div className="inline-flex flex-wrap rounded-xl border border-[var(--line)] bg-white p-1">
        {(
          [
            ["directory", "Staff Members"],
            ["departments", "Departments"],
            ...(actorRole === "owner" ? ([["recruits", "Pending Recruits (Owner)"]] as const) : []),
            ["performance", "Sales Performance"],
            ["accountability", "Accountability (30d)"],
            ["audit-logs", "Audit Logs"],
            ...(actorRole === "owner"
              ? ([["permission-logs", "Permission Logs (Owner)"]] as const)
              : []),
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => switchTab(k)}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold ${
              tab === k ? "bg-[var(--ink)] text-white" : "text-[var(--muted)]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "departments" && (
        <DepartmentsPanel
          actorRole={actorRole}
          allMembers={members.map((m) => ({
            id: m.id,
            name: m.name,
            role: m.role,
            email: m.email,
          }))}
          onMembersChanged={() => void loadMembers()}
        />
      )}

      {tab === "recruits" && actorRole === "owner" && (
        <PendingRecruitsPanel onChanged={() => void loadMembers()} />
      )}

      {tab === "performance" && (
        <SalespersonPerformancePanel
          onViewLogs={(userId) => switchTab("audit-logs", { actor_id: userId })}
        />
      )}

      {tab === "permission-logs" && actorRole === "owner" && (
        <PermissionLogsTable
          key={permTargetUserId || "all"}
          initialTargetUserId={permTargetUserId}
          editableMembers={members}
          onPermissionChanged={() => void loadMembers()}
        />
      )}

      {tab === "accountability" && (
        <div className="overflow-x-auto rounded-2xl border border-[var(--line)] bg-white">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--bg)] text-[11px] uppercase text-[var(--muted)]">
              <tr>
                <th className="px-4 py-2.5">Staff</th>
                <th className="px-4 py-2.5">Role</th>
                <th className="px-4 py-2.5">Bills</th>
                <th className="px-4 py-2.5">Avg Disc %</th>
                <th className="px-4 py-2.5">Overrides</th>
                <th className="px-4 py-2.5">Voids / Returns</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--line)]">
              {accountability.map((a) => (
                <tr key={a.user_id}>
                  <td className="px-4 py-2.5 font-medium">{a.email || a.user_id.slice(0, 8)}</td>
                  <td className="px-4 py-2.5 capitalize">{a.role.replace("_", " ")}</td>
                  <td className="px-4 py-2.5 tabular-nums">{a.bills_closed}</td>
                  <td className="px-4 py-2.5 tabular-nums">{a.avg_discount_pct}%</td>
                  <td className="px-4 py-2.5 tabular-nums">{a.override_count}</td>
                  <td className="px-4 py-2.5 tabular-nums">
                    {a.void_count} / {a.return_count}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === "audit-logs" && (
        <AuditLogsSplitView
          key={auditActorId || "all"}
          initialActorId={auditActorId}
          initialAction={searchParams.get("action") || "all"}
          initialQuery={searchParams.get("q") || ""}
        />
      )}

      {tab === "directory" && (
        <>
          {/* Role & Search Filter Bar */}
          <div className="mb-3 flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--line)] bg-white p-3 text-xs">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, email, code, or role..."
              className="min-h-[38px] flex-1 min-w-[180px] rounded-xl border border-[var(--line)] px-3 outline-none focus:border-[var(--accent)]"
            />
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="min-h-[38px] rounded-xl border border-[var(--line)] bg-white px-3 font-medium"
            >
              <option value="all">All Roles ({members.length})</option>
              <option value="owner">Owner</option>
              <option value="admin">Admin</option>
              <option value="billing_manager">Cash Manager</option>
              <option value="salesperson">Salesperson</option>
              {customRoles.map((cr) => (
                <option key={cr} value={`custom:${cr}`}>
                  {cr} (Custom)
                </option>
              ))}
            </select>
            {roleFilter !== "all" || searchQuery.trim() ? (
              <button
                type="button"
                onClick={() => {
                  setRoleFilter("all");
                  setSearchQuery("");
                }}
                className="min-h-[38px] rounded-xl border border-[var(--line)] px-3 font-semibold text-[var(--muted)] hover:text-[var(--ink)]"
              >
                Clear
              </button>
            ) : null}
          </div>

          {/* Staff List (Use '+ Add Staff Member' above to provision securely) */}
          <div className="overflow-hidden rounded-2xl border border-[var(--line)] bg-white">
            {loading ? (
              <div className="flex items-center justify-center gap-2 py-12 text-xs text-[var(--muted)]">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading staff directory...
              </div>
            ) : filteredMembers.length === 0 ? (
              <div className="py-12 text-center text-xs text-[var(--muted)]">
                No staff members match this filter.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[var(--line)] bg-[var(--bg)] text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                    <tr>
                      <th className="px-4 py-3">Member</th>
                      <th className="px-4 py-3">Role</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--line)]">
                    {filteredMembers.map((m) => {
                      const canManageRow = canManageTargetRole(actorRole, m.role);
                      return (
                        <tr key={m.id} className={!m.is_active ? "opacity-60" : undefined}>
                          <td className="px-4 py-3">
                            <p className="font-semibold text-[var(--ink)]">
                              {m.name}
                              {m.staff_code && (
                                <span className="ml-1.5 rounded bg-[var(--bg)] px-1.5 py-0.5 font-mono text-[10px] font-normal text-[var(--muted)]">
                                  {m.staff_code}
                                </span>
                              )}
                            </p>
                            <p className="text-[11px] text-[var(--muted)]">
                              {m.email || "—"}
                              {m.date_of_joining ? ` · DOJ: ${m.date_of_joining}` : ""}
                            </p>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {canManageRow ? (
                                <select
                                  value={m.role}
                                  onChange={(e) =>
                                    void handleUpdate(m, { role: e.target.value as StaffRole })
                                  }
                                  className="rounded-lg border border-[var(--line)] bg-white px-2.5 py-1.5 text-xs font-medium"
                                >
                                  {allowedNewRoles.map((r) => (
                                    <option key={r} value={r}>
                                      {getRoleDisplayLabel(r)}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-900">
                                  <ShieldCheck className="h-3 w-3" />
                                  {getRoleDisplayLabel(m.role)}
                                </span>
                              )}
                              {m.custom_role_label && (
                                <span className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-800">
                                  {m.custom_role_label}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                                m.is_active
                                  ? "border border-emerald-200 bg-emerald-50 text-emerald-700"
                                  : "border border-slate-200 bg-slate-100 text-slate-600"
                              }`}
                            >
                              {m.is_active ? "Active" : "Disabled"}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => switchTab("audit-logs", { actor_id: m.user_id })}
                                className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--muted)] hover:text-[var(--ink)]"
                              >
                                <ScrollText className="h-3.5 w-3.5" />
                                View Logs
                              </button>
                              {actorRole === "owner" && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    switchTab("permission-logs", { target_user_id: m.user_id })
                                  }
                                  className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50/60 px-2.5 py-1.5 text-[11px] font-medium text-amber-900 hover:bg-amber-100"
                                >
                                  <ShieldCheck className="h-3.5 w-3.5" />
                                  Perm History
                                </button>
                              )}
                              {actorRole === "owner" && m.role === "admin" && (
                                <div className="inline-flex items-center gap-1 rounded-lg border border-[#E6DDD0] bg-[#FAF7F2] px-1.5 py-1">
                                  {(
                                    [
                                      ["can_update_bills", "Bills", m.can_update_bills ?? true],
                                      ["can_approve_prices", "Approve Prices", m.can_approve_prices ?? true],
                                      ["can_update_permissions", "Perms", m.can_update_permissions ?? true],
                                    ] as const
                                  ).map(([flag, lbl, on]) => (
                                    <button
                                      key={flag}
                                      type="button"
                                      role="switch"
                                      aria-checked={on}
                                      disabled={busyId === m.id}
                                      onClick={() => void toggleAdminFlag(m, flag, !on)}
                                      title={`Toggle ${lbl} for ${m.name}`}
                                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold transition disabled:opacity-50 ${
                                        on
                                          ? "bg-emerald-100 text-emerald-900"
                                          : "bg-rose-100 text-rose-800 line-through"
                                      }`}
                                    >
                                      {lbl}: {on ? "ON" : "OFF"}
                                    </button>
                                  ))}
                                </div>
                              )}
                              {canManageRow ? (
                                <>
                                  <select
                                    aria-label="Product table access"
                                    value={m.product_table_access ?? "read_only"}
                                    onChange={(e) =>
                                      void updateTableAccess(
                                        m,
                                        e.target.value as "off" | "read_only" | "read_write"
                                      )
                                    }
                                    className="rounded-lg border border-[var(--line)] bg-white px-2 py-1 text-[11px] font-medium"
                                  >
                                    <option value="off">Table: Off</option>
                                    <option value="read_only">Table: Read Only</option>
                                    <option value="read_write">Table: Read &amp; Write</option>
                                  </select>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleUpdate(m, { action: "clear_pin_lock" })
                                    }
                                    title="Clear PIN Lockout"
                                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--muted)] hover:text-[var(--ink)]"
                                  >
                                    <KeyRound className="h-3.5 w-3.5" />
                                    Clear Lock
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleUpdate(m, { is_active: !m.is_active })
                                    }
                                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold ${
                                      m.is_active
                                        ? "border-rose-200 text-rose-700 hover:bg-rose-50"
                                        : "border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                                    }`}
                                  >
                                    <Power className="h-3.5 w-3.5" />
                                    {m.is_active ? "Disable" : "Enable"}
                                  </button>
                                </>
                              ) : (
                                <span className="text-[11px] text-[var(--muted)]">
                                  Owner-managed
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export default function AdminStaffPage() {
  return (
    <RouteGuard requiredPermission={["staff:manage_branch", "staff:manage_admins"]}>
      <Suspense fallback={<div className="py-12 text-center text-xs text-[var(--muted)]">Loading...</div>}>
        <StaffManagementInner />
      </Suspense>
    </RouteGuard>
  );
}
