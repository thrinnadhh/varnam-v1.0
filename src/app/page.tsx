"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";

export default function HomePage() {
  const router = useRouter();

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me", { cache: "no-store" })
      .then(async (res) => {
        if (!active) return;
        if (!res.ok) {
          router.replace("/login");
          return;
        }
        const data = (await res.json()) as { defaultHome?: string };
        router.replace(data.defaultHome || "/login");
      })
      .catch(() => {
        if (active) router.replace("/login");
      });
    return () => {
      active = false;
    };
  }, [router]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-[var(--bg)]">
      <div className="flex items-center gap-2 text-xs text-[var(--muted)]">
        <Loader2 className="h-4 w-4 animate-spin" />
        Opening Varnam...
      </div>
    </main>
  );
}
