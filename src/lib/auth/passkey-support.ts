export interface PasskeySupportInfo {
  supported: boolean;
  platformAuthenticatorAvailable: boolean;
  isInAppBrowser: boolean;
  reason: string | null;
}

const IN_APP_BROWSER_RE =
  /\b(WhatsApp|Instagram|FBAN|FBAV|FB_IAB|Line|MicroMessenger|Twitter|Snapchat|TikTok|BytedanceWebview|wv)\b|; wv\)/i;

/**
 * Pure UA check for embedded in-app WebViews where WebAuthn frequently fails.
 */
export function detectInAppBrowser(userAgent: string): boolean {
  return IN_APP_BROWSER_RE.test(userAgent || "");
}

/**
 * Detects browser WebAuthn / Passkey capability and platform biometric availability.
 */
export async function detectPasskeySupport(): Promise<PasskeySupportInfo> {
  if (typeof window === "undefined") {
    return {
      supported: false,
      platformAuthenticatorAvailable: false,
      isInAppBrowser: false,
      reason: "Passkeys are only available in a browser.",
    };
  }

  const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
  const isInApp = detectInAppBrowser(ua);
  if (isInApp) {
    return {
      supported: false,
      platformAuthenticatorAvailable: false,
      isInAppBrowser: true,
      reason: "Open in Chrome or Safari to use Fingerprint / Screen Lock.",
    };
  }

  const hasWebAuthn =
    typeof window.PublicKeyCredential !== "undefined" &&
    typeof navigator !== "undefined" &&
    typeof navigator.credentials !== "undefined" &&
    typeof navigator.credentials.get === "function";

  if (!hasWebAuthn) {
    return {
      supported: false,
      platformAuthenticatorAvailable: false,
      isInAppBrowser: false,
      reason: "This browser does not support Fingerprint / Screen Lock passkeys.",
    };
  }

  let platformAvailable = false;
  try {
    if (typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === "function") {
      platformAvailable =
        await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    }
  } catch {
    platformAvailable = false;
  }

  return {
    supported: true,
    platformAuthenticatorAvailable: platformAvailable,
    isInAppBrowser: false,
    reason: platformAvailable
      ? null
      : "No built-in fingerprint, Face ID, or screen lock authenticator was detected on this device.",
  };
}

/**
 * Returns a calm, friendly default device name for passkey enrollment.
 */
export function suggestPasskeyDeviceName(userAgent?: string): string {
  const ua =
    userAgent ?? (typeof navigator !== "undefined" ? navigator.userAgent || "" : "");
  const isAndroid = /Android/i.test(ua);
  const isIPhone = /iPhone/i.test(ua);
  const isIPad = /iPad/i.test(ua);
  const isMac = /Macintosh|Mac OS X/i.test(ua);
  const isWin = /Windows/i.test(ua);
  const isChrome = /Chrome|CriOS/i.test(ua) && !/Edg/i.test(ua);
  const isSafari = /Safari/i.test(ua) && !/Chrome|CriOS|Edg/i.test(ua);
  const isEdge = /Edg/i.test(ua);
  const isFirefox = /Firefox|FxiOS/i.test(ua);

  const os = isIPhone
    ? "iPhone"
    : isIPad
    ? "iPad"
    : isAndroid
    ? "Android"
    : isMac
    ? "MacBook"
    : isWin
    ? "Windows"
    : "Device";

  const browser = isEdge
    ? "Edge"
    : isChrome
    ? "Chrome"
    : isSafari
    ? "Safari"
    : isFirefox
    ? "Firefox"
    : "";

  return [os, browser].filter(Boolean).join(" ").trim() || "Personal Device";
}

/**
 * Maps WebAuthn and Supabase Auth Passkey errors to calm, human-readable messages.
 */
export function mapPasskeyErrorMessage(err: unknown): string {
  const name =
    err && typeof err === "object" && "name" in err
      ? String((err as { name?: unknown }).name || "")
      : "";
  const code =
    err && typeof err === "object" && "code" in err
      ? String((err as { code?: unknown }).code || "")
      : "";
  const msg =
    err && typeof err === "object" && "message" in err
      ? String((err as { message?: unknown }).message || "")
      : typeof err === "string"
      ? err
      : "";

  const hay = `${name} ${code} ${msg}`.toLowerCase();

  if (hay.includes("invalidstateerror") || hay.includes("already registered") || hay.includes("already exists")) {
    return "This device already has a passkey saved for your account.";
  }
  if (hay.includes("error_ceremony_aborted") || hay.includes("aborterror") || hay.includes("aborted")) {
    return "Screen lock prompt was cancelled. Tap again when you are ready.";
  }
  if (hay.includes("notallowederror") || hay.includes("timed out") || hay.includes("user cancelled")) {
    return "Verification was cancelled or timed out. You can try again or use your password.";
  }
  if (hay.includes("webauthn_challenge_expired") || hay.includes("challenge expired") || hay.includes("challenge_expired")) {
    return "Your sign-in prompt expired. Please tap again to retry.";
  }
  if (hay.includes("securityerror") || hay.includes("rp id") || hay.includes("origin") || hay.includes("relying party")) {
    return "Passkeys are not configured for this domain yet. Please sign in with email and password.";
  }
  if (hay.includes("disabled") || hay.includes("not enabled") || hay.includes("passkey_disabled")) {
    return "Passkey sign-in is not enabled yet. Please sign in with email and password.";
  }
  if (hay.includes("no passkey") || hay.includes("credential not found")) {
    return "No saved passkey was found for this account on this device. Sign in with your password first.";
  }

  return "Could not complete Fingerprint / Screen Lock verification. Please try again or use your password.";
}
