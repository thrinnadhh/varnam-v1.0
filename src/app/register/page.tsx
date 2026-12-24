"use client";

import { useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Store, ArrowLeft, Loader2, AlertCircle, CheckCircle2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { extractApiError } from "@/lib/api/client";
import { useToast } from "@/components/layout/ToastProvider";

function suggestShopCode(name: string): string {
  const cleaned = name.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return cleaned.slice(0, 4);
}

function RegisterFormInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { pushToast } = useToast();

  const [shopName, setShopName] = useState("");
  const [shopCode, setShopCode] = useState("");
  const [codeEdited, setCodeEdited] = useState(false);
  const [ownerName, setOwnerName] = useState("");
  const [email, setEmail] = useState(searchParams.get("email") || "");
  const [password, setPassword] = useState("");
  const [pin, setPin] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);

    const code = shopCode.trim().toUpperCase();
    if (!/^[A-Z0-9]{3,5}$/.test(code)) {
      setErrorMsg("Shop code must be 3–5 letters or digits (e.g. KCH, SLK1).");
      return;
    }
    if (password.length < 8) {
      setErrorMsg("Password must be at least 8 characters.");
      return;
    }
    if (pin && !/^\d{4}$/.test(pin)) {
      setErrorMsg("Staff handover PIN must be exactly 4 digits.");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/auth/register-shop", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: shopName.trim(),
          shop_code: code,
          owner_name: ownerName.trim(),
          email: email.trim().toLowerCase(),
          password,
          ...(pin ? { pin } : {}),
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        shop?: { shop_code?: string };
      } | null;
      if (!res.ok) {
        setErrorMsg(extractApiError(json, "Registration failed. Please try again.").message);
        return;
      }

      const assignedCode = json?.shop?.shop_code || code;

      // Immediately sign in the newly registered owner
      const supabase = createClient();
      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password,
      });

      setDone(true);
      pushToast(`Boutique "${shopName.trim()}" registered with code ${assignedCode}!`);

      if (signInErr) {
        router.replace(`/login?email=${encodeURIComponent(email.trim().toLowerCase())}`);
        return;
      }
      const planParam = searchParams.get("plan") || "starter";
      const billingParam = searchParams.get("billing") || "monthly";
      router.replace(`/activate?plan=${encodeURIComponent(planParam)}&billing=${encodeURIComponent(billingParam)}`);
      router.refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Network error while registering shop.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center bg-[var(--bg)] px-4 py-10">
      <div className="w-full max-w-md">
        <div className="rounded-3xl border border-[var(--line)] bg-white p-7 shadow-sm">
          <Link
            href="/"
            className="inline-flex items-center gap-1 text-xs font-medium text-[var(--muted)] hover:text-[var(--ink)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back
          </Link>

          <div className="mt-4 flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <Store className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-[var(--ink)]">Register Your Shop</h1>
              <p className="text-xs text-[var(--muted)]">
                Start your 14-day Varnam Boutique trial with 20 starter QR tags
              </p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-4 gap-1.5 rounded-2xl border border-[var(--line)] bg-[#FAF7F2] p-2 text-center text-[10px] font-semibold text-[var(--ink)]">
            <div className="rounded-lg bg-white py-1.5 shadow-2xs">Owner</div>
            <div className="rounded-lg bg-white py-1.5 shadow-2xs">Admin</div>
            <div className="rounded-lg bg-white py-1.5 shadow-2xs">Sales</div>
            <div className="rounded-lg bg-white py-1.5 shadow-2xs">Cash Mgr</div>
          </div>
          <p className="mt-1.5 text-center text-[10px] text-[var(--muted)]">
            All 4 roles included. You start as Owner and can invite Admin, Salesperson &amp; Cash Manager right inside Staff Management.
          </p>

          {done ? (
            <div className="mt-6 flex flex-col items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-6 text-center text-xs text-emerald-800">
              <CheckCircle2 className="h-8 w-8 text-emerald-600" />
              <p className="font-semibold">Shop registered! Opening your Owner Dashboard...</p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="mt-6 space-y-3.5 text-xs">
              {errorMsg && (
                <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-rose-700">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <div className="space-y-1">
                    <p>{errorMsg}</p>
                    {errorMsg.toLowerCase().includes("sign in") && (
                      <Link
                        href={`/login${email ? `?email=${encodeURIComponent(email.trim())}` : ""}`}
                        className="inline-block font-bold underline"
                      >
                        Go to Sign In →
                      </Link>
                    )}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-3 gap-2.5">
                <label className="col-span-2 block">
                  <span className="font-semibold text-[var(--ink)]">Boutique Name</span>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    value={shopName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setShopName(val);
                      if (!codeEdited) setShopCode(suggestShopCode(val));
                    }}
                    placeholder="Kanchi Silk House"
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-[var(--line)] px-3 text-sm outline-none focus:border-[var(--accent)]"
                  />
                </label>

                <label className="block">
                  <span className="font-semibold text-[var(--ink)]">Shop Code</span>
                  <input
                    type="text"
                    required
                    maxLength={5}
                    value={shopCode}
                    onChange={(e) => {
                      setCodeEdited(true);
                      setShopCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""));
                    }}
                    placeholder="KCH"
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-[var(--line)] px-3 font-mono text-sm uppercase outline-none focus:border-[var(--accent)]"
                  />
                </label>
              </div>

              <label className="block">
                <span className="font-semibold text-[var(--ink)]">Owner Full Name</span>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  placeholder="Meenakshi Rao"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-[var(--line)] px-3 text-sm outline-none focus:border-[var(--accent)]"
                />
              </label>

              <label className="block">
                <span className="font-semibold text-[var(--ink)]">Email Address</span>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="owner@boutique.in"
                  className="mt-1 min-h-[44px] w-full rounded-xl border border-[var(--line)] px-3 text-sm outline-none focus:border-[var(--accent)]"
                />
              </label>

              <div className="grid grid-cols-3 gap-2.5">
                <label className="col-span-2 block">
                  <span className="font-semibold text-[var(--ink)]">Password (min 8 chars)</span>
                  <input
                    type="password"
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-[var(--line)] px-3 text-sm outline-none focus:border-[var(--accent)]"
                  />
                </label>

                <label className="block">
                  <span className="font-semibold text-[var(--ink)]">4-Digit PIN</span>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    value={pin}
                    onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                    placeholder="Optional"
                    className="mt-1 min-h-[44px] w-full rounded-xl border border-[var(--line)] px-3 text-center font-mono text-sm tracking-widest outline-none focus:border-[var(--accent)]"
                  />
                </label>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                {loading ? "Creating Shop..." : "Create Shop & Start Free Trial"}
              </button>

              <p className="pt-2 text-center text-xs text-[var(--muted)]">
                Already registered?{" "}
                <Link
                  href={`/login${email ? `?email=${encodeURIComponent(email.trim())}` : ""}`}
                  className="font-semibold text-[var(--accent)] hover:underline"
                >
                  Sign In
                </Link>
              </p>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}

export default function RegisterShopPage() {
  return (
    <Suspense fallback={<main className="min-h-screen bg-[var(--bg)]" />}>
      <RegisterFormInner />
    </Suspense>
  );
}
