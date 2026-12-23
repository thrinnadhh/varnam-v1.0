"use client";

import { useState } from "react";
import { MessageSquarePlus, X, Send, Loader2, CheckCircle2 } from "lucide-react";

export function FeedbackButton() {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<"feature_request" | "support" | "bug_report" | "billing_help">("feature_request");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSending(true);
    setErr(null);
    try {
      const r = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category, subject, message }),
      });
      const j = (await r.json()) as { error?: string };
      if (!r.ok) {
        setErr(j.error || "Could not submit feedback");
      } else {
        setDone(true);
        setSubject("");
        setMessage("");
      }
    } catch {
      setErr("Network error. Please try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          setDone(false);
          setErr(null);
        }}
        title="Suggest Feature or Get Support"
        className="inline-flex items-center gap-1.5 rounded-full border border-[var(--card-border,#E6DDD0)] bg-[var(--bg-canvas,#FAF8F5)] px-2.5 py-1 text-[11px] font-semibold text-[var(--primary-text,#0B1B3D)] hover:bg-neutral-100"
      >
        <MessageSquarePlus className="h-3.5 w-3.5 text-[var(--accent-action,#D97706)]" />
        <span className="hidden sm:inline">Support</span>
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl border border-[#E6DDD0] bg-white p-6 shadow-2xl space-y-4 text-xs">
            <div className="flex items-start justify-between">
              <div>
                <h2 className="font-serif text-xl font-bold text-[#0B1B3D]">
                  Feedback &amp; Support
                </h2>
                <p className="text-[11px] text-[#78716C]">
                  Suggest a feature or reach Varnam platform support.
                </p>
              </div>
              <button type="button" onClick={() => setOpen(false)} className="rounded-lg p-1 hover:bg-neutral-100">
                <X className="h-4 w-4" />
              </button>
            </div>

            {done ? (
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-center space-y-2">
                <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-600" />
                <p className="font-bold text-emerald-900">Submitted!</p>
                <p className="text-[11px] text-emerald-800">
                  Our platform team has received your message.
                </p>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="mt-2 rounded-xl bg-emerald-700 px-4 py-2 font-bold text-white"
                >
                  Close
                </button>
              </div>
            ) : (
              <form onSubmit={submit} className="space-y-3">
                {err && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700">
                    {err}
                  </div>
                )}
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as typeof category)}
                  className="min-h-[40px] w-full rounded-xl border border-[#E6DDD0] bg-white px-3 font-semibold"
                >
                  <option value="feature_request">Feature Suggestion</option>
                  <option value="support">Technical Support</option>
                  <option value="bug_report">Bug Report</option>
                  <option value="billing_help">Billing / Plan Help</option>
                </select>
                <input
                  required
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Short subject..."
                  className="min-h-[40px] w-full rounded-xl border border-[#E6DDD0] px-3"
                />
                <textarea
                  required
                  rows={4}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Describe your idea or issue..."
                  className="w-full rounded-xl border border-[#E6DDD0] p-3"
                />
                <button
                  type="submit"
                  disabled={sending}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#D97706] font-bold text-white hover:bg-[#B45309] disabled:opacity-60"
                >
                  {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                  Send to Varnam Team
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}
