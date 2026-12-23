"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, XCircle, Loader2, RefreshCcw, ShieldCheck, AlertCircle } from "lucide-react";
import { RouteGuard } from "@/components/rbac/RouteGuard";
import { extractApiError } from "@/lib/api/client";
import { formatInr } from "@/lib/billing-math";

interface ApprovalItem {
  id: string;
  group_code: string;
  group_name: string;
  variant_name: string;
  material: string | null;
  thumbnail_url: string | null;
  tag_codes: string[];
  retail_price: number;
  submitted_price: number;
  approval_status: "pending_approval" | "approved" | "rejected";
  approval_note: string | null;
  submitted_by_name: string;
  submitted_by_code: string | null;
  approved_by_name: string | null;
  approved_at: string | null;
  updated_at: string;
}

function ApprovalsInner() {
  const [statusTab, setStatusTab] = useState<"pending_approval" | "approved" | "rejected">("pending_approval");
  const [items, setItems] = useState<ApprovalItem[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [canApprovePrices, setCanApprovePrices] = useState(true);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const res = await fetch(`/api/admin/approvals?status=${statusTab}`, { cache: "no-store" });
      const json = (await res.json()) as {
        error?: unknown;
        items?: ApprovalItem[];
        pending_count?: number;
        can_approve_prices?: boolean;
      };
      if (!res.ok) throw new Error(extractApiError(json, "Failed to load approvals").message);
      setItems(json.items ?? []);
      setPendingCount(Number(json.pending_count ?? 0));
      setCanApprovePrices(json.can_approve_prices !== false);
      setSelectedIds([]);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to load approvals");
    } finally {
      setLoading(false);
    }
  }, [statusTab]);

  useEffect(() => {
    void load();
  }, [load]);

  async function stamp(ids: string[], decision: "approved" | "rejected", adjustedPrice?: number) {
    if (ids.length === 0) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/approvals/stamp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ids,
          decision,
          ...(adjustedPrice !== undefined ? { adjusted_price: adjustedPrice } : {}),
        }),
      });
      const json = (await res.json()) as { error?: unknown; stamped_count?: number };
      if (!res.ok) throw new Error(extractApiError(json, "Failed to stamp approval").message);
      setMsg(
        `${decision === "approved" ? "Approved" : "Rejected"} ${json.stamped_count ?? ids.length} item(s). Redis cache evicted.`
      );
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy(false);
    }
  }

  function toggleOne(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function toggleAll() {
    if (selectedIds.length === items.length) setSelectedIds([]);
    else setSelectedIds(items.map((it) => it.id));
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-[#1C1917] flex items-center gap-2">
            <ShieldCheck className="h-6 w-6 text-emerald-600" />
            Product &amp; Price Approval Stamp
          </h1>
          <p className="text-xs text-[#78716C]">
            Review and stamp salesperson-entered products and price edits before billing.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {statusTab === "pending_approval" && canApprovePrices && selectedIds.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void stamp(selectedIds, "approved")}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-60"
            >
              <CheckCircle2 className="h-4 w-4" />
              Approve Selected ({selectedIds.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-xl border border-[#E6DDD0] bg-white"
          >
            <RefreshCcw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      <div className="inline-flex rounded-xl border border-[#E6DDD0] bg-white p-1">
        {(
          [
            ["pending_approval", `Pending (${pendingCount})`],
            ["approved", "Approved"],
            ["rejected", "Rejected"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setStatusTab(k)}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold ${
              statusTab === k ? "bg-[#1C1917] text-white" : "text-[#78716C]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {!canApprovePrices && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          Owner has not enabled price approval permission for your account.
        </div>
      )}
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
        {loading && items.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-14 text-xs text-[#78716C]">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading approval queue...
          </div>
        ) : items.length === 0 ? (
          <p className="py-14 text-center text-xs text-[#78716C]">
            No items in {statusTab.replace("_", " ")} queue.
          </p>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E6DDD0] bg-[#FAF7F2] text-[11px] uppercase text-[#78716C]">
              <tr>
                {statusTab === "pending_approval" && (
                  <th className="px-3 py-3 w-10">
                    <input
                      type="checkbox"
                      checked={selectedIds.length === items.length && items.length > 0}
                      onChange={toggleAll}
                      className="h-4 w-4 accent-emerald-600"
                    />
                  </th>
                )}
                <th className="px-4 py-3">Dress &amp; Group</th>
                <th className="px-4 py-3">Tag IDs</th>
                <th className="px-4 py-3">Submitted By</th>
                <th className="px-4 py-3">Price (₹)</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Stamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6DDD0]">
              {items.map((it) => {
                const draft = priceDrafts[it.id];
                const effectivePrice =
                  draft !== undefined && draft.trim() !== "" ? Number(draft) : undefined;
                return (
                  <tr key={it.id}>
                    {statusTab === "pending_approval" && (
                      <td className="px-3 py-3">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(it.id)}
                          onChange={() => toggleOne(it.id)}
                          className="h-4 w-4 accent-emerald-600"
                        />
                      </td>
                    )}
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        {it.thumbnail_url ? (
                          <img
                            src={it.thumbnail_url}
                            alt={it.variant_name}
                            className="h-12 w-9 rounded-lg border border-[#E6DDD0] object-cover"
                          />
                        ) : (
                          <div className="h-12 w-9 rounded-lg border border-[#E6DDD0] bg-[#F3EDE4]" />
                        )}
                        <div>
                          <p className="font-semibold text-[#1C1917]">{it.variant_name}</p>
                          <p className="text-[11px] text-[#78716C]">
                            {it.group_code} · {it.group_name}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px]">
                      {it.tag_codes.length > 0 ? it.tag_codes.slice(0, 3).join(", ") : "—"}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-[#1C1917]">{it.submitted_by_name}</p>
                      {it.submitted_by_code && (
                        <span className="rounded bg-[#F3EDE4] px-1.5 py-0.5 font-mono text-[10px]">
                          {it.submitted_by_code}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {statusTab === "pending_approval" ? (
                        <input
                          type="number"
                          min="1"
                          placeholder={String(it.retail_price)}
                          value={draft ?? ""}
                          onChange={(e) =>
                            setPriceDrafts((p) => ({ ...p, [it.id]: e.target.value }))
                          }
                          className="h-8 w-24 rounded-lg border border-[#E6DDD0] px-2 font-mono text-xs tabular-nums"
                        />
                      ) : (
                        <span className="font-bold tabular-nums">{formatInr(it.retail_price)}</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {it.approval_status === "approved" ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-800">
                          <CheckCircle2 className="h-3 w-3" /> Admin Approved
                        </span>
                      ) : it.approval_status === "rejected" ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[10px] font-bold text-rose-700">
                          <XCircle className="h-3 w-3" /> Rejected
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[10px] font-bold text-amber-900">
                          Pending Approval
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busy || !canApprovePrices}
                          onClick={() =>
                            void stamp(
                              [it.id],
                              "approved",
                              effectivePrice && Number.isFinite(effectivePrice)
                                ? effectivePrice
                                : undefined
                            )
                          }
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-[11px] font-semibold text-white hover:opacity-95 disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                        </button>
                        {it.approval_status !== "rejected" && (
                          <button
                            type="button"
                            disabled={busy || !canApprovePrices}
                            onClick={() => void stamp([it.id], "rejected")}
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-rose-200 px-2.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-45 disabled:cursor-not-allowed"
                          >
                            <XCircle className="h-3.5 w-3.5" /> Reject
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export default function AdminApprovalsPage() {
  return (
    <RouteGuard requiredPermission={["staff:manage_branch", "staff:manage_admins"]}>
      <ApprovalsInner />
    </RouteGuard>
  );
}
