"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Fingerprint,
  KeyRound,
  Loader2,
  Pencil,
  ShieldCheck,
  Trash2,
  X,
  Check,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  detectPasskeySupport,
  mapPasskeyErrorMessage,
  suggestPasskeyDeviceName,
  type PasskeySupportInfo,
} from "@/lib/auth/passkey-support";
import { extractApiError } from "@/lib/api/client";
import { useToast } from "@/components/layout/ToastProvider";

interface PasskeyItem {
  id: string;
  friendly_name?: string;
  created_at: string;
  last_used_at?: string;
}

interface AppLockConfig {
  lock_enabled: boolean;
  lock_method: "biometric" | "pin" | "biometric_or_pin";
  idle_timeout_seconds: number;
  lock_on_background: boolean;
  has_pin: boolean;
}

interface ScreenLockSettingsCardProps {
  onConfigChange?: (cfg: AppLockConfig) => void;
}

const TIMEOUT_OPTIONS = [
  { value: 60, label: "1 min" },
  { value: 180, label: "3 min (Default)" },
  { value: 300, label: "5 min" },
  { value: 600, label: "10 min" },
  { value: 900, label: "15 min" },
] as const;

export function ScreenLockSettingsCard({ onConfigChange }: ScreenLockSettingsCardProps) {
  const { pushToast } = useToast();
  const [support, setSupport] = useState<PasskeySupportInfo | null>(null);
  const [passkeys, setPasskeys] = useState<PasskeyItem[]>([]);
  const [loadingPasskeys, setLoadingPasskeys] = useState(true);
  const [enrolling, setEnrolling] = useState(false);
  const [passkeyErr, setPasskeyErr] = useState<string | null>(null);

  // Rename state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");

  // App Lock state
  const [config, setConfig] = useState<AppLockConfig>({
    lock_enabled: false,
    lock_method: "biometric_or_pin",
    idle_timeout_seconds: 180,
    lock_on_background: true,
    has_pin: false,
  });
  const [loadingLock, setLoadingLock] = useState(true);
  const [savingLock, setSavingLock] = useState(false);
  const [lockErr, setLockErr] = useState<string | null>(null);

  // PIN modal
  const [pinModalMode, setPinModalMode] = useState<"set" | "change" | "disable" | null>(null);
  const [currentPin, setCurrentPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [pinModalErr, setPinModalErr] = useState<string | null>(null);

  const loadPasskeys = useCallback(async () => {
    setLoadingPasskeys(true);
    try {
      const supabase = createClient();
      const { data, error } = await supabase.auth.passkey.list();
      if (!error && Array.isArray(data)) {
        setPasskeys(data as PasskeyItem[]);
      }
    } catch {
      // passkeys may not be enabled in Supabase dashboard yet
    } finally {
      setLoadingPasskeys(false);
    }
  }, []);

  const loadAppLock = useCallback(async () => {
    setLoadingLock(true);
    try {
      const res = await fetch("/api/auth/app-lock", { cache: "no-store" });
      if (res.ok) {
        const json = (await res.json()) as AppLockConfig;
        setConfig(json);
        onConfigChange?.(json);
      }
    } catch {
      // ignore
    } finally {
      setLoadingLock(false);
    }
  }, [onConfigChange]);

  useEffect(() => {
    void detectPasskeySupport().then(setSupport);
    void loadPasskeys();
    void loadAppLock();
  }, [loadPasskeys, loadAppLock]);

  async function handleEnrollPasskey() {
    setPasskeyErr(null);
    setEnrolling(true);
    try {
      const supabase = createClient();
      const { data, error } = await supabase.auth.registerPasskey();
      if (error || !data) {
        setPasskeyErr(mapPasskeyErrorMessage(error));
        return;
      }

      const defaultName = suggestPasskeyDeviceName();
      if (data.id) {
        await supabase.auth.passkey
          .update({ passkeyId: data.id, friendlyName: defaultName })
          .catch(() => {});
      }

      pushToast(`Saved passkey for ${defaultName}`);
      await loadPasskeys();
    } catch (err) {
      setPasskeyErr(mapPasskeyErrorMessage(err));
    } finally {
      setEnrolling(false);
    }
  }

  async function handleRenamePasskey(id: string) {
    const trimmed = editName.trim();
    if (!trimmed) return;
    const supabase = createClient();
    const { error } = await supabase.auth.passkey.update({
      passkeyId: id,
      friendlyName: trimmed.slice(0, 120),
    });
    if (error) {
      setPasskeyErr(mapPasskeyErrorMessage(error));
      return;
    }
    setEditingId(null);
    pushToast("Device name updated");
    await loadPasskeys();
  }

  async function handleDeletePasskey(id: string) {
    const supabase = createClient();
    const { error } = await supabase.auth.passkey.delete({ passkeyId: id });
    if (error) {
      setPasskeyErr(mapPasskeyErrorMessage(error));
      return;
    }
    pushToast("Passkey removed");
    await loadPasskeys();
  }

  async function patchAppLock(body: Record<string, unknown>): Promise<boolean> {
    setLockErr(null);
    setSavingLock(true);
    try {
      const res = await fetch("/api/auth/app-lock", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        const msg = extractApiError(json, "Could not update app lock settings.").message;
        setLockErr(msg);
        setPinModalErr(msg);
        return false;
      }
      const next = json as AppLockConfig;
      setConfig(next);
      onConfigChange?.(next);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("varnam:app-lock-updated", { detail: next }));
      }
      return true;
    } catch {
      setLockErr("Network error while saving app lock settings.");
      return false;
    } finally {
      setSavingLock(false);
    }
  }

  function handleToggleLockEnabled() {
    if (config.lock_enabled) {
      if (config.has_pin) {
        setCurrentPin("");
        setPinModalErr(null);
        setPinModalMode("disable");
      } else {
        void patchAppLock({ lock_enabled: false }).then((ok) => {
          if (ok) pushToast("App Lock disabled");
        });
      }
      return;
    }

    const needsPin = config.lock_method === "pin" || config.lock_method === "biometric_or_pin";
    if (needsPin && !config.has_pin) {
      setCurrentPin("");
      setNewPin("");
      setConfirmPin("");
      setPinModalErr(null);
      setPinModalMode("set");
      return;
    }

    void patchAppLock({ lock_enabled: true }).then((ok) => {
      if (ok) pushToast("PhonePe-style App Lock enabled");
    });
  }

  async function handlePinModalSubmit(e: React.FormEvent) {
    e.preventDefault();
    setPinModalErr(null);

    if (pinModalMode === "disable") {
      const ok = await patchAppLock({ lock_enabled: false });
      if (ok) {
        setPinModalMode(null);
        pushToast("App Lock disabled");
      }
      return;
    }

    if (!/^\d{4}$/.test(newPin)) {
      setPinModalErr("PIN must be exactly 4 digits.");
      return;
    }
    if (newPin !== confirmPin) {
      setPinModalErr("PINs do not match.");
      return;
    }

    const payload: Record<string, unknown> = { new_pin: newPin };
    if (pinModalMode === "set") payload.lock_enabled = true;

    const ok = await patchAppLock(payload);
    if (ok) {
      setPinModalMode(null);
      pushToast(pinModalMode === "set" ? "App Lock enabled with 4-digit PIN" : "App Lock PIN updated");
    }
  }

  return (
    <section className="space-y-5 rounded-3xl border border-[#E6DDD0] bg-white p-5 sm:p-6">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-amber-50 text-[#B45309]">
          <ShieldCheck className="h-5 w-5" />
        </div>
        <div>
          <h2 className="font-serif text-lg font-bold text-[#1C1917]">
            Screen Lock &amp; Biometrics
          </h2>
          <p className="text-xs text-[#78716C]">
            Personal device settings for fast Fingerprint / Face ID sign-in and PhonePe-style App Lock.
          </p>
        </div>
      </div>

      {/* Shared Device Warning */}
      <div className="flex items-start gap-2.5 rounded-2xl border border-amber-300 bg-[#FFFBEB] px-3.5 py-3 text-xs text-amber-950">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
        <p>
          <strong>Personal devices only:</strong> Only enable Fingerprint / Screen Lock on your personal
          phone or laptop — do <strong>not</strong> enable it on a shared billing counter tablet.
        </p>
      </div>

      {/* Passkeys Block */}
      <div className="space-y-3 rounded-2xl border border-[#E6DDD0] bg-[#FAF7F2] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Fingerprint className="h-4 w-4 text-[#1C1917]" />
            <h3 className="text-sm font-bold text-[#1C1917]">Fingerprint / Face ID Passkeys</h3>
          </div>
          {support?.supported && support?.platformAuthenticatorAvailable ? (
            <button
              type="button"
              onClick={() => void handleEnrollPasskey()}
              disabled={enrolling}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#1C1917] px-4 text-xs font-bold text-white disabled:opacity-60"
            >
              {enrolling ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Fingerprint className="h-4 w-4 text-amber-300" />}
              + Enable on This Device
            </button>
          ) : (
            <span className="text-[11px] font-medium text-[#78716C]">
              {support?.reason || "Checking device support..."}
            </span>
          )}
        </div>

        {passkeyErr && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {passkeyErr}
          </div>
        )}

        {loadingPasskeys ? (
          <p className="flex items-center gap-2 py-2 text-xs text-[#78716C]">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading saved devices...
          </p>
        ) : passkeys.length === 0 ? (
          <p className="text-xs text-[#78716C]">
            No passkeys registered yet. Add your personal phone to sign in with 1 tap.
          </p>
        ) : (
          <div className="divide-y divide-[#E6DDD0] rounded-xl border border-[#E6DDD0] bg-white">
            {passkeys.map((pk) => (
              <div key={pk.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                {editingId === pk.id ? (
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <input
                      type="text"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="min-h-[40px] min-w-0 flex-1 rounded-lg border border-[#E6DDD0] px-2.5 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => void handleRenamePasskey(pk.id)}
                      aria-label="Save device name"
                      className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-600 text-white"
                    >
                      <Check className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      aria-label="Cancel rename"
                      className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#E6DDD0]"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-[#1C1917]">
                        {pk.friendly_name || "Saved Device"}
                      </p>
                      <p className="text-[11px] text-[#78716C]">
                        Added {new Date(pk.created_at).toLocaleDateString("en-IN")}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(pk.id);
                          setEditName(pk.friendly_name || "");
                        }}
                        aria-label="Rename passkey"
                        className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#E6DDD0] text-[#78716C] hover:text-[#1C1917]"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeletePasskey(pk.id)}
                        aria-label="Remove passkey"
                        className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* PhonePe-style App Lock Block */}
      <div className="space-y-4 rounded-2xl border border-[#E6DDD0] bg-[#FAF7F2] p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[#1C1917]" />
            <div>
              <h3 className="text-sm font-bold text-[#1C1917]">
                Lock App Automatically (PhonePe Style)
              </h3>
              <p className="text-[11px] text-[#78716C]">
                Protects your open cart &amp; dashboards when idle without losing your work.
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={config.lock_enabled}
            disabled={loadingLock || savingLock}
            onClick={handleToggleLockEnabled}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition ${
              config.lock_enabled ? "bg-[#1C1917]" : "bg-[#D6CEC2]"
            }`}
          >
            <span
              className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                config.lock_enabled ? "translate-x-6" : "translate-x-1"
              }`}
            />
          </button>
        </div>

        {lockErr && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {lockErr}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="text-xs font-semibold text-[#1C1917]">Unlock Method</label>
            <select
              value={config.lock_method}
              disabled={savingLock}
              onChange={(e) =>
                void patchAppLock({
                  lock_method: e.target.value as AppLockConfig["lock_method"],
                })
              }
              className="mt-1 min-h-[44px] w-full rounded-xl border border-[#E6DDD0] bg-white px-3 text-xs font-medium"
            >
              <option value="biometric_or_pin">Fingerprint / Screen Lock + 4-Digit PIN</option>
              <option value="biometric">Fingerprint / Screen Lock Only</option>
              <option value="pin">4-Digit PIN Only</option>
            </select>
          </div>

          <div>
            <label className="text-xs font-semibold text-[#1C1917]">Idle Auto-Lock Timeout</label>
            <select
              value={config.idle_timeout_seconds}
              disabled={savingLock}
              onChange={(e) =>
                void patchAppLock({
                  idle_timeout_seconds: Number(e.target.value),
                })
              }
              className="mt-1 min-h-[44px] w-full rounded-xl border border-[#E6DDD0] bg-white px-3 text-xs font-medium"
            >
              {TIMEOUT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <label className="flex items-start justify-between gap-3 rounded-xl border border-[#E6DDD0] bg-white p-3 text-xs">
          <div>
            <p className="font-semibold text-[#1C1917]">Lock when switching apps (&gt;15s away)</p>
            <p className="mt-0.5 text-[11px] text-[#78716C]">
              Includes a 15-second grace period so quick WhatsApp bill sends or UPI checks stay unlocked.
            </p>
          </div>
          <input
            type="checkbox"
            checked={config.lock_on_background}
            disabled={savingLock}
            onChange={(e) => void patchAppLock({ lock_on_background: e.target.checked })}
            className="mt-0.5 h-5 w-5 shrink-0 accent-[#1C1917]"
          />
        </label>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="text-xs text-[#78716C]">
            4-Digit Fallback PIN:{" "}
            <strong className="text-[#1C1917]">{config.has_pin ? "Configured" : "Not set"}</strong>
            <span className="ml-1 text-[11px]">(separate from Shop Override PIN)</span>
          </span>
          <button
            type="button"
            onClick={() => {
              setCurrentPin("");
              setNewPin("");
              setConfirmPin("");
              setPinModalErr(null);
              setPinModalMode(config.has_pin ? "change" : "set");
            }}
            className="inline-flex min-h-[44px] items-center rounded-xl border border-[#E6DDD0] bg-white px-4 text-xs font-bold text-[#1C1917] hover:bg-neutral-50"
          >
            {config.has_pin ? "Change App Lock PIN" : "Set 4-Digit PIN"}
          </button>
        </div>
      </div>

      {/* PIN Setup / Change / Disable Modal */}
      {pinModalMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3 sm:p-4 backdrop-blur-xs">
          <form
            onSubmit={handlePinModalSubmit}
            className="flex max-h-[90dvh] w-full max-w-sm flex-col overflow-hidden rounded-3xl border border-[#E6DDD0] bg-white text-xs shadow-2xl"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-[#F3EDE4] px-5 py-3.5">
              <h3 className="font-serif text-lg font-bold text-[#1C1917]">
                {pinModalMode === "disable"
                  ? "Disable App Lock"
                  : pinModalMode === "change"
                  ? "Change 4-Digit PIN"
                  : "Set 4-Digit App Lock PIN"}
              </h3>
              <button
                type="button"
                onClick={() => setPinModalMode(null)}
                aria-label="Close PIN modal"
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl hover:bg-[#FAF7F2]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-3 px-5 py-4">
              {pinModalErr && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700">
                  {pinModalErr}
                </div>
              )}
              {(pinModalMode === "change" || pinModalMode === "disable") && (
                <div className="space-y-2 rounded-xl border border-[#E6DDD0] bg-[#FAF7F2] p-3">
                  <p className="text-[11px] text-[#57534E]">
                    Verify with your device Fingerprint / Screen Lock, or set a new PIN / password below.
                  </p>
                  {support?.supported && support?.platformAuthenticatorAvailable && (
                    <button
                      type="button"
                      disabled={savingLock}
                      onClick={async () => {
                        setPinModalErr(null);
                        try {
                          const { error } = await createClient().auth.signInWithPasskey();
                          if (error) {
                            setPinModalErr(mapPasskeyErrorMessage(error));
                            return;
                          }
                          pushToast("Verified with Fingerprint / Screen Lock");
                        } catch (err) {
                          setPinModalErr(mapPasskeyErrorMessage(err));
                        }
                      }}
                      className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#1C1917] text-xs font-bold text-white"
                    >
                      <Fingerprint className="h-4 w-4 text-amber-300" />
                      Verify with Fingerprint / Screen Lock
                    </button>
                  )}
                  <a
                    href="/change-password"
                    className="inline-flex min-h-[40px] w-full items-center justify-center rounded-xl border border-[#E6DDD0] bg-white text-xs font-semibold text-[#1C1917] hover:bg-neutral-50"
                  >
                    Create New Password
                  </a>
                </div>
              )}
              {pinModalMode !== "disable" && (
                <>
                  <label className="block space-y-1">
                    <span className="font-semibold">New 4-Digit PIN</span>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      value={newPin}
                      onChange={(e) => setNewPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                      placeholder="••••"
                      className="min-h-[44px] w-full rounded-xl border border-[#E6DDD0] px-3 text-center font-mono text-lg tracking-[0.5em]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="font-semibold">Confirm 4-Digit PIN</span>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      value={confirmPin}
                      onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
                      placeholder="••••"
                      className="min-h-[44px] w-full rounded-xl border border-[#E6DDD0] px-3 text-center font-mono text-lg tracking-[0.5em]"
                    />
                  </label>
                </>
              )}
            </div>
            <div className="safe-pb shrink-0 border-t border-[#F3EDE4] px-5 py-3">
              <button
                type="submit"
                disabled={savingLock}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#1C1917] font-bold text-white disabled:opacity-50"
              >
                {savingLock && <Loader2 className="h-4 w-4 animate-spin" />}
                {pinModalMode === "disable" ? "Confirm Disable" : "Save PIN"}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
