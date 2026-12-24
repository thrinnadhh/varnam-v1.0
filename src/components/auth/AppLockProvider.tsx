"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import { Fingerprint, Lock, LogOut, Delete, Loader2, AlertCircle } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { useStaffSession } from "@/hooks/useStaffSession";
import {
  DEFAULT_BACKGROUND_GRACE_MS,
  shouldTriggerAppLock,
} from "@/lib/auth/app-lock-logic";
import {
  detectPasskeySupport,
  mapPasskeyErrorMessage,
} from "@/lib/auth/passkey-support";

interface AppLockState {
  lock_enabled: boolean;
  lock_method: "biometric" | "pin" | "biometric_or_pin";
  idle_timeout_seconds: number;
  lock_on_background: boolean;
  has_pin: boolean;
}

interface AppLockContextValue {
  lockEnabled: boolean;
  isLocked: boolean;
  lockNow: () => void;
  clearLockStateForSignOut: () => void;
}

const AppLockContext = createContext<AppLockContextValue>({
  lockEnabled: false,
  isLocked: false,
  lockNow: () => {},
  clearLockStateForSignOut: () => {},
});

export function useAppLock() {
  return useContext(AppLockContext);
}

const CHANNEL_NAME = "varnam-app-lock";
const STORAGE_KEY_PREFIX = "varnam_applock_state_v1:";

