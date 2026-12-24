"use client";

import { useState } from "react";
import {
  UserPlus,
  X,
  KeyRound,
  Copy,
  Check,
  Loader2,
  AlertCircle,
  CheckCircle2,
} from "lucide-react";
import { getRoleDisplayLabel, type StaffRole } from "@/lib/rbac/permissions";

function generateTempPassword(): string {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  const arr = new Uint8Array(10);
  crypto.getRandomValues(arr);
  return "VRN-" + Array.from(arr, (b) => chars[b % chars.length]).join("");
}

export function ProvisionStaffModal({
  actorRole,
  onClose,
  onProvisioned,
}: {
  actorRole: StaffRole | null;
  onClose: () => void;
  onProvisioned: () => void;
}) {
  const allowedRoles: Array<"admin" | "billing_manager" | "salesperson"> =
    actorRole === "owner"
      ? ["salesperson", "billing_manager", "admin"]
      : ["salesperson", "billing_manager"];

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [roleChoice, setRoleChoice] = useState<"admin" | "billing_manager" | "salesperson" | "other">("salesperson");
  const [accessRole, setAccessRole] = useState<"admin" | "billing_manager" | "salesperson">("salesperson");
  const [customRoleLabel, setCustomRoleLabel] = useState("");
  const effectiveRole: "admin" | "billing_manager" | "salesperson" =
    roleChoice === "other" ? accessRole : roleChoice;
  const [tableAccess, setTableAccess] = useState<"off" | "read_only" | "read_write">("read_only");
  const [dateOfJoining, setDateOfJoining] = useState(() => new Date().toISOString().slice(0, 10));
  const [phone, setPhone] = useState("");
  const [defaultPassword, setDefaultPassword] = useState(() => generateTempPassword());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [created, setCreated] = useState<{
    name: string;
    email: string;
    role: string;
    custom_role_label?: string | null;
    staff_code: string;
    tempPassword: string;
  } | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (roleChoice === "other" && !customRoleLabel.trim()) {
      setError("Please enter a custom role name (e.g. Master Tailor, Stylist, Helper).");
      return;
    }
    if (defaultPassword.length < 8) {
      setError("Default temporary password must be at least 8 characters.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/admin/staff/provision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: fullName.trim(),
          email: email.trim(),
          role: effectiveRole,
          custom_role_label: roleChoice === "other" ? customRoleLabel.trim() : null,
          product_table_access: tableAccess,
          date_of_joining: dateOfJoining || null,
          phone: phone.trim() || null,
          default_password: defaultPassword,
        }),
      });
      const json = (await res.json()) as {
        error?: string | { message?: string };
        member?: { name: string; email: string; role: string; custom_role_label?: string | null; staff_code: string };
      };
      if (!res.ok || !json.member) {
        const msg =
          typeof json.error === "object"
            ? json.error?.message
            : json.error || "Failed to provision staff account.";
        setError(msg || "Failed to provision staff account.");
        return;
      }
      setCreated({
        name: json.member.name,
        email: json.member.email,
        role: json.member.role,
        custom_role_label: json.member.custom_role_label ?? null,
        staff_code: json.member.staff_code,
        tempPassword: defaultPassword,
      });
      onProvisioned();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Provisioning failed.");
    } finally {
      setBusy(false);
    }
  }

  function handleCopy() {
    if (!created) return;
    const text = `Varnam Staff Login\nName: ${created.name} (${created.staff_code})\nRole: ${getRoleDisplayLabel(
      created.role as StaffRole
    )}\nEmail: ${created.email}\nTemporary Password: ${created.tempPassword}\nNote: You will be prompted to set a new password on first login.`;
    void navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md space-y-4 rounded-3xl border border-[#E6DDD0] bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <UserPlus className="h-5 w-5 text-[#B45309]" />
            <h2 className="font-serif text-xl font-bold text-[#1C1917]">
              {created ? "Account Provisioned" : "Add Staff Member"}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#78716C] hover:bg-[#FAF7F2]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {created ? (
          <div className="space-y-4 text-xs">
            <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-emerald-800">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>
                {actorRole === "admin" ? (
                  <>
                    Submitted for <strong>Shop Owner approval</strong>. This recruit cannot sign in until the Owner approves them in <strong>Pending Recruits</strong>. Share the temporary password once approved.
                  </>
                ) : (
                  <>
                    Share these credentials now. The temporary password is{" "}
                    <strong>shown once</strong> and will be replaced on first login.
                  </>
                )}
              </span>
            </div>

            <div className="space-y-1.5 rounded-2xl border border-[#E6DDD0] bg-[#FAF7F2] p-4 font-mono">
              <p>
                <span className="text-[#78716C]">Staff ID:</span>{" "}
                <strong>{created.staff_code}</strong>
              </p>
              <p>
                <span className="text-[#78716C]">Name:</span> {created.name}
              </p>
              <p>
                <span className="text-[#78716C]">Role:</span>{" "}
                {created.custom_role_label
                  ? `${created.custom_role_label} (${getRoleDisplayLabel(created.role as StaffRole)})`
                  : getRoleDisplayLabel(created.role as StaffRole)}
              </p>
              <p>
                <span className="text-[#78716C]">Email:</span> {created.email}
              </p>
              <p className="pt-1 text-sm">
                <span className="text-[#78716C]">Temp Password:</span>{" "}
                <strong className="text-[#B45309]">{created.tempPassword}</strong>
              </p>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#1C1917] text-xs font-semibold text-white"
              >
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                {copied ? "Copied!" : "Copy Credentials"}
              </button>
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] rounded-xl border border-[#E6DDD0] px-5 text-xs font-semibold"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3 text-xs">
            {error && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <label className="block space-y-1">
              <span className="font-semibold text-[#1C1917]">Full Name</span>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Priya Sharma"
                className="min-h-[42px] w-full rounded-xl border border-[#E6DDD0] px-3 outline-none focus:border-[#B45309]"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-semibold text-[#1C1917]">Email</span>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="priya@varnam.in"
                className="min-h-[42px] w-full rounded-xl border border-[#E6DDD0] px-3 outline-none focus:border-[#B45309]"
              />
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="block space-y-1">
                <span className="font-semibold text-[#1C1917]">Role</span>
                <select
                  value={roleChoice}
                  onChange={(e) => setRoleChoice(e.target.value as typeof roleChoice)}
                  className="min-h-[42px] w-full rounded-xl border border-[#E6DDD0] bg-white px-3"
                >
                  {allowedRoles.map((r) => (
                    <option key={r} value={r}>
                      {getRoleDisplayLabel(r)}
                    </option>
                  ))}
                  <option value="other">Other (Create Custom Role)</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="font-semibold text-[#1C1917]">Product Table</span>
                <select
                  value={tableAccess}
                  onChange={(e) => setTableAccess(e.target.value as typeof tableAccess)}
                  className="min-h-[42px] w-full rounded-xl border border-[#E6DDD0] bg-white px-3"
                >
                  <option value="off">Off</option>
                  <option value="read_only">Read Only</option>
                  <option value="read_write">Read &amp; Write</option>
                </select>
              </label>
            </div>

            {roleChoice === "other" && (
              <div className="grid grid-cols-2 gap-2 rounded-xl border border-amber-200 bg-amber-50/70 p-3">
                <label className="block space-y-1">
                  <span className="font-semibold text-[#1C1917]">Custom Role Name</span>
                  <input
                    type="text"
                    required
                    maxLength={60}
                    value={customRoleLabel}
                    onChange={(e) => setCustomRoleLabel(e.target.value)}
                    placeholder="e.g. Master Tailor, Stylist"
                    className="min-h-[40px] w-full rounded-xl border border-amber-300 bg-white px-3 outline-none focus:border-[#B45309]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="font-semibold text-[#1C1917]">Access Level</span>
                  <select
                    value={accessRole}
                    onChange={(e) => setAccessRole(e.target.value as typeof accessRole)}
                    className="min-h-[40px] w-full rounded-xl border border-amber-300 bg-white px-3"
                  >
                    {allowedRoles.map((r) => (
                      <option key={r} value={r}>
                        {getRoleDisplayLabel(r)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <label className="block space-y-1">
                <span className="font-semibold text-[#1C1917]">Date of Joining</span>
                <input
                  type="date"
                  value={dateOfJoining}
                  onChange={(e) => setDateOfJoining(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[#E6DDD0] px-3"
                />
              </label>
              <label className="block space-y-1">
                <span className="font-semibold text-[#1C1917]">Phone (optional)</span>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="9876543210"
                  className="min-h-[42px] w-full rounded-xl border border-[#E6DDD0] px-3"
                />
              </label>
            </div>
            {actorRole === "admin" && (
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                Note: As Admin, new recruits require <strong>Shop Owner approval</strong> before they can sign in.
              </p>
            )}

            <label className="block space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[#1C1917]">Default Temporary Password</span>
                <button
                  type="button"
                  onClick={() => setDefaultPassword(generateTempPassword())}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#B45309] hover:underline"
                >
                  <KeyRound className="h-3 w-3" /> Generate
                </button>
              </div>
              <input
                type="text"
                required
                minLength={8}
                value={defaultPassword}
                onChange={(e) => setDefaultPassword(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border border-[#E6DDD0] bg-[#FAF7F2] px-3 font-mono font-semibold outline-none focus:border-[#B45309]"
              />
              <p className="text-[10px] text-[#78716C]">
                Staff will be forced to set a new password on their first login.
              </p>
            </label>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] flex-1 rounded-xl border border-[#E6DDD0] font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#B45309] font-semibold text-white disabled:opacity-60"
              >
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                Create Account
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
