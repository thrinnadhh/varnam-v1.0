"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, Loader2, RefreshCcw, Search } from "lucide-react";

interface AuditLogEntry {
  id: string;
  actor_user_id: string | null;
  actor_name: string;
  actor_staff_code: string | null;
  actor_role: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  display_code: string | null;
  before_json: Record<string, unknown> | null;
  after_json: Record<string, unknown> | null;
  reason: string | null;
  created_at: string;
}

interface ActorOption {
  user_id: string;
  name: string;
  staff_code: string | null;
  role: string;
}

interface AuditSummary {
  salesperson_count: number;
  cash_manager_count?: number;
  admin_count: number;
  price_changes_count: number;
  total_count: number;
}

const ACTION_OPTIONS = [
  "all",
  "price_updated",
  "product_edited",
  "shelf_updated",
  "qr_bound",
  "qr_replaced",
  "group_moved",
  "csv_imported",
  "permission_toggled",
  "member_updated",
  "settings_updated",
  "qr_batch_generated",
  "tag.force_unclip",
  "pin.unlock",
  "shift.close",
];

function formatActionLabel(action: string): string {
  return action.replace(/[._]/g, " ");
}

function getActionBadgeClass(action: string): string {
  if (action === "price_updated" || action === "price.update") {
    return "border-amber-300 bg-amber-50 text-amber-900";
  }
  if (action === "permission_toggled" || action === "member_updated") {
    return "border-violet-200 bg-violet-50 text-violet-900";
  }
  if (action === "tag.force_unclip" || action === "pin.unlock") {
    return "border-rose-200 bg-rose-50 text-rose-800";
  }
  return "border-[#E6DDD0] bg-[#F3EDE4] text-[#1C1917]";
}

