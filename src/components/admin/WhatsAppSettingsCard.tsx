"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Loader2, MessageSquare, Send, ShieldAlert } from "lucide-react";
import { extractApiError } from "@/lib/api/client";

interface WaLogRow {
  id: string;
  event_type: string;
  template_name: string;
  recipient_phone: string;
  reference_id: string | null;
  provider_message_id: string | null;
  status: string;
  error_code: string | null;
  error_message: string | null;
  created_at: string;
}

interface WaLogsPayload {
  cloud_api_configured: boolean;
  cloud_api_enabled: boolean;
  whatsapp_mode: "wa_me" | "cloud_api";
  whatsapp_auto_send_receipt: boolean;
  logs: WaLogRow[];
}

export function WhatsAppSettingsCard({ isOwner }: { isOwner: boolean }) {
  const [data, setData] = useState<WaLogsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testPhone, setTestPhone] = useState("");
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const load = useCallback(async () => {
    if (!isOwner) return;
    setLoading(true);
    try {
      const res = await fetch("/api/whatsapp/logs", { cache: "no-store" });
      if (res.ok) {
        setData((await res.json()) as WaLogsPayload);
      }
    } catch {
      // Non-fatal
    } finally {
      setLoading(false);
    }
  }, [isOwner]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!isOwner) return null;

  async function updatePref(patch: {
    whatsapp_mode?: "wa_me" | "cloud_api";
    whatsapp_auto_send_receipt?: boolean;
  }) {
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setNotice({ type: "err", text: extractApiError(body, "Failed to update WhatsApp settings.").message });
        return;
      }
      setNotice({ type: "ok", text: "WhatsApp preferences updated." });
      await load();
    } catch {
      setNotice({ type: "err", text: "Network error while saving WhatsApp settings." });
    } finally {
      setSaving(false);
    }
  }

  async function handleSendTest() {
    setTesting(true);
    setNotice(null);
    try {
      const res = await fetch("/api/whatsapp/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: testPhone.trim() || undefined }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        status?: string;
        message?: string;
        error?: string;
        error_message?: string;
      };
      if (!res.ok) {
        setNotice({ type: "err", text: body.error || body.error_message || "Test send failed." });
        return;
      }
      setNotice({
        type: body.status === "sent" ? "ok" : "err",
        text: body.message || `Status: ${body.status || "done"}`,
      });
      await load();
    } catch {
      setNotice({ type: "err", text: "Network error while sending test message." });
    } finally {
      setTesting(false);
    }
  }

  const mode = data?.whatsapp_mode ?? "wa_me";
  const autoSend = Boolean(data?.whatsapp_auto_send_receipt);
  const configured = Boolean(data?.cloud_api_configured);

  return (
    <section className="rounded-2xl border border-[var(--line)] bg-white p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-emerald-600" />
          <h2 className="text-sm font-bold text-[var(--ink)]">WhatsApp Notifications</h2>
          {!configured && (
            <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-900">
              Cloud API Pending Live Keys
            </span>
          )}
        </div>
        {loading && <Loader2 className="h-4 w-4 animate-spin text-[var(--muted)]" />}
      </div>

      {notice && (
        <div
          className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${
            notice.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-amber-200 bg-amber-50 text-amber-900"
          }`}
        >
          {notice.type === "ok" ? (
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          ) : (
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button
          type="button"
          disabled={saving}
          onClick={() => void updatePref({ whatsapp_mode: "wa_me" })}
          className={`rounded-xl border px-3 py-2.5 text-left text-xs transition ${
            mode === "wa_me"
              ? "border-emerald-600 bg-emerald-50 text-emerald-950"
              : "border-[var(--line)] bg-white text-[var(--muted)]"
          }`}
        >
          <p className="font-bold">Free Click-to-WhatsApp (wa.me)</p>
          <p className="mt-0.5 text-[11px] opacity-80">Zero cost · Opens WhatsApp app on tap</p>
        </button>

        <button
          type="button"
          disabled={saving}
          onClick={() => void updatePref({ whatsapp_mode: "cloud_api" })}
          className={`rounded-xl border px-3 py-2.5 text-left text-xs transition ${
            mode === "cloud_api"
              ? "border-[#B45309] bg-amber-50 text-amber-950"
              : "border-[var(--line)] bg-white text-[var(--muted)]"
          }`}
        >
          <p className="font-bold">Automated Cloud API</p>
          <p className="mt-0.5 text-[11px] opacity-80">
            Meta utility templates · Auto fallback to wa.me
          </p>
        </button>
      </div>

      <label className="flex items-center justify-between gap-3 rounded-xl border border-[var(--line)] px-3 py-2.5 text-xs">
        <span className="font-medium text-[var(--ink)]">
          Auto-send digital receipt after checkout (when customer phone is entered)
        </span>
        <input
          type="checkbox"
          checked={autoSend}
          disabled={saving}
          onChange={(e) => void updatePref({ whatsapp_auto_send_receipt: e.target.checked })}
          className="h-4 w-4 accent-[#B45309]"
        />
      </label>

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="tel"
          placeholder="Test mobile (10-digit, optional)"
          value={testPhone}
          onChange={(e) => setTestPhone(e.target.value)}
          className="min-h-[40px] flex-1 rounded-xl border border-[var(--line)] px-3 text-xs"
        />
        <button
          type="button"
          disabled={testing}
          onClick={() => void handleSendTest()}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[var(--ink)] px-3.5 text-xs font-bold text-white disabled:opacity-50"
        >
          {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
          Send Test Message
        </button>
      </div>

      {/* Recent Logs */}
      <div>
        <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-[var(--muted)]">
          Recent Delivery Logs (Last 10)
        </p>
        {!data || data.logs.length === 0 ? (
          <p className="text-xs text-[var(--muted)]">No WhatsApp messages logged yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[480px] text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--line)] text-[10px] uppercase text-[var(--muted)]">
                  <th className="py-1.5 pr-2">Time</th>
                  <th className="py-1.5 pr-2">Event</th>
                  <th className="py-1.5 pr-2">To</th>
                  <th className="py-1.5 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {data.logs.slice(0, 10).map((log) => (
                  <tr key={log.id}>
                    <td className="py-1.5 pr-2 tabular-nums text-[11px]">
                      {new Date(log.created_at).toLocaleDateString("en-IN")}
                    </td>
                    <td className="py-1.5 pr-2 capitalize">{log.event_type.replace("_", " ")}</td>
                    <td className="py-1.5 pr-2 font-mono text-[11px]">{log.recipient_phone}</td>
                    <td className="py-1.5 text-right">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          log.status === "read" || log.status === "delivered" || log.status === "sent"
                            ? "bg-emerald-100 text-emerald-800"
                            : log.status === "skipped_unconfigured"
                            ? "bg-amber-100 text-amber-900"
                            : "bg-rose-100 text-rose-800"
                        }`}
                      >
                        {log.status.replace("_", " ")}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
