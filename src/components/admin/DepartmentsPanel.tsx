"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Building2,
  Plus,
  Sparkles,
  Users,
  UserPlus,
  Pencil,
  Trash2,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Phone,
  Clock,
  X,
} from "lucide-react";
import { extractApiError } from "@/lib/api/client";
import {
  DEPARTMENT_COLOR_STYLES,
  DEPARTMENT_QUICK_CHIPS,
  ROSTER_ROLE_CHIPS,
  type DepartmentColorToken,
} from "@/lib/departments/constants";
import { getRoleDisplayLabel, type StaffRole } from "@/lib/rbac/permissions";

interface DepartmentRow {
  id: string;
  branch_id: string | null;
  name: string;
  description: string | null;
  color_token: DepartmentColorToken;
  is_active: boolean;
  appStaffCount: number;
  rosterStaffCount: number;
}

interface AppStaffRow {
  id: string;
  user_id: string;
  role: StaffRole;
  staff_code: string | null;
  name: string;
  email: string | null;
  is_active: boolean;
}

interface RosterStaffRow {
  id: string;
  department_id: string;
  full_name: string;
  phone: string | null;
  role_title: string;
  shift_note: string | null;
  compensation_note?: string | null;
  status: "active" | "inactive";
  joined_on: string | null;
}

interface ExistingMemberOption {
  id: string;
  name: string;
  role: StaffRole;
  email: string | null;
}

