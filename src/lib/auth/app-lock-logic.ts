export interface AppLockTriggerParams {
  lockEnabled: boolean;
  isLocked: boolean;
  lastActiveAt: number;
  hiddenAt: number | null;
  now: number;
  idleTimeoutMs: number;
  lockOnBackground: boolean;
  backgroundGraceMs?: number;
}

export const DEFAULT_BACKGROUND_GRACE_MS = 15_000;

/**
 * Pure wall-clock decision helper for PhonePe-style idle / background app lock.
 * Safe against mobile sleep/suspend because it compares wall-clock timestamps.
 */
export function shouldTriggerAppLock(params: AppLockTriggerParams): boolean {
  if (!params.lockEnabled || params.isLocked) return false;

  const graceMs = params.backgroundGraceMs ?? DEFAULT_BACKGROUND_GRACE_MS;

  if (params.lockOnBackground && params.hiddenAt !== null) {
    if (params.now - params.hiddenAt >= graceMs) {
      return true;
    }
  }

  if (params.idleTimeoutMs > 0 && params.now - params.lastActiveAt >= params.idleTimeoutMs) {
    return true;
  }

  return false;
}
