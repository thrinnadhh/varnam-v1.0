"use client";

import { useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { QrCode, ArrowLeft, Loader2, AlertCircle } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useToast } from "@/components/layout/ToastProvider";
import { getLandingRouteForRole } from "@/lib/permissions";
import type { StaffRole } from "@/types/database";

function LoginFormInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { pushToast } = useToast();
  const [email, setEmail] = useState(searchParams.get("email") || "");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [suggestRegister, setSuggestRegister] = useState(false);

  const rawNext = searchParams.get("next");
  const safeNext =
    rawNext && rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : null;
  const reason = searchParams.get("reason");

  async function handleFormLogin(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setSuggestRegister(false);
    setLoading(true);

    try {
      const supabase = createClient();
      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      });

      if (error || !data.user) {
        setErrorMsg(error?.message || "Invalid email or password.");
        setSuggestRegister(true);
        return;
      }

      let resolvedRole: StaffRole = "salesperson";
      let defaultHome = getLandingRouteForRole(resolvedRole);
      let mustChangePassword = false;

      const res = await fetch("/api/auth/me", { cache: "no-store" });
      if (res.status === 403) {
        setErrorMsg("No active shop is linked to this account yet. Register your shop or contact your owner.");
        setSuggestRegister(true);
        await supabase.auth.signOut();
        return;
      }
      if (res.ok) {
        const ctx = (await res.json()) as {
          role?: StaffRole;
          defaultHome?: string;
          mustChangePassword?: boolean;
        };
        if (ctx.role) resolvedRole = ctx.role;
        if (ctx.defaultHome) defaultHome = ctx.defaultHome;
        if (ctx.mustChangePassword) mustChangePassword = true;
      }

      pushToast(`Signed in as ${data.user.email ?? resolvedRole}`);
      router.replace(mustChangePassword ? "/change-password" : safeNext || defaultHome);
      router.refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Unable to sign in. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center bg-[var(--bg)] px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="rounded-3xl border border-[var(--line)] bg-white p-7 shadow-sm">
          <Link
            href="/"
            className="inline-flex items-center gap-1 text-xs font-medium text-[var(--muted)] hover:text-[var(--ink)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Home
          </Link>

          <div className="mt-4 flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <QrCode className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-[var(--ink)]">Staff Sign In</h1>
              <p className="text-xs text-[var(--muted)]">Varnam Boutique Console</p>
            </div>
          </div>

          <form onSubmit={handleFormLogin} className="mt-6 space-y-3.5">
            {reason === "revoked" && !errorMsg && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-800">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>Your access was revoked. Contact your boutique owner.</span>
              </div>
            )}
            {errorMsg && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-700">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="space-y-1">
                  <span>{errorMsg}</span>
                  {suggestRegister && (
                    <div>
                      <Link
                        href={`/register${email ? `?email=${encodeURIComponent(email.trim())}` : ""}`}
                        className="font-bold text-[var(--accent)] underline"
                      >
                        Register your shop instead →
                      </Link>
                    </div>
                  )}
                </div>
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-[var(--ink)]">Email</label>
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@varnam.in"
                className="mt-1 min-h-[48px] w-full rounded-xl border border-[var(--line)] px-3.5 text-sm outline-none focus:border-[var(--accent)]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--ink)]">Password</label>
              <input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="mt-1 min-h-[48px] w-full rounded-xl border border-[var(--line)] px-3.5 text-sm outline-none focus:border-[var(--accent)]"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
            >
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              {loading ? "Signing In..." : "Sign In"}
            </button>

            <p className="pt-2 text-center text-xs text-[var(--muted)]">
              Shop not registered yet?{" "}
              <Link
                href={`/register${email ? `?email=${encodeURIComponent(email.trim())}` : ""}`}
                className="font-semibold text-[var(--accent)] hover:underline"
              >
                Register Shop
              </Link>
            </p>
          </form>
        </div>
      </div>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<main className="min-h-screen bg-[var(--bg)]" />}>
      <LoginFormInner />
    </Suspense>
  );
}