export function AppLockProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const isUpdatingCredentials =
    pathname === "/change-password" ||
    pathname.startsWith("/change-password/") ||
    pathname === "/security" ||
    pathname.startsWith("/security/");
  const { user, loading: sessionLoading } = useStaffSession({ redirectOnUnauth: false });
  const userId = user?.userId ?? null;

  const [config, setConfig] = useState<AppLockState>({
    lock_enabled: false,
    lock_method: "biometric_or_pin",
    idle_timeout_seconds: 180,
    lock_on_background: true,
    has_pin: false,
  });
  const [isLocked, setIsLocked] = useState(false);
  const [canUseBiometric, setCanUseBiometric] = useState(false);

  // Unlock form state
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [wrongAccountMsg, setWrongAccountMsg] = useState<string | null>(null);

  const lastActiveRef = useRef<number>(Date.now());
  const hiddenAtRef = useRef<number | null>(null);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const inFlightUnlockRef = useRef(false);

  const storageKey = userId ? `${STORAGE_KEY_PREFIX}${userId}` : null;

  const broadcast = useCallback(
    (type: "lock" | "unlock" | "signout") => {
      if (!userId) return;
      try {
        channelRef.current?.postMessage({ type, userId, at: Date.now() });
      } catch {
        // ignore
      }
      try {
        if (type === "signout") {
          window.localStorage.removeItem(`${STORAGE_KEY_PREFIX}${userId}`);
        } else {
          window.localStorage.setItem(
            `${STORAGE_KEY_PREFIX}${userId}`,
            JSON.stringify({ isLocked: type === "lock", at: Date.now() })
          );
        }
      } catch {
        // ignore storage restrictions
      }
    },
    [userId]
  );

  const lockNow = useCallback(() => {
    if (!config.lock_enabled || !userId) return;
    setIsLocked(true);
    setPin("");
    setErrorMsg(null);
    setWrongAccountMsg(null);
    broadcast("lock");
  }, [broadcast, config.lock_enabled, userId]);

  const clearLockStateForSignOut = useCallback(() => {
    setIsLocked(false);
    setPin("");
    setErrorMsg(null);
    setWrongAccountMsg(null);
    broadcast("signout");
  }, [broadcast]);

  // Apply `inert` to background DOM while locked so tab/clicks cannot reach behind overlay
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el) return;
    if (isLocked) {
      el.setAttribute("inert", "");
    } else {
      el.removeAttribute("inert");
    }
  }, [isLocked]);

  // Detect biometric support once
  useEffect(() => {
    void detectPasskeySupport().then((info) => {
      setCanUseBiometric(Boolean(info.supported && info.platformAuthenticatorAvailable));
    });
  }, []);

  // Load per-user lock config
  useEffect(() => {
    if (sessionLoading || !userId) {
      setIsLocked(false);
      setConfig((prev) => ({ ...prev, lock_enabled: false }));
      return;
    }

    let active = true;
    fetch("/api/auth/app-lock", { cache: "no-store" })
      .then(async (res) => (res.ok ? ((await res.json()) as AppLockState) : null))
      .then((d) => {
        if (!active || !d) return;
        setConfig(d);
        if (d.lock_enabled && storageKey) {
          try {
            const raw = window.localStorage.getItem(storageKey);
            if (raw) {
              const parsed = JSON.parse(raw) as { isLocked?: boolean };
              if (parsed.isLocked) setIsLocked(true);
            }
          } catch {
            // ignore
          }
        } else {
          setIsLocked(false);
        }
      })
      .catch(() => {});

    const onSettingsUpdated = (e: Event) => {
      const detail = (e as CustomEvent<AppLockState>).detail;
      if (detail) {
        setConfig(detail);
        if (!detail.lock_enabled) {
          setIsLocked(false);
          broadcast("unlock");
        }
      }
    };
    window.addEventListener("varnam:app-lock-updated", onSettingsUpdated);
    return () => {
      active = false;
      window.removeEventListener("varnam:app-lock-updated", onSettingsUpdated);
    };
  }, [broadcast, sessionLoading, storageKey, userId]);

  // Cross-tab BroadcastChannel + storage fallback
  useEffect(() => {
    if (!userId) return;
    let bc: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== "undefined") {
      try {
        bc = new BroadcastChannel(CHANNEL_NAME);
        channelRef.current = bc;
        bc.onmessage = (ev: MessageEvent<{ type?: string; userId?: string }>) => {
          if (ev.data?.userId !== userId) return;
          if (ev.data.type === "lock") {
            setIsLocked(true);
            setPin("");
            setErrorMsg(null);
          } else if (ev.data.type === "unlock") {
            setIsLocked(false);
            setPin("");
            setErrorMsg(null);
            lastActiveRef.current = Date.now();
            hiddenAtRef.current = null;
          } else if (ev.data.type === "signout") {
            setIsLocked(false);
            router.replace("/login");
          }
        };
      } catch {
        bc = null;
      }
    }

    const onStorage = (ev: StorageEvent) => {
      if (ev.key !== `${STORAGE_KEY_PREFIX}${userId}`) return;
      if (!ev.newValue) {
        setIsLocked(false);
        return;
      }
      try {
        const parsed = JSON.parse(ev.newValue) as { isLocked?: boolean };
        setIsLocked(Boolean(parsed.isLocked));
      } catch {
        // ignore
      }
    };
    window.addEventListener("storage", onStorage);

    return () => {
      bc?.close();
      channelRef.current = null;
      window.removeEventListener("storage", onStorage);
    };
  }, [router, userId]);

  // Idle timer & visibilitychange / focus wall-clock check (immune to mobile sleep suspension)
  useEffect(() => {
    if (!config.lock_enabled || !userId || isUpdatingCredentials) return;

    lastActiveRef.current = Date.now();
    let lastTouchWrite = 0;

    const bumpActivity = () => {
      const now = Date.now();
      if (now - lastTouchWrite < 1000) return;
      lastTouchWrite = now;
      lastActiveRef.current = now;
    };

    const checkLock = () => {
      const now = Date.now();
      if (
        shouldTriggerAppLock({
          lockEnabled: config.lock_enabled,
          isLocked,
          lastActiveAt: lastActiveRef.current,
          hiddenAt: hiddenAtRef.current,
          now,
          idleTimeoutMs: config.idle_timeout_seconds * 1000,
          lockOnBackground: config.lock_on_background,
          backgroundGraceMs: DEFAULT_BACKGROUND_GRACE_MS,
        })
      ) {
        setIsLocked(true);
        setPin("");
        setErrorMsg(null);
        setWrongAccountMsg(null);
        broadcast("lock");
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenAtRef.current = Date.now();
      } else {
        checkLock();
        hiddenAtRef.current = null;
      }
    };

    const onFocus = () => {
      checkLock();
      hiddenAtRef.current = null;
    };

    const interval = window.setInterval(checkLock, 5000);
    window.addEventListener("pointerdown", bumpActivity, { passive: true });
    window.addEventListener("keydown", bumpActivity, { passive: true });
    window.addEventListener("touchstart", bumpActivity, { passive: true });
    window.addEventListener("scroll", bumpActivity, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener("pointerdown", bumpActivity);
      window.removeEventListener("keydown", bumpActivity);
      window.removeEventListener("touchstart", bumpActivity);
      window.removeEventListener("scroll", bumpActivity);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
    };
  }, [broadcast, config.idle_timeout_seconds, config.lock_enabled, config.lock_on_background, isLocked, isUpdatingCredentials, userId]);

  const handleForceSignOut = useCallback(
    async (reason?: string) => {
      clearLockStateForSignOut();
      try {
        await createClient().auth.signOut();
      } catch {
        // ignore
      }
      router.replace(reason ? `/login?reason=${encodeURIComponent(reason)}` : "/login");
      router.refresh();
    },
    [clearLockStateForSignOut, router]
  );

  const handleBiometricUnlock = useCallback(async () => {
    if (inFlightUnlockRef.current || !userId) return;
    inFlightUnlockRef.current = true;
    setBusy(true);
    setErrorMsg(null);
    setWrongAccountMsg(null);
    try {
      const supabase = createClient();
      const { data, error } = await supabase.auth.signInWithPasskey();
      if (error || !data?.user) {
        setErrorMsg(mapPasskeyErrorMessage(error));
        return;
      }
      // Critical multi-account guard: ensure unlocked passkey belongs to the signed-in user
      if (data.user.id !== userId) {
        setWrongAccountMsg(
          `That passkey belongs to ${data.user.email || "another account"}. Unlock with ${
            user?.email || "the signed-in account"
          } or sign out to switch.`
        );
        return;
      }
      setIsLocked(false);
      setPin("");
      lastActiveRef.current = Date.now();
      hiddenAtRef.current = null;
      broadcast("unlock");
    } catch (err) {
      setErrorMsg(mapPasskeyErrorMessage(err));
    } finally {
      setBusy(false);
      inFlightUnlockRef.current = false;
    }
  }, [broadcast, user?.email, userId]);

  const submitPin = useCallback(
    async (candidate: string) => {
      if (inFlightUnlockRef.current || candidate.length !== 4) return;
      inFlightUnlockRef.current = true;
      setBusy(true);
      setErrorMsg(null);
      setWrongAccountMsg(null);
      try {
        const res = await fetch("/api/auth/app-lock/verify-pin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pin: candidate }),
        });
        const json = (await res.json().catch(() => null)) as {
          unlocked?: boolean;
          message?: string;
          force_signout?: boolean;
        } | null;

        if (json?.force_signout || res.status === 429) {
          await handleForceSignOut("app_lock");
          return;
        }
        if (!res.ok || !json?.unlocked) {
          setPin("");
          setErrorMsg(json?.message || "Incorrect PIN.");
          return;
        }
        setIsLocked(false);
        setPin("");
        lastActiveRef.current = Date.now();
        hiddenAtRef.current = null;
        broadcast("unlock");
      } catch {
        setPin("");
        setErrorMsg("Network error. Please try again.");
      } finally {
        setBusy(false);
        inFlightUnlockRef.current = false;
      }
    },
    [broadcast, handleForceSignOut]
  );

  // Desktop keyboard digits while locked
  useEffect(() => {
    if (!isLocked) return;
    if (config.lock_method === "biometric") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key >= "0" && e.key <= "9") {
        setPin((prev) => {
          if (prev.length >= 4) return prev;
          const next = prev + e.key;
          if (next.length === 4) void submitPin(next);
          return next;
        });
      } else if (e.key === "Backspace") {
        setPin((prev) => prev.slice(0, -1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [config.lock_method, isLocked, submitPin]);

  const showPinPad =
    config.has_pin && (config.lock_method === "pin" || config.lock_method === "biometric_or_pin");
  const showBioBtn =
    canUseBiometric &&
    (config.lock_method === "biometric" || config.lock_method === "biometric_or_pin");

  const effectiveLocked = isLocked && !isUpdatingCredentials;

  return (
    <AppLockContext.Provider
      value={{
        lockEnabled: config.lock_enabled,
        isLocked: effectiveLocked,
        lockNow,
        clearLockStateForSignOut,
      }}
    >
      {/* Never unmount children so live carts / intake forms survive lock & unlock */}
      <div
        ref={wrapperRef}
        className={effectiveLocked ? "invisible pointer-events-none select-none" : undefined}
        aria-hidden={effectiveLocked || undefined}
      >
        {children}
      </div>

      {effectiveLocked && (
        <div
          className="no-print fixed inset-0 z-[100] flex h-[100dvh] flex-col items-center justify-center overflow-y-auto bg-[#1C1917] px-5 py-8 text-white"
          role="dialog"
          aria-modal="true"
          aria-label="App locked"
        >
          <div className="flex w-full max-w-xs flex-col items-center space-y-5 text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-3xl bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/30">
              <Lock className="h-8 w-8" />
            </div>

            <div>
              <h2 className="font-serif text-2xl font-bold">Varnam Locked</h2>
              <p className="mt-1 truncate text-xs text-white/70">
                {user?.email || "Authenticated Staff"}
              </p>
            </div>

            {wrongAccountMsg && (
              <div className="flex items-start gap-2 rounded-2xl border border-amber-400/40 bg-amber-500/15 px-3.5 py-2.5 text-left text-xs text-amber-100">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                <span>{wrongAccountMsg}</span>
              </div>
            )}

            {errorMsg && (
              <div className="rounded-xl border border-rose-400/40 bg-rose-500/15 px-3.5 py-2 text-xs text-rose-200">
                {errorMsg}
              </div>
            )}

            {showBioBtn && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleBiometricUnlock()}
                className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-amber-500 px-5 text-sm font-bold text-[#1C1917] shadow-lg transition hover:bg-amber-400 disabled:opacity-60"
              >
                {busy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Fingerprint className="h-5 w-5" />
                )}
                Unlock with Fingerprint / Screen Lock
              </button>
            )}

            {showPinPad && (
              <div className="w-full space-y-4">
                <div className="flex items-center justify-center gap-3.5 py-1">
                  {[0, 1, 2, 3].map((i) => (
                    <span
                      key={i}
                      className={`h-3.5 w-3.5 rounded-full border transition ${
                        i < pin.length
                          ? "border-amber-300 bg-amber-300"
                          : "border-white/40 bg-transparent"
                      }`}
                    />
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  {["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "del"].map((k) => {
                    if (k === "") return <div key="empty" />;
                    if (k === "del") {
                      return (
                        <button
                          key="del"
                          type="button"
                          disabled={busy || pin.length === 0}
                          onClick={() => setPin((prev) => prev.slice(0, -1))}
                          aria-label="Delete digit"
                          className="flex min-h-[54px] items-center justify-center rounded-2xl bg-white/10 text-white transition hover:bg-white/20 disabled:opacity-40"
                        >
                          <Delete className="h-5 w-5" />
                        </button>
                      );
                    }
                    return (
                      <button
                        key={k}
                        type="button"
                        disabled={busy || pin.length >= 4}
                        onClick={() => {
                          const next = pin + k;
                          setPin(next);
                          if (next.length === 4) void submitPin(next);
                        }}
                        className="flex min-h-[54px] items-center justify-center rounded-2xl bg-white/10 font-mono text-xl font-bold text-white transition hover:bg-white/20 disabled:opacity-50"
                      >
                        {k}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleForceSignOut()}
              className="mt-2 inline-flex min-h-[44px] items-center gap-1.5 text-xs font-medium text-white/75 underline underline-offset-4 hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
              Forgot PIN? Sign out &amp; log in with password
            </button>
          </div>
        </div>
      )}
    </AppLockContext.Provider>
  );
}
