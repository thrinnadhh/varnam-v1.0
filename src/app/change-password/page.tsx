"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { KeyRound, Loader2, AlertCircle, CheckCircle2, ShieldCheck } from "lucide-react";

export default function ChangePasswordPage() {
  const router = useRouter();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!currentPassword) {
      setError("Please enter your current temporary password.");
      return;
    }
    if (newPassword.length < 8) {
      setError("New password must be at least 8 characters long.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/auth/first-login-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
          confirm_password: confirmPassword,
        }),
      });
      const json = (await res.json()) as {
        error?: string | { code?: string; message?: string };
        defaultHome?: string;
      };
      if (!res.ok) {
        const msg =
          typeof json.error === "string"
            ? json.error
            : json.error?.message || "Failed to update password.";
        setError(msg);
        return;
      }
      setDone(true);
      const target = json.defaultHome || "/sales";
      setTimeout(() => {
        router.replace(target);
        router.refresh();
      }, 600);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update password.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#FAF7F2] px-4 py-10">
      <div className="w-full max-w-md space-y-5 rounded-3xl border border-[#E6DDD0] bg-white p-7 shadow-sm">
        <div className="text-center space-y-2">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FEF3C7] text-[#B45309]">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <h1 className="font-serif text-2xl font-bold text-[#1C1917]">
            Set Your Personal Password
          </h1>
          <p className="text-xs text-[#78716C]">
            For your security, please replace your temporary password before entering Varnam.
          </p>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {done ? (
          <div className="flex flex-col items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-6 text-center text-xs text-emerald-800">
            <CheckCircle2 className="h-8 w-8 text-emerald-600" />
            <p className="font-semibold">Password updated! Redirecting you now...</p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <label className="block space-y-1 text-xs">
              <span className="font-semibold text-[#1C1917]">Current / Temporary Password</span>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Enter the temporary password you signed in with"
                className="min-h-[46px] w-full rounded-xl border border-[#E6DDD0] bg-[#FAF7F2] px-3.5 text-sm outline-none focus:border-[#B45309] focus:bg-white"
              />
            </label>

            <label className="block space-y-1 text-xs">
              <span className="font-semibold text-[#1C1917]">New Password (min 8 characters)</span>
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Choose a strong password"
                className="min-h-[46px] w-full rounded-xl border border-[#E6DDD0] bg-[#FAF7F2] px-3.5 text-sm outline-none focus:border-[#B45309] focus:bg-white"
              />
            </label>

            <label className="block space-y-1 text-xs">
              <span className="font-semibold text-[#1C1917]">Confirm New Password</span>
              <input
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter your new password"
                className="min-h-[46px] w-full rounded-xl border border-[#E6DDD0] bg-[#FAF7F2] px-3.5 text-sm outline-none focus:border-[#B45309] focus:bg-white"
              />
            </label>

            <button
              type="submit"
              disabled={busy}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#1C1917] text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
            >
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <KeyRound className="h-4 w-4 text-amber-300" />
              )}
              Save Password &amp; Continue
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