function renderDiffChips(log: AuditLogEntry) {
  const before = log.before_json ?? {};
  const after = log.after_json ?? {};
  const chips: Array<{ key: string; from: string; to: string; highlight?: boolean }> = [];
  const skip = new Set(["display_code", "tag_code", "short_token"]);
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const k of keys) {
    if (skip.has(k)) continue;
    const bVal = before[k];
    const aVal = after[k];
    if (JSON.stringify(bVal) === JSON.stringify(aVal)) continue;
    if (aVal === undefined && bVal === undefined) continue;
    const isPrice = k === "retail_price";
    chips.push({
      key: isPrice ? "Price" : k.replace(/_/g, " "),
      from: bVal === null || bVal === undefined ? "—" : isPrice ? `₹${String(bVal)}` : String(bVal),
      to: aVal === null || aVal === undefined ? "—" : isPrice ? `₹${String(aVal)}` : String(aVal),
      highlight: isPrice,
    });
  }
  if (chips.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5 pt-1">
      {chips.slice(0, 4).map((c) => (
        <span
          key={c.key}
          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 font-mono text-[10px] font-semibold ${
            c.highlight
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-[#E6DDD0] bg-[#FAF7F2] text-[#1C1917]"
          }`}
        >
          <span className="capitalize opacity-70">{c.key}:</span>
          <span className="line-through opacity-60">{c.from}</span>
          <span>→</span>
          <span>{c.to}</span>
        </span>
      ))}
    </div>
  );
}

export function AuditLogsSplitView({
  initialActorId = "",
  initialAction = "all",
  initialQuery = "",
  onFilterChange,
}: {
  initialActorId?: string;
  initialAction?: string;
  initialQuery?: string;
  onFilterChange?: (params: { actor_id: string; action: string; q: string }) => void;
}) {
  const [q, setQ] = useState(initialQuery);
  const [action, setAction] = useState(initialAction || "all");
  const [actorId, setActorId] = useState(initialActorId);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [mobileCol, setMobileCol] = useState<"salesperson" | "cash_manager" | "admin">("salesperson");

  const [salespersonLogs, setSalespersonLogs] = useState<AuditLogEntry[]>([]);
  const [cashManagerLogs, setCashManagerLogs] = useState<AuditLogEntry[]>([]);
  const [adminLogs, setAdminLogs] = useState<AuditLogEntry[]>([]);
  const [hasMoreSp, setHasMoreSp] = useState(false);
  const [hasMoreAdmin, setHasMoreAdmin] = useState(false);
  const [summary, setSummary] = useState<AuditSummary>({
    salesperson_count: 0,
    admin_count: 0,
    price_changes_count: 0,
    total_count: 0,
  });
  const [actors, setActors] = useState<ActorOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const buildQueryString = useCallback(
    (overrides?: { spOffset?: number; admOffset?: number }) => {
      const sp = new URLSearchParams();
      if (q.trim()) sp.set("q", q.trim());
      if (action && action !== "all") sp.set("action", action);
      if (actorId) sp.set("actor_id", actorId);
      if (fromDate) sp.set("from", fromDate);
      if (toDate) sp.set("to", toDate);
      sp.set("limit", "30");
      if (overrides?.spOffset) sp.set("salesperson_offset", String(overrides.spOffset));
      if (overrides?.admOffset) sp.set("admin_offset", String(overrides.admOffset));
      return sp.toString();
    },
    [q, action, actorId, fromDate, toDate]
  );

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/audit-logs?${buildQueryString()}`, { cache: "no-store" });
      const data = (await res.json()) as {
        error?: string;
        salesperson_logs?: AuditLogEntry[];
        cash_manager_logs?: AuditLogEntry[];
        admin_logs?: AuditLogEntry[];
        has_more_salesperson?: boolean;
        has_more_admin?: boolean;
        summary?: AuditSummary;
        actors?: ActorOption[];
      };
      if (!res.ok) throw new Error(data.error || "Failed to load audit logs");
      setSalespersonLogs(data.salesperson_logs ?? []);
      setCashManagerLogs(data.cash_manager_logs ?? []);
      setAdminLogs(data.admin_logs ?? []);
      setHasMoreSp(Boolean(data.has_more_salesperson));
      setHasMoreAdmin(Boolean(data.has_more_admin));
      if (data.summary) setSummary(data.summary);
      if (data.actors) setActors(data.actors);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load audit logs");
    } finally {
      setLoading(false);
    }
  }, [buildQueryString]);

  useEffect(() => {
    void fetchLogs();
    onFilterChange?.({ actor_id: actorId, action, q });
  }, [fetchLogs, onFilterChange, actorId, action, q]);

  async function loadMore(column: "salesperson" | "admin") {
    const offset = column === "salesperson" ? salespersonLogs.length : adminLogs.length;
    const qs = buildQueryString(
      column === "salesperson" ? { spOffset: offset } : { admOffset: offset }
    );
    const res = await fetch(`/api/admin/audit-logs?${qs}`, { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as {
      salesperson_logs?: AuditLogEntry[];
      admin_logs?: AuditLogEntry[];
      has_more_salesperson?: boolean;
      has_more_admin?: boolean;
    };
    if (column === "salesperson") {
      setSalespersonLogs((prev) => [...prev, ...(data.salesperson_logs ?? [])]);
      setHasMoreSp(Boolean(data.has_more_salesperson));
    } else {
      setAdminLogs((prev) => [...prev, ...(data.admin_logs ?? [])]);
      setHasMoreAdmin(Boolean(data.has_more_admin));
    }
  }

  function handleExportCsv() {
    const qs = buildQueryString();
    window.open(`/api/admin/audit-logs/export?${qs}`, "_blank", "noopener");
  }

  const renderColumn = (
    title: string,
    list: AuditLogEntry[],
    total: number,
    hasMore: boolean,
    columnKey: "salesperson" | "cash_manager" | "admin",
    headerClass: string
  ) => (
    <div
      className={`overflow-hidden rounded-2xl border border-[#E6DDD0] bg-white ${
        mobileCol === columnKey ? "block" : "hidden lg:block"
      }`}
    >
      <div className={`flex items-center justify-between border-b px-4 py-3 ${headerClass}`}>
        <span className="text-xs font-bold uppercase tracking-wide">{title}</span>
        <span className="rounded-full bg-white/80 px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums">
          {total}
        </span>
      </div>
      <div className="divide-y divide-[#E6DDD0] max-h-[560px] overflow-y-auto">
        {loading && list.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#78716C]">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading logs...
          </div>
        ) : list.length === 0 ? (
          <p className="px-4 py-10 text-center text-xs text-[#78716C]">No matching logs found.</p>
        ) : (
          list.map((log) => (
            <div key={log.id} className="space-y-1 p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className={`inline-flex rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${getActionBadgeClass(
                    log.action
                  )}`}
                >
                  {formatActionLabel(log.action)}
                </span>
                <span className="font-mono text-[10px] text-[#78716C]">
                  {new Date(log.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="font-semibold text-[#1C1917]">{log.actor_name}</span>
                {log.actor_staff_code && (
                  <span className="rounded bg-[#F3EDE4] px-1.5 py-0.5 font-mono text-[10px] text-[#78716C]">
                    {log.actor_staff_code}
                  </span>
                )}
                <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] capitalize text-stone-700">
                  {log.actor_role.replace("_", " ")}
                </span>
                {log.display_code && (
                  <span className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-900">
                    {log.display_code}
                  </span>
                )}
              </div>
              {renderDiffChips(log)}
              {log.reason && <p className="text-[11px] text-[#78716C]">{log.reason}</p>}
            </div>
          ))
        )}
        {hasMore && columnKey !== "cash_manager" && (
          <div className="p-3 text-center">
            <button
              type="button"
              onClick={() => void loadMore(columnKey)}
              className="rounded-xl border border-[#E6DDD0] bg-[#FAF7F2] px-4 py-1.5 text-xs font-semibold text-[#1C1917] hover:bg-[#F3EDE4]"
            >
              Load More
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      {/* Summary Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-2xl border border-[#E6DDD0] bg-white px-4 py-3">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-[#78716C]">
            Salesperson Edits
          </p>
          <p className="mt-0.5 text-xl font-bold tabular-nums text-[#1C1917]">
            {summary.salesperson_count}
          </p>
        </div>
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 px-4 py-3">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-emerald-900">
            Cash Manager Actions
          </p>
          <p className="mt-0.5 text-xl font-bold tabular-nums text-emerald-950">
            {summary.cash_manager_count ?? cashManagerLogs.length}
          </p>
        </div>
        <div className="rounded-2xl border border-[#E6DDD0] bg-white px-4 py-3">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-[#78716C]">
            Admin &amp; Owner Actions
          </p>
          <p className="mt-0.5 text-xl font-bold tabular-nums text-[#1C1917]">
            {summary.admin_count}
          </p>
        </div>
        <div className="rounded-2xl border border-amber-200 bg-[#FFFBEB] px-4 py-3">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-900">
            Price Changes
          </p>
          <p className="mt-0.5 text-xl font-bold tabular-nums text-amber-950">
            {summary.price_changes_count}
          </p>
        </div>
      </div>

      {/* Shared Filter Bar */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#E6DDD0] bg-white p-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#78716C]" />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search Tag ID (VRN-0012), staff, or note..."
            className="min-h-[38px] w-full rounded-xl border border-[#E6DDD0] pl-8 pr-3 text-xs outline-none focus:border-[#B45309]"
          />
        </div>
        <select
          value={action}
          onChange={(e) => setAction(e.target.value)}
          className="min-h-[38px] rounded-xl border border-[#E6DDD0] bg-white px-3 text-xs"
        >
          {ACTION_OPTIONS.map((opt) => (
            <option key={opt} value={opt}>
              {opt === "all" ? "All Actions" : formatActionLabel(opt)}
            </option>
          ))}
        </select>
        <select
          value={actorId}
          onChange={(e) => setActorId(e.target.value)}
          className="min-h-[38px] rounded-xl border border-[#E6DDD0] bg-white px-3 text-xs"
        >
          <option value="">All Staff</option>
          {actors.map((a) => (
            <option key={a.user_id} value={a.user_id}>
              {a.name} {a.staff_code ? `(${a.staff_code})` : ""}
            </option>
          ))}
        </select>
        <input
          type="date"
          value={fromDate}
          onChange={(e) => setFromDate(e.target.value)}
          aria-label="From date"
          className="min-h-[38px] rounded-xl border border-[#E6DDD0] px-2.5 text-xs"
        />
        <input
          type="date"
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
          aria-label="To date"
          className="min-h-[38px] rounded-xl border border-[#E6DDD0] px-2.5 text-xs"
        />
        <button
          type="button"
          onClick={() => void fetchLogs()}
          className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-xl border border-[#E6DDD0] bg-[#FAF7F2] text-[#1C1917]"
          title="Refresh logs"
        >
          <RefreshCcw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
        </button>
        <button
          type="button"
          onClick={handleExportCsv}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#1C1917] px-3.5 text-xs font-semibold text-white hover:opacity-90"
        >
          <Download className="h-3.5 w-3.5" />
          Export CSV
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700">
          {error}
        </div>
      )}

      {/* Mobile Tab Switcher */}
      <div className="grid grid-cols-3 gap-1 rounded-xl border border-[#E6DDD0] bg-white p-1 lg:hidden">
        <button
          type="button"
          onClick={() => setMobileCol("salesperson")}
          className={`rounded-lg py-2 text-[11px] font-semibold ${
            mobileCol === "salesperson" ? "bg-[#1C1917] text-white" : "text-[#78716C]"
          }`}
        >
          Sales ({summary.salesperson_count})
        </button>
        <button
          type="button"
          onClick={() => setMobileCol("cash_manager")}
          className={`rounded-lg py-2 text-[11px] font-semibold ${
            mobileCol === "cash_manager" ? "bg-[#1C1917] text-white" : "text-[#78716C]"
          }`}
        >
          Cash Mgr ({summary.cash_manager_count ?? cashManagerLogs.length})
        </button>
        <button
          type="button"
          onClick={() => setMobileCol("admin")}
          className={`rounded-lg py-2 text-[11px] font-semibold ${
            mobileCol === "admin" ? "bg-[#1C1917] text-white" : "text-[#78716C]"
          }`}
        >
          Admin ({summary.admin_count})
        </button>
      </div>

      {/* Three-Role Split View */}
      <div className="grid gap-4 lg:grid-cols-3">
        {renderColumn(
          "Salesperson Logs",
          salespersonLogs,
          summary.salesperson_count,
          hasMoreSp,
          "salesperson",
          "border-amber-200 bg-amber-50/50 text-amber-950"
        )}
        {renderColumn(
          "Cash Manager Logs",
          cashManagerLogs,
          summary.cash_manager_count ?? cashManagerLogs.length,
          false,
          "cash_manager",
          "border-emerald-200 bg-emerald-50/50 text-emerald-950"
        )}
        {renderColumn(
          "Admin & Owner Logs",
          adminLogs,
          summary.admin_count,
          hasMoreAdmin,
          "admin",
          "border-[#E6DDD0] bg-[#F3EDE4] text-[#1C1917]"
        )}
      </div>
    </div>
  );
}
