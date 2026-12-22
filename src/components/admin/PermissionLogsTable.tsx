"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCcw, ShieldCheck } from "lucide-react";

interface PermissionLogRow {
  id: string;
  target_user_id: string | null;
  target_name: string;
  target_staff_code: string | null;
  permission_key: string;
  old_value: string | null;
  new_value: string;
  changed_by: string;
  changed_by_name: string;
  changed_by_role: string;
  note: string | null;
  created_at: string;
}

interface MemberOption {
  user_id: string;
  name: string;
  staff_code: string | null;
  role: string;
}

export function PermissionLogsTable({
  initialTargetUserId = "",
}: {
  initialTargetUserId?: string;
}) {
  const [targetUserId, setTargetUserId] = useState(initialTargetUserId);
  const [permissionKey, setPermissionKey] = useState("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [page, setPage] = useState(1);

  const [logs, setLogs] = useState<PermissionLogRow[]>([]);
  const [members, setMembers] = useState<MemberOption[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const sp = new URLSearchParams();
      if (targetUserId) sp.set("target_user_id", targetUserId);
      if (permissionKey !== "all") sp.set("permission_key", permissionKey);
      if (fromDate) sp.set("from", fromDate);
      if (toDate) sp.set("to", toDate);
      sp.set("page", String(page));
      sp.set("limit", "30");

      const res = await fetch(`/api/admin/permission-logs?${sp.toString()}`, {
        cache: "no-store",
      });
      const data = (await res.json()) as {
        error?: string;
        logs?: PermissionLogRow[];
        members?: MemberOption[];
        has_more?: boolean;
        total?: number;
      };
      if (!res.ok) throw new Error(data.error || "Failed to load permission logs");
      setLogs(data.logs ?? []);
      setMembers(data.members ?? []);
      setHasMore(Boolean(data.has_more));
      setTotal(Number(data.total ?? 0));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load permission logs");
    } finally {
      setLoading(false);
    }
  }, [targetUserId, permissionKey, fromDate, toDate, page]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#B45309]/30 bg-[#FFFDF7] px-4 py-3 text-xs">
        <div className="flex items-center gap-2 font-semibold text-[#78350F]">
          <ShieldCheck className="h-4 w-4 text-[#B45309]" />
          Owner-Only Immutable Permission Assignment History ({total})
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E6DDD0] bg-white"
          title="Refresh"
        >
          <RefreshCcw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>

      <div className="flex flex-wrap gap-2 rounded-2xl border border-[#E6DDD0] bg-white p-3">
        <select
          value={targetUserId}
          onChange={(e) => {
            setPage(1);
            setTargetUserId(e.target.value);
          }}
          className="min-h-[38px] rounded-xl border border-[#E6DDD0] bg-white px-3 text-xs"
        >
          <option value="">All Staff Members</option>
          {members.map((m) => (
            <option key={m.user_id} value={m.user_id}>
              {m.name} {m.staff_code ? `(${m.staff_code})` : ""}
            </option>
          ))}
        </select>
        <select
          value={permissionKey}
          onChange={(e) => {
            setPage(1);
            setPermissionKey(e.target.value);
          }}
          className="min-h-[38px] rounded-xl border border-[#E6DDD0] bg-white px-3 text-xs"
        >
          <option value="all">All Permission Keys</option>
          <option value="product_table_access">Product Table Access</option>
          <option value="staff_role">Staff Role Change</option>
          <option value="recruitment_approval">Recruit Approval</option>
          <option value="can_update_bills">Admin Toggle: Bills</option>
          <option value="can_approve_prices">Admin Toggle: Prices</option>
          <option value="can_update_permissions">Admin Toggle: Perms</option>
        </select>
        <input
          type="date"
          value={fromDate}
          onChange={(e) => {
            setPage(1);
            setFromDate(e.target.value);
          }}
          className="min-h-[38px] rounded-xl border border-[#E6DDD0] px-2.5 text-xs"
        />
        <input
          type="date"
          value={toDate}
          onChange={(e) => {
            setPage(1);
            setToDate(e.target.value);
          }}
          className="min-h-[38px] rounded-xl border border-[#E6DDD0] px-2.5 text-xs"
        />
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700">
          {error}
        </div>
      )}

      <div className="overflow-x-auto rounded-2xl border border-[#E6DDD0] bg-white">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#E6DDD0] bg-[#FAF7F2] text-[11px] uppercase text-[#78716C]">
            <tr>
              <th className="px-4 py-3">Timestamp (IST)</th>
              <th className="px-4 py-3">Target Staff</th>
              <th className="px-4 py-3">Permission</th>
              <th className="px-4 py-3">Change</th>
              <th className="px-4 py-3">Changed By</th>
              <th className="px-4 py-3">Note</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E6DDD0]">
            {loading && logs.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-[#78716C]">
                  <Loader2 className="mx-auto h-4 w-4 animate-spin" />
                </td>
              </tr>
            ) : logs.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-[#78716C]">
                  No permission assignment changes recorded yet.
                </td>
              </tr>
            ) : (
              logs.map((l) => (
                <tr key={l.id}>
                  <td className="px-4 py-2.5 font-mono text-[10px] text-[#78716C]">
                    {new Date(l.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}
                  </td>
                  <td className="px-4 py-2.5">
                    <span className="font-semibold text-[#1C1917]">{l.target_name}</span>
                    {l.target_staff_code && (
                      <span className="ml-1.5 rounded bg-[#F3EDE4] px-1.5 py-0.5 font-mono text-[10px]">
                        {l.target_staff_code}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-[11px] font-semibold">
                    {l.permission_key}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-[11px]">
                    <span className="line-through opacity-60">{l.old_value || "—"}</span>
                    <span className="mx-1">→</span>
                    <strong className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-900">
                      {l.new_value}
                    </strong>
                  </td>
                  <td className="px-4 py-2.5">
                    <span className="font-medium">{l.changed_by_name}</span>
                    <span className="ml-1 text-[10px] capitalize text-[#78716C]">
                      ({l.changed_by_role.replace("_", " ")})
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-[#78716C]">{l.note || "—"}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {(page > 1 || hasMore) && (
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="rounded-xl border border-[#E6DDD0] bg-white px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
          >
            Previous
          </button>
          <span className="text-xs text-[#78716C]">Page {page}</span>
          <button
            type="button"
            disabled={!hasMore}
            onClick={() => setPage((p) => p + 1)}
            className="rounded-xl border border-[#E6DDD0] bg-white px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}