export function DepartmentsPanel({
  actorRole,
  allMembers,
  onMembersChanged,
}: {
  actorRole: StaffRole | null;
  allMembers: ExistingMemberOption[];
  onMembersChanged: () => void;
}) {
  const isOwner = actorRole === "owner";

  const [departments, setDepartments] = useState<DepartmentRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [appStaff, setAppStaff] = useState<AppStaffRow[]>([]);
  const [rosterStaff, setRosterStaff] = useState<RosterStaffRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  // Add Department Modal
  const [deptModalOpen, setDeptModalOpen] = useState(false);
  const [deptName, setDeptName] = useState("");
  const [deptDesc, setDeptDesc] = useState("");
  const [deptColor, setDeptColor] = useState<DepartmentColorToken>("indigo");

  // Add Staff Modal inside Department
  const [staffModalOpen, setStaffModalOpen] = useState(false);
  const [staffMode, setStaffMode] = useState<"roster" | "assign_existing">("roster");
  const [fullName, setFullName] = useState("");
  const [roleTitle, setRoleTitle] = useState("Cleaning Staff");
  const [phone, setPhone] = useState("");
  const [shiftNote, setShiftNote] = useState("");
  const [compNote, setCompNote] = useState("");
  const [assignMemberId, setAssignMemberId] = useState("");

  const loadDepartments = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/departments", { cache: "no-store" });
      const json = (await res.json().catch(() => null)) as {
        departments?: DepartmentRow[];
        error?: unknown;
      } | null;
      if (!res.ok) {
        setError(extractApiError(json, "Failed to load departments").message);
        return;
      }
      const list = json?.departments ?? [];
      setDepartments(list);
      if (list.length > 0 && (!selectedId || !list.some((d) => d.id === selectedId))) {
        setSelectedId(list[0].id);
      } else if (list.length === 0) {
        setSelectedId(null);
      }
    } catch {
      setError("Network error while loading departments.");
    } finally {
      setLoading(false);
    }
  }, [selectedId]);

  const loadDepartmentStaff = useCallback(async (deptId: string) => {
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/admin/departments/${deptId}/staff`, { cache: "no-store" });
      const json = (await res.json().catch(() => null)) as {
        appStaff?: AppStaffRow[];
        rosterStaff?: RosterStaffRow[];
        error?: unknown;
      } | null;
      if (!res.ok) {
        setError(extractApiError(json, "Failed to load department staff").message);
        return;
      }
      setAppStaff(json?.appStaff ?? []);
      setRosterStaff(json?.rosterStaff ?? []);
    } catch {
      setError("Network error while loading department staff.");
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDepartments();
  }, [loadDepartments]);

  useEffect(() => {
    if (selectedId) void loadDepartmentStaff(selectedId);
    else {
      setAppStaff([]);
      setRosterStaff([]);
    }
  }, [selectedId, loadDepartmentStaff]);

  async function seedStarters() {
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/departments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ seedDefaults: true }),
      });
      const json = (await res.json().catch(() => null)) as { created_count?: number; error?: unknown } | null;
      if (!res.ok) {
        setError(extractApiError(json, "Failed to seed starter departments").message);
        return;
      }
      setMsg(`Added ${json?.created_count ?? 0} starter department(s).`);
      await loadDepartments();
    } catch {
      setError("Network error while seeding departments.");
    } finally {
      setBusy(false);
    }
  }

  async function createDepartment(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/departments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: deptName.trim(),
          description: deptDesc.trim() || null,
          colorToken: deptColor,
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        department?: DepartmentRow;
        error?: unknown;
      } | null;
      if (!res.ok) {
        setError(extractApiError(json, "Failed to create department").message);
        return;
      }
      setDeptModalOpen(false);
      setDeptName("");
      setDeptDesc("");
      setMsg("Department created.");
      if (json?.department?.id) setSelectedId(json.department.id);
      await loadDepartments();
    } catch {
      setError("Network error while creating department.");
    } finally {
      setBusy(false);
    }
  }

  async function renameDepartment(dept: DepartmentRow) {
    const next = prompt(`Rename department "${dept.name}":`, dept.name)?.trim();
    if (!next || next === dept.name) return;
    setError(null);
    try {
      const res = await fetch(`/api/admin/departments/${dept.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: next }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(extractApiError(json, "Failed to rename department").message);
        return;
      }
      await loadDepartments();
    } catch {
      setError("Network error while renaming department.");
    }
  }

  async function deleteDepartment(dept: DepartmentRow) {
    if (!confirm(`Delete department "${dept.name}"?`)) return;
    setError(null);
    setMsg(null);
    try {
      const res = await fetch(`/api/admin/departments/${dept.id}`, { method: "DELETE" });
      const json = (await res.json().catch(() => null)) as { error?: unknown } | null;
      if (res.status === 409) {
        const forceMsg = extractApiError(json, "Department has active staff.").message;
        if (!confirm(`${forceMsg}\n\nDelete department and all roster staff inside it anyway?`)) return;
        const forceRes = await fetch(`/api/admin/departments/${dept.id}?force=true`, { method: "DELETE" });
        const forceJson = await forceRes.json().catch(() => null);
        if (!forceRes.ok) {
          setError(extractApiError(forceJson, "Failed to delete department").message);
          return;
        }
      } else if (!res.ok) {
        setError(extractApiError(json, "Failed to delete department").message);
        return;
      }
      setMsg(`Deleted "${dept.name}".`);
      await loadDepartments();
      onMembersChanged();
    } catch {
      setError("Network error while deleting department.");
    }
  }

  async function submitAddStaff(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId) return;
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      const body =
        staffMode === "assign_existing"
          ? { mode: "assign_existing", memberId: assignMemberId }
          : {
              mode: "roster",
              fullName: fullName.trim(),
              roleTitle: roleTitle.trim(),
              phone: phone.trim() || null,
              shiftNote: shiftNote.trim() || null,
              compensationNote: compNote.trim() || null,
            };

      const res = await fetch(`/api/admin/departments/${selectedId}/staff`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(extractApiError(json, "Failed to add staff").message);
        return;
      }
      setStaffModalOpen(false);
      setFullName("");
      setPhone("");
      setShiftNote("");
      setCompNote("");
      setAssignMemberId("");
      setMsg(staffMode === "roster" ? "Roster staff added (no app seat used)." : "App staff assigned.");
      await Promise.all([loadDepartments(), loadDepartmentStaff(selectedId)]);
      onMembersChanged();
    } catch {
      setError("Network error while adding staff.");
    } finally {
      setBusy(false);
    }
  }

  async function removeStaff(staffId: string, kind: "roster" | "app", label: string) {
    if (!selectedId) return;
    if (
      !confirm(
        kind === "app"
          ? `Remove "${label}" from this department? (Their app account remains active.)`
          : `Delete roster staff "${label}" permanently?`
      )
    ) {
      return;
    }
    setError(null);
    try {
      const res = await fetch(`/api/admin/departments/${selectedId}/staff/${staffId}?kind=${kind}`, {
        method: "DELETE",
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(extractApiError(json, "Failed to remove staff").message);
        return;
      }
      await Promise.all([loadDepartments(), loadDepartmentStaff(selectedId)]);
      onMembersChanged();
    } catch {
      setError("Network error while removing staff.");
    }
  }

  const selectedDept = departments.find((d) => d.id === selectedId) ?? null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-serif text-lg font-semibold text-[#1B2A4A]">
            Departments &amp; Unified Staff Roster
          </h2>
          <p className="text-xs text-[#5C554E]">
            Organize both app-login staff (Admin, Sales, Cash) and non-login operational staff (Cleaning, Tailors, Helpers).
          </p>
        </div>

        {isOwner && (
          <div className="flex flex-wrap items-center gap-2">
            {departments.length === 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void seedStarters()}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#C8922A]/40 bg-[#F6EAD2] px-3.5 text-xs font-semibold text-[#8F6412]"
              >
                <Sparkles className="h-3.5 w-3.5" /> Add Starter Departments
              </button>
            )}
            <button
              type="button"
              onClick={() => setDeptModalOpen(true)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#1B2A4A] px-3.5 text-xs font-semibold text-[#FAF6F0]"
            >
              <Plus className="h-4 w-4" /> New Department
            </button>
          </div>
        )}
      </div>

      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-xl border border-[#C84B31]/30 bg-[#FBEAE6] px-4 py-2.5 text-xs font-medium text-[#C84B31]">
          <AlertCircle className="h-4 w-4 shrink-0" /> {error}
        </div>
      )}
      {msg && (
        <div className="flex items-center gap-2 rounded-xl border border-[#1F6E58]/30 bg-[#E6F2EE] px-4 py-2.5 text-xs font-medium text-[#1F6E58]">
          <CheckCircle2 className="h-4 w-4 shrink-0" /> {msg}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#5C554E]">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading departments...
        </div>
      ) : departments.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#E4D7C5] bg-white p-10 text-center">
          <Building2 className="mx-auto h-9 w-9 text-[#C8922A]" />
          <p className="mt-2 text-sm font-semibold text-[#1B2A4A]">No departments yet</p>
          <p className="mt-1 text-xs text-[#5C554E]">
            Create custom departments or add starter teams in one click.
          </p>
          {isOwner && (
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void seedStarters()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#C8922A] px-4 py-2 text-xs font-bold text-[#111B31]"
              >
                <Sparkles className="h-3.5 w-3.5" /> Add Starter Departments
              </button>
              <button
                type="button"
                onClick={() => setDeptModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#E4D7C5] bg-[#FAF6F0] px-4 py-2 text-xs font-semibold text-[#1B2A4A]"
              >
                <Plus className="h-3.5 w-3.5" /> Add New Department
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-12">
          {/* Department Cards */}
          <div className="space-y-2.5 lg:col-span-4">
            {departments.map((d) => {
              const style = DEPARTMENT_COLOR_STYLES[d.color_token] ?? DEPARTMENT_COLOR_STYLES.indigo;
              const active = d.id === selectedId;
              return (
                <div
                  key={d.id}
                  className={`rounded-2xl border bg-white p-3.5 transition ${
                    active ? "border-[#1B2A4A] ring-1 ring-[#1B2A4A]/20" : "border-[#E4D7C5]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedId(d.id)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-2">
                        <span className={`h-2.5 w-2.5 rounded-full ${style.dot}`} />
                        <span className="truncate text-sm font-semibold text-[#1B2A4A]">{d.name}</span>
                      </div>
                      {d.description && (
                        <p className="mt-1 line-clamp-1 text-[11px] text-[#5C554E]">{d.description}</p>
                      )}
                      <div className="mt-2 flex flex-wrap gap-1.5 text-[10px] font-semibold">
                        <span className="rounded bg-[#1B2A4A]/10 px-1.5 py-0.5 text-[#1B2A4A]">
                          {d.appStaffCount} App Staff
                        </span>
                        <span className="rounded bg-[#F6EAD2] px-1.5 py-0.5 text-[#8F6412]">
                          {d.rosterStaffCount} Roster Staff
                        </span>
                      </div>
                    </button>
                    {isOwner && (
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => void renameDepartment(d)}
                          title="Rename"
                          className="rounded p-1 text-[#5C554E] hover:bg-[#F3ECE1]"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteDepartment(d)}
                          title="Delete"
                          className="rounded p-1 text-[#5C554E] hover:bg-[#FBEAE6] hover:text-[#C84B31]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Unified Roster Detail */}
          <div className="rounded-2xl border border-[#E4D7C5] bg-white p-5 lg:col-span-8">
            {selectedDept ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4D7C5] pb-3">
                  <div>
                    <h3 className="font-serif text-xl font-semibold text-[#1B2A4A]">
                      {selectedDept.name}
                    </h3>
                    <p className="text-xs text-[#5C554E]">
                      {selectedDept.description || "Manage app-login and operational staff assigned here."}
                    </p>
                  </div>
                  {isOwner && (
                    <button
                      type="button"
                      onClick={() => {
                        setStaffMode("roster");
                        setStaffModalOpen(true);
                      }}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[#1F6E58] px-3.5 text-xs font-semibold text-white"
                    >
                      <UserPlus className="h-3.5 w-3.5" /> + Add Staff
                    </button>
                  )}
                </div>

                {detailLoading ? (
                  <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#5C554E]">
                    <Loader2 className="h-4 w-4 animate-spin" /> Loading staff...
                  </div>
                ) : (
                  <div className="space-y-5">
                    <div>
                      <p className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#5C554E]">
                        <Users className="h-3.5 w-3.5" /> App-Login Staff ({appStaff.length})
                      </p>
                      {appStaff.length === 0 ? (
                        <p className="rounded-xl bg-[#FAF6F0] px-3 py-2.5 text-xs text-[#5C554E]">
                          No app-login accounts assigned to this department.
                        </p>
                      ) : (
                        <div className="divide-y divide-[#E4D7C5] rounded-xl border border-[#E4D7C5]">
                          {appStaff.map((m) => (
                            <div key={m.id} className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                              <div className="min-w-0">
                                <p className="font-semibold text-[#1B2A4A]">
                                  {m.name}{" "}
                                  <span className="ml-1 rounded bg-[#F6EAD2] px-1.5 py-0.5 text-[10px] font-bold text-[#8F6412]">
                                    {getRoleDisplayLabel(m.role)}
                                  </span>
                                </p>
                                <p className="truncate text-[11px] text-[#5C554E]">{m.email || "—"}</p>
                              </div>
                              {isOwner && (
                                <button
                                  type="button"
                                  onClick={() => void removeStaff(m.id, "app", m.name)}
                                  className="rounded-lg border border-[#E4D7C5] px-2 py-1 text-[10px] font-semibold text-[#5C554E] hover:text-[#C84B31]"
                                >
                                  Unassign
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div>
                      <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[#5C554E]">
                        Operational / Roster Staff ({rosterStaff.length})
                      </p>
                      {rosterStaff.length === 0 ? (
                        <p className="rounded-xl bg-[#FAF6F0] px-3 py-2.5 text-xs text-[#5C554E]">
                          No operational staff added yet (e.g., Cleaning Staff, Tailors, Helpers).
                        </p>
                      ) : (
                        <div className="divide-y divide-[#E4D7C5] rounded-xl border border-[#E4D7C5]">
                          {rosterStaff.map((r) => (
                            <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                              <div className="min-w-0">
                                <p className="font-semibold text-[#1B2A4A]">
                                  {r.full_name}{" "}
                                  <span className="ml-1 rounded bg-[#E6F2EE] px-1.5 py-0.5 text-[10px] font-bold text-[#1F6E58]">
                                    {r.role_title}
                                  </span>
                                </p>
                                <div className="mt-0.5 flex flex-wrap items-center gap-3 text-[11px] text-[#5C554E]">
                                  {r.phone && (
                                    <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                                      <Phone className="h-3 w-3" /> {r.phone}
                                    </span>
                                  )}
                                  {r.shift_note && (
                                    <span className="inline-flex items-center gap-1">
                                      <Clock className="h-3 w-3" /> {r.shift_note}
                                    </span>
                                  )}
                                  {isOwner && r.compensation_note && (
                                    <span className="font-medium text-[#8F6412]">Pay: {r.compensation_note}</span>
                                  )}
                                </div>
                              </div>
                              {isOwner && (
                                <button
                                  type="button"
                                  onClick={() => void removeStaff(r.id, "roster", r.full_name)}
                                  title="Delete roster staff"
                                  className="rounded p-1.5 text-[#5C554E] hover:bg-[#FBEAE6] hover:text-[#C84B31]"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <p className="py-10 text-center text-xs text-[#5C554E]">Select a department to view staff.</p>
            )}
          </div>
        </div>
      )}

      {/* Create Department Modal */}
      {deptModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
          <form
            onSubmit={createDepartment}
            className="w-full max-w-md space-y-4 rounded-2xl border border-[#E4D7C5] bg-[#FAF6F0] p-6 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-serif text-lg font-semibold text-[#1B2A4A]">Add New Department</h3>
              <button type="button" onClick={() => setDeptModalOpen(false)} className="text-[#5C554E]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {DEPARTMENT_QUICK_CHIPS.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setDeptName(chip)}
                  className="rounded-full border border-[#E4D7C5] bg-white px-2.5 py-1 text-[11px] font-medium text-[#1B2A4A] hover:border-[#C8922A]"
                >
                  {chip}
                </button>
              ))}
            </div>
            <div>
              <label htmlFor="deptName" className="block text-xs font-semibold text-[#1B2A4A]">
                Department Name *
              </label>
              <input
                id="deptName"
                required
                maxLength={80}
                value={deptName}
                onChange={(e) => setDeptName(e.target.value)}
                placeholder="e.g. Cleaning & Housekeeping"
                className="mt-1 h-10 w-full rounded-lg border border-[#E4D7C5] bg-white px-3 text-sm"
              />
            </div>
            <div>
              <label htmlFor="deptDesc" className="block text-xs font-semibold text-[#1B2A4A]">
                Description (optional)
              </label>
              <input
                id="deptDesc"
                maxLength={240}
                value={deptDesc}
                onChange={(e) => setDeptDesc(e.target.value)}
                className="mt-1 h-10 w-full rounded-lg border border-[#E4D7C5] bg-white px-3 text-sm"
              />
            </div>
            <div>
              <span className="block text-xs font-semibold text-[#1B2A4A]">Accent Color</span>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {(Object.keys(DEPARTMENT_COLOR_STYLES) as DepartmentColorToken[]).map((tok) => (
                  <button
                    key={tok}
                    type="button"
                    onClick={() => setDeptColor(tok)}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                      deptColor === tok ? "border-[#1B2A4A] ring-1 ring-[#1B2A4A]" : "border-[#E4D7C5]"
                    } ${DEPARTMENT_COLOR_STYLES[tok].badge}`}
                  >
                    {DEPARTMENT_COLOR_STYLES[tok].label}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDeptModalOpen(false)} className="rounded-lg border border-[#E4D7C5] bg-white px-4 py-2 text-xs font-semibold">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="rounded-lg bg-[#1B2A4A] px-4 py-2 text-xs font-semibold text-[#FAF6F0] disabled:opacity-50">
                Create Department
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add Staff Modal */}
      {staffModalOpen && selectedDept && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
          <form
            onSubmit={submitAddStaff}
            className="w-full max-w-md space-y-4 rounded-2xl border border-[#E4D7C5] bg-[#FAF6F0] p-6 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-serif text-lg font-semibold text-[#1B2A4A]">
                Add Staff to {selectedDept.name}
              </h3>
              <button type="button" onClick={() => setStaffModalOpen(false)} className="text-[#5C554E]">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 rounded-lg bg-[#F3ECE1] p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setStaffMode("roster")}
                className={`rounded-md py-1.5 ${staffMode === "roster" ? "bg-[#1B2A4A] text-white" : "text-[#5C554E]"}`}
              >
                Operational / Roster
              </button>
              <button
                type="button"
                onClick={() => setStaffMode("assign_existing")}
                className={`rounded-md py-1.5 ${staffMode === "assign_existing" ? "bg-[#1B2A4A] text-white" : "text-[#5C554E]"}`}
              >
                Assign App Staff
              </button>
            </div>

            {staffMode === "roster" ? (
              <div className="space-y-3">
                <p className="rounded-lg bg-[#E6F2EE] px-3 py-2 text-[11px] font-medium text-[#1F6E58]">
                  No app login created — does not count toward software seat limit.
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {ROSTER_ROLE_CHIPS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setRoleTitle(c)}
                      className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${
                        roleTitle === c
                          ? "border-[#1B2A4A] bg-[#1B2A4A] text-white"
                          : "border-[#E4D7C5] bg-white text-[#1B2A4A]"
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
                <input
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Full Name *"
                  className="h-10 w-full rounded-lg border border-[#E4D7C5] bg-white px-3 text-sm"
                />
                <input
                  required
                  value={roleTitle}
                  onChange={(e) => setRoleTitle(e.target.value)}
                  placeholder="Role Title *"
                  className="h-10 w-full rounded-lg border border-[#E4D7C5] bg-white px-3 text-sm"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="10-digit Phone"
                    className="h-10 w-full rounded-lg border border-[#E4D7C5] bg-white px-3 font-mono text-xs"
                  />
                  <input
                    value={shiftNote}
                    onChange={(e) => setShiftNote(e.target.value)}
                    placeholder="Shift (e.g. 9 AM – 6 PM)"
                    className="h-10 w-full rounded-lg border border-[#E4D7C5] bg-white px-3 text-xs"
                  />
                </div>
                <input
                  value={compNote}
                  onChange={(e) => setCompNote(e.target.value)}
                  placeholder="Optional Pay Note (Owner-only)"
                  className="h-10 w-full rounded-lg border border-[#E4D7C5] bg-white px-3 text-xs"
                />
              </div>
            ) : (
              <div>
                <label htmlFor="assignMem" className="block text-xs font-semibold text-[#1B2A4A]">
                  Select Existing App-Login Staff
                </label>
                <select
                  id="assignMem"
                  required
                  value={assignMemberId}
                  onChange={(e) => setAssignMemberId(e.target.value)}
                  className="mt-1.5 h-10 w-full rounded-lg border border-[#E4D7C5] bg-white px-3 text-xs"
                >
                  <option value="">-- Choose staff member --</option>
                  {allMembers.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({getRoleDisplayLabel(m.role)}) {m.email ? `· ${m.email}` : ""}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setStaffModalOpen(false)} className="rounded-lg border border-[#E4D7C5] bg-white px-4 py-2 text-xs font-semibold">
                Cancel
              </button>
              <button type="submit" disabled={busy} className="rounded-lg bg-[#1F6E58] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">
                Save Staff
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
