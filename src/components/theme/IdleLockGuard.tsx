"use client";

import { useEffect, useRef, useState } from "react";
import { Lock, Unlock } from "lucide-react";
import { useShopTheme } from "@/components/theme/ThemeProvider";

export function IdleLockGuard() {
  const { theme } = useShopTheme();
  const minutes = theme.auto_lock_minutes ?? 0;
  const [locked, setLocked] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!minutes || minutes <= 0) {
      setLocked(false);
      return;
    }

    const ms = minutes * 60 * 1000;
    const reset = () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setLocked(true), ms);
    };

    const events: Array<keyof WindowEventMap> = [
      "pointerdown",
      "keydown",
      "touchstart",
      "scroll",
    ];
    events.forEach((ev) => window.addEventListener(ev, reset, { passive: true }));
    reset();

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      events.forEach((ev) => window.removeEventListener(ev, reset));
    };
  }, [minutes]);

  if (!locked) return null;

  return (
    <div className="no-print fixed inset-0 z-[100] flex items-center justify-center bg-[var(--bg-sidebar,#0B1B3D)]/90 backdrop-blur-md p-6">
      <div className="w-full max-w-sm rounded-3xl border border-white/15 bg-[var(--card-bg,#FFFFFF)] p-7 text-center shadow-2xl">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-action,#D97706)]/15 text-[var(--accent-action,#D97706)]">
          <Lock className="h-7 w-7" />
        </div>
        <h2 className="mt-4 text-xl font-semibold text-[var(--primary-text,#0B1B3D)]">
          Screen Locked
        </h2>
        <p className="mt-1.5 text-xs text-[var(--muted)]">
          Inactive for {minutes} minutes. Tap below to resume your session.
        </p>
        <button
          type="button"
          onClick={() => setLocked(false)}
          className="mt-5 inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent-action,#D97706)] px-5 text-sm font-bold text-white shadow-sm"
        >
          <Unlock className="h-4 w-4" />
          Resume Workspace
        </button>
      </div>
    </div>
  );
}
