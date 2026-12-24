"use client";

import { useState } from "react";
import { KeyRound, Copy, Check, RefreshCw, X, Loader2 } from "lucide-react";

function generateTempPassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  const maxValid = Math.floor(256 / chars.length) * chars.length;
  const buf = new Uint8Array(1);
  let out = "Vrn@";
  while (out.length < 10) {
    crypto.getRandomValues(buf);
    if (buf[0] < maxValid) {
      out += chars[buf[0] % chars.length];
    }
  }
  return out;
}

export function ResetPasswordModal({
  member,
  onClose,
}: {
  member: { id: string; name: string; role: string } | null;
  onClose: () => void;
}) {
  const [tempPassword, setTempPassword] = useState(() => generateTempPassword());
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (!member) return null;

  async function copyOnce() {
    await navigator.clipboard.writeText(tempPassword).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function submit() {
    if (!member) return;
    setSaving(true);
    setErr(null);
    try {
      const r = await fetch(`/api/admin/staff/${member.id}/reset-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ temp_password: tempPassword }),
      });
      const j = (await r.json()) as { error?: string };
      if (!r.ok) {
        setErr(j.error || "Password reset failed");
      } else {
        setDone(true);
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs">
      <div className="w-full max-w-sm rounded-3xl border border-[#E6DDD0] bg-white p-6 shadow-2xl space-y-4 text-xs">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-[#D97706]" />
            <div>
              <h2 className="font-serif text-lg font-bold text-[#0B1B3D]">Reset Password</h2>
              <p className="text-[11px] text-[#78716C]">
                {member.name} ({member.role})
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1 hover:bg-neutral-100">
            <X className="h-4 w-4" />
          </button>
        </div>

        {err && <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700">{err}</div>}

        {done ? (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 space-y-2 text-emerald-900">
            <p className="font-bold">Password reset complete!</p>
            <p className="text-[11px]">
              Share this temporary password once. They will be forced to set a new password on next login.
            </p>
            <div className="flex items-center justify-between rounded-xl bg-white px-3 py-2 font-mono font-bold border border-emerald-200">
              <span>{tempPassword}</span>
              <button type="button" onClick={() => void copyOnce()} className="text-emerald-700">
                {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              </button>
            </div>
            <button type="button" onClick={onClose} className="mt-2 w-full rounded-xl bg-emerald-700 py-2 font-bold text-white">
              Done
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <label className="block space-y-1">
              <span className="font-semibold">Temporary Password (min 8 chars)</span>
              <div className="flex items-center gap-1.5">
                <input
                  value={tempPassword}
                  onChange={(e) => setTempPassword(e.target.value)}
                  className="min-h-[40px] flex-1 rounded-xl border border-[#E6DDD0] px-3 font-mono font-bold"
                />
                <button
                  type="button"
                  onClick={() => setTempPassword(generateTempPassword())}
                  title="Generate new"
                  className="rounded-xl border border-[#E6DDD0] p-2.5 hover:bg-neutral-50"
                >
                  <RefreshCw className="h-4 w-4" />
                </button>
              </div>
            </label>
            <button
              type="button"
              disabled={saving || tempPassword.length < 8}
              onClick={() => void submit()}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#D97706] font-bold text-white disabled:opacity-60"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Confirm Reset
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
