"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, XCircle, Loader2, RefreshCcw, UserCheck, AlertCircle } from "lucide-react";
import { getRoleDisplayLabel, type StaffRole } from "@/lib/rbac/permissions";

interface RecruitRow {
  id: string;
  user_id: string;
  display_name: string | null;
  email: string | null;
  staff_code: string | null;
  role: StaffRole;
  product_table_access: string;
  date_of_joining: string | null;
  phone: string | null;
  recruitment_status: "pending_owner_approval" | "rejected";
  recruited_by_name: string;
  created_at: string;
}

export function PendingRecruitsPanel({ onChanged }: { onChanged?: () => void }) {
  const [recruits, setRecruits] = useState<RecruitRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const res = await fetch("/api/admin/recruits", { cache: "no-store" });
      const json = (await res.json()) as { recruits?: RecruitRow[]; error?: string };
      if (!res.ok) throw new Error(json.error || "Failed to load recruits");
      setRecruits(json.recruits ?? []);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to load recruits");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function review(memberId: string, decision: "approved" | "rejected") {
    setBusyId(memberId);
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/recruits/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ member_id: memberId, decision }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Review failed");
      setMsg(
        decision === "approved"
          ? "Recruit approved & activated! They can now log in."
          : "Recruit rejected. Account remains disabled."
      );
      await load();
      onChanged?.();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Review failed");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between rounded-2xl border border-[#B45309]/30 bg-[#FFFDF7] px-4 py-3 text-xs">
        <div className="flex items-center gap-2 font-semibold text-[#78350F]">
          <UserCheck className="h-4 w-4 text-[#B45309]" />
          Owner Approval Queue — Admin-Recruited Staff
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E6DDD0] bg-white"
        >
          <RefreshCcw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>

      {err && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700">
          <AlertCircle className="h-4 w-4 shrink-0" /> {err}
        </div>
      )}
      {msg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" /> {msg}
        </div>
      )}

      <div className="overflow-x-auto rounded-2xl border border-[#E6DDD0] bg-white">
        {loading && recruits.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#78716C]">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading recruits...
          </div>
        ) : recruits.length === 0 ? (
          <p className="py-12 text-center text-xs text-[#78716C]">
            No pending staff recruits awaiting Owner approval.
          </p>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E6DDD0] bg-[#FAF7F2] text-[11px] uppercase text-[#78716C]">
              <tr>
                <th className="px-4 py-3">Recruit</th>
                <th className="px-4 py-3">Role &amp; Access</th>
                <th className="px-4 py-3">DOJ / Phone</th>
                <th className="px-4 py-3">Submitted By</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Owner Decision</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6DDD0]">
              {recruits.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-3">
                    <p className="font-semibold text-[#1C1917]">{r.display_name || "Staff"}</p>
                    <p className="text-[11px] text-[#78716C]">{r.email || "—"}</p>
                  </td>
                  <td className="px-4 py-3">
                    <p className="font-semibold">{getRoleDisplayLabel(r.role)}</p>
                    <p className="text-[10px] font-mono text-[#78716C]">
                      Table: {r.product_table_access}
                    </p>
                  </td>
                  <td className="px-4 py-3 font-mono text-[10px]">
                    <p>{r.date_of_joining || "—"}</p>
                    <p className="text-[#78716C]">{r.phone || "—"}</p>
                  </td>
                  <td className="px-4 py-3">{r.recruited_by_name}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                        r.recruitment_status === "pending_owner_approval"
                          ? "border border-amber-300 bg-amber-50 text-amber-900"
                          : "border border-rose-200 bg-rose-50 text-rose-700"
                      }`}
                    >
                      {r.recruitment_status === "pending_owner_approval" ? "Pending Approval" : "Rejected"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busyId === r.id}
                        onClick={() => void review(r.id, "approved")}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-emerald-600 px-3 text-[11px] font-semibold text-white hover:opacity-95 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                      </button>
                      {r.recruitment_status !== "rejected" && (
                        <button
                          type="button"
                          disabled={busyId === r.id}
                          onClick={() => void review(r.id, "rejected")}
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-rose-200 px-3 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                        >
                          <XCircle className="h-3.5 w-3.5" /> Reject
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
