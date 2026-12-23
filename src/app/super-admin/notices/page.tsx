"use client";

import { useCallback, useEffect, useState } from "react";
import { extractApiError } from "@/lib/api/client";
import { Bell, Loader2, Send, CheckCircle2 } from "lucide-react";

interface NoticeRule {
  id: string;
  rule_code: string;
  label: string;
  channel: string;
  title_template: string;
  is_enabled: boolean;
}

interface NoticeRow {
  id: string;
  title: string;
  severity: string;
  channel: string;
  acknowledged_at: string | null;
  created_at: string;
  shops?: { shop_code: string; name: string } | null;
}

export default function SuperAdminNoticesPage() {
  const [rules, setRules] = useState<NoticeRule[]>([]);
  const [notices, setNotices] = useState<NoticeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [target, setTarget] = useState<"expiring_soon" | "unpaid">("expiring_soon");
  const [severity, setSeverity] = useState<"info" | "warning" | "urgent">("warning");
  const [channel, setChannel] = useState<"popup" | "email" | "both">("popup");
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [r1, r2] = await Promise.all([
        fetch("/api/super-admin/notices/rules", { cache: "no-store" }),
        fetch("/api/super-admin/notices", { cache: "no-store" }),
      ]);
      if (!r1.ok || !r2.ok) {
        const body = await (!r1.ok ? r1 : r2).json().catch(() => null);
        setMsg(extractApiError(body, "Failed to load notices or reminder rules").message);
        return;
      }
      const j1 = (await r1.json()) as { rules?: NoticeRule[] };
      const j2 = (await r2.json()) as { notices?: NoticeRow[] };
      setRules(j1.rules ?? []);
      setNotices(j2.notices ?? []);
    } catch {
      setMsg("Network error while loading notices");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function sendNotice(e: React.FormEvent) {
    e.preventDefault();
    setSending(true);
    setMsg(null);
    try {
      const r = await fetch("/api/super-admin/notices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target, severity, channel, title, message }),
      });
      const j = (await r.json()) as { sent_count?: number; error?: string };
      if (!r.ok) {
        setMsg(j.error || "Failed to send notice");
      } else {
        setMsg(`Dispatched notice to ${j.sent_count ?? 0} boutique(s).`);
        setTitle("");
        setMessage("");
        await load();
      }
    } finally {
      setSending(false);
    }
  }

  async function toggleRule(rule: NoticeRule) {
    setMsg(null);
    try {
      const r = await fetch("/api/super-admin/notices/rules", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: rule.id, is_enabled: !rule.is_enabled }),
      });
      if (!r.ok) {
        const body = await r.json().catch(() => null);
        setMsg(extractApiError(body, "Failed to toggle reminder rule").message);
        return;
      }
      await load();
    } catch {
      setMsg("Network error while updating reminder rule");
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-xs text-[#78716C]">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading notices &amp; reminder rules...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-serif text-3xl font-semibold text-[#0B1B3D]">
          Owner Notices &amp; Auto-Reminders
        </h1>
        <p className="text-xs text-[#78716C]">
          Broadcast in-app popups &amp; emails to boutique owners and automate due-date alerts.
        </p>
      </div>

      {msg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
          <CheckCircle2 className="h-4 w-4" /> {msg}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-12">
        <form onSubmit={sendNotice} className="rounded-2xl border border-[#E6DDD0] bg-white p-5 space-y-3 text-xs lg:col-span-6">
          <h2 className="font-serif text-xl font-semibold flex items-center gap-2">
            <Send className="h-4 w-4 text-[#D97706]" /> Send Direct Notice
          </h2>
          <div className="grid grid-cols-3 gap-2">
            <select value={target} onChange={(e) => setTarget(e.target.value as "expiring_soon" | "unpaid")} className="min-h-[38px] rounded-xl border border-[#E6DDD0] bg-white px-2.5">
              <option value="expiring_soon">Expiring Soon</option>
              <option value="unpaid">All Unpaid</option>
            </select>
            <select value={severity} onChange={(e) => setSeverity(e.target.value as "info" | "warning" | "urgent")} className="min-h-[38px] rounded-xl border border-[#E6DDD0] bg-white px-2.5">
              <option value="info">Info</option>
              <option value="warning">Warning</option>
              <option value="urgent">Urgent</option>
            </select>
            <select value={channel} onChange={(e) => setChannel(e.target.value as "popup" | "email" | "both")} className="min-h-[38px] rounded-xl border border-[#E6DDD0] bg-white px-2.5">
              <option value="popup">In-App Popup</option>
              <option value="email">Email</option>
              <option value="both">Both</option>
            </select>
          </div>
          <input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Notice title..." className="min-h-[40px] w-full rounded-xl border border-[#E6DDD0] px-3" />
          <textarea required rows={3} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Message shown on Shop Owner screen..." className="w-full rounded-xl border border-[#E6DDD0] p-3" />
          <button type="submit" disabled={sending} className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#D97706] px-5 font-bold text-white">
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            Dispatch Notice
          </button>
        </form>

        <div className="rounded-2xl border border-[#E6DDD0] bg-white p-5 space-y-3 text-xs lg:col-span-6">
          <h2 className="font-serif text-xl font-semibold flex items-center gap-2">
            <Bell className="h-4 w-4 text-[#D97706]" /> Automated Due-Date Rules
          </h2>
          <div className="space-y-2">
            {rules.map((rule) => (
              <div key={rule.id} className="flex items-center justify-between rounded-xl border border-[#E6DDD0] bg-[#FAF8F5] px-3.5 py-2.5">
                <div>
                  <p className="font-bold text-[#0B1B3D]">{rule.label}</p>
                  <p className="text-[10px] text-[#78716C] font-mono">{rule.rule_code} · {rule.channel}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void toggleRule(rule)}
                  className={`rounded-full px-3 py-1 text-[10px] font-bold uppercase ${
                    rule.is_enabled ? "bg-emerald-600 text-white" : "bg-neutral-300 text-neutral-700"
                  }`}
                >
                  {rule.is_enabled ? "Enabled" : "Off"}
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-[#E6DDD0] bg-white p-5">
        <h2 className="mb-3 font-serif text-xl font-semibold">Recent Delivery &amp; Acknowledgement Log</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E6DDD0] text-[10px] uppercase tracking-wider text-[#78716C]">
              <tr>
                <th className="py-2 pr-3">Boutique</th>
                <th className="py-2 pr-3">Title</th>
                <th className="py-2 pr-3">Channel</th>
                <th className="py-2 pr-3">Seen / Ack</th>
                <th className="py-2">Sent</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6DDD0]/60">
              {notices.length === 0 ? (
                <tr><td colSpan={5} className="py-6 text-center text-[#78716C]">No notices dispatched yet.</td></tr>
              ) : (
                notices.map((n) => (
                  <tr key={n.id}>
                    <td className="py-2.5 pr-3 font-mono font-bold">{n.shops?.shop_code || "—"}</td>
                    <td className="py-2.5 pr-3 font-medium">{n.title}</td>
                    <td className="py-2.5 pr-3 uppercase text-[10px]">{n.channel}</td>
                    <td className="py-2.5 pr-3">
                      {n.acknowledged_at ? (
                        <span className="text-emerald-700 font-semibold">Acknowledged</span>
                      ) : (
                        <span className="text-[#D97706] font-semibold">Pending</span>
                      )}
                    </td>
                    <td className="py-2.5 font-mono text-[#78716C]">{n.created_at.slice(0, 10)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
