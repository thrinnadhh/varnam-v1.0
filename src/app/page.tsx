"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { QrCode, Store, LogIn, ArrowRight, Loader2 } from "lucide-react";

export default function HomePage() {
  const router = useRouter();
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me", { cache: "no-store" })
      .then(async (res) => {
        if (!active) return;
        if (res.ok) {
          const data = (await res.json()) as { defaultHome?: string };
          if (data.defaultHome) {
            router.replace(data.defaultHome);
            return;
          }
        }
        setChecking(false);
      })
      .catch(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [router]);

  if (checking) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[var(--bg)]">
        <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
          <Loader2 className="h-4 w-4 animate-spin" />
          Opening Varnam...
        </div>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[var(--bg)] px-4 py-12">
      <div className="w-full max-w-md rounded-3xl border border-[var(--line)] bg-white p-8 shadow-sm text-center space-y-6">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
          <QrCode className="h-7 w-7" />
        </div>

        <div className="space-y-2">
          <h1 className="font-serif text-3xl font-bold tracking-tight text-[var(--ink)]">
            Varnam Boutique OS
          </h1>
          <p className="text-xs leading-relaxed text-[var(--muted)]">
            QR inventory tags, assisted floor selling, and instant counter billing for modern boutiques.
          </p>
        </div>

        <div className="space-y-3 pt-1">
          <Link
            href="/login"
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-white hover:opacity-95"
          >
            <LogIn className="h-4 w-4" />
            Sign In to Your Shop
          </Link>

          <Link
            href="/register"
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--line)] bg-[#FAF7F2] px-4 text-sm font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
          >
            <Store className="h-4 w-4 text-[var(--accent)]" />
            Register a New Shop
          </Link>
        </div>

        <div className="border-t border-[var(--line)] pt-4">
          <Link
            href="/shop/VRN"
            className="inline-flex items-center gap-1 text-xs font-medium text-[var(--muted)] hover:text-[var(--ink)]"
          >
            Browse Customer Storefront
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>
    </main>
  );
}
