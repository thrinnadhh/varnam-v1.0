"use client";

import { useCallback, useEffect, useState } from "react";
import { extractApiError } from "@/lib/api/client";
import { Loader2, MessageSquarePlus, Save } from "lucide-react";

interface Ticket {
  id: string;
  shop_id: string;
  submitted_by_role: string;
  category: string;
  priority: string;
  subject: string;
  message: string;
  status: string;
  super_admin_note: string | null;
  created_at: string;
  shops?: { shop_code: string; name: string; city: string | null } | null;
}

export default function SuperAdminFeedbackPage() {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [category, setCategory] = useState("all");
  const [status, setStatus] = useState("all");
  const [loading, setLoading] = useState(true);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ category, status });
      const r = await fetch(`/api/super-admin/feedback?${qs.toString()}`, { cache: "no-store" });
      if (!r.ok) {
        const body = await r.json().catch(() => null);
        setError(extractApiError(body, "Failed to load feedback tickets").message);
        return;
      }
      const j = (await r.json()) as { tickets?: Ticket[] };
      const rows = j.tickets ?? [];
      setTickets(rows);
      const map: Record<string, string> = {};
      rows.forEach((t) => {
        map[t.id] = t.super_admin_note ?? "";
      });
      setNotes(map);
    } catch {
      setError("Network error while loading feedback tickets");
    } finally {
      setLoading(false);
    }
  }, [category, status]);

  useEffect(() => {
    void load();
  }, [load]);

  async function updateTicket(id: string, nextStatus: string) {
    setSavingId(id);
    setError(null);
    try {
      const r = await fetch(`/api/super-admin/feedback/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus, super_admin_note: notes[id] ?? "" }),
      });
      if (!r.ok) {
        const body = await r.json().catch(() => null);
        setError(extractApiError(body, "Failed to update ticket").message);
        return;
      }
      await load();
    } catch {
      setError("Network error while updating ticket");
    } finally {
      setSavingId(null);
    }
  }

  return (
    <div className="space-y-5">
      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-700">
          {error}
        </div>
      )}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-serif text-3xl font-semibold text-[#0B1B3D]">
            Feature Suggestions &amp; Support
          </h1>
          <p className="text-xs text-[#78716C]">
            Submissions from boutique Owners, Admins, Cash Managers &amp; Salespersons.
          </p>
        </div>

        <div className="flex flex-wrap gap-2 text-xs">
          <select value={category} onChange={(e) => setCategory(e.target.value)} className="min-h-[38px] rounded-xl border border-[#E6DDD0] bg-white px-3">
            <option value="all">All Categories</option>
            <option value="feature_request">Feature Requests</option>
            <option value="support">Support</option>
            <option value="bug_report">Bug Reports</option>
            <option value="billing_help">Billing Help</option>
          </select>
          <select value={status} onChange={(e) => setStatus(e.target.value)} className="min-h-[38px] rounded-xl border border-[#E6DDD0] bg-white px-3">
            <option value="all">All Statuses</option>
            <option value="new">New</option>
            <option value="under_review">Under Review</option>
            <option value="planned">Planned</option>
            <option value="in_progress">In Progress</option>
            <option value="resolved">Resolved</option>
            <option value="closed">Closed</option>
          </select>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-xs text-[#78716C]">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading feedback inbox...
        </div>
      ) : tickets.length === 0 ? (
        <div className="rounded-2xl border border-[#E6DDD0] bg-white p-10 text-center text-xs text-[#78716C]">
          <MessageSquarePlus className="mx-auto mb-2 h-8 w-8 opacity-40" />
          No tickets match these filters yet.
        </div>
      ) : (
        <div className="space-y-3">
          {tickets.map((t) => (
            <div key={t.id} className="rounded-2xl border border-[#E6DDD0] bg-white p-4 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[10px] font-bold uppercase rounded-full bg-[#0B1B3D] text-white px-2 py-0.5">
                    {t.shops?.shop_code || "SHOP"}
                  </span>
                  <span className="rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-bold uppercase text-[#B45309]">
                    {t.submitted_by_role.replace("_", " ")}
                  </span>
                  <span className="rounded-full bg-[#FAF8F5] border border-[#E6DDD0] px-2 py-0.5 text-[10px] font-semibold uppercase">
                    {t.category.replace("_", " ")}
                  </span>
                  <span className="font-bold text-sm text-[#0B1B3D]">{t.subject}</span>
                </div>
                <span className="text-[10px] text-[#78716C]">{t.created_at.slice(0, 10)}</span>
              </div>

              <p className="text-[#1C1917]">{t.message}</p>

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E6DDD0]/70">
                <input
                  value={notes[t.id] ?? ""}
                  onChange={(e) => setNotes((prev) => ({ ...prev, [t.id]: e.target.value }))}
                  placeholder="Write reply note visible to boutique..."
                  className="min-h-[38px] flex-1 min-w-[200px] rounded-xl border border-[#E6DDD0] px-3"
                />
                <select
                  defaultValue={t.status}
                  onChange={(e) => void updateTicket(t.id, e.target.value)}
                  disabled={savingId === t.id}
                  className="min-h-[38px] rounded-xl border border-[#E6DDD0] bg-white px-3 font-semibold"
                >
                  <option value="new">New</option>
                  <option value="under_review">Under Review</option>
                  <option value="planned">Planned</option>
                  <option value="in_progress">In Progress</option>
                  <option value="resolved">Resolved</option>
                  <option value="closed">Closed</option>
                </select>
                <button
                  type="button"
                  disabled={savingId === t.id}
                  onClick={() => void updateTicket(t.id, t.status)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#D97706] px-3 font-bold text-white"
                >
                  <Save className="h-3.5 w-3.5" /> Save Note
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
