"use client";

import { createClient } from "@/lib/supabase/client";

export class ApiError extends Error {
  status: number;
  code?: string;
  details?: unknown;

  constructor(message: string, status: number, code?: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const BRANCH_STORAGE_KEY = "varnam_active_branch_id";

export function getSelectedBranchId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(BRANCH_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setSelectedBranchId(branchId: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (branchId) window.sessionStorage.setItem(BRANCH_STORAGE_KEY, branchId);
    else window.sessionStorage.removeItem(BRANCH_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function extractApiError(
  payload: unknown,
  fallback: string
): { message: string; code?: string; details?: unknown } {
  if (!payload || typeof payload !== "object") {
    return {
      message: typeof payload === "string" && payload.trim() ? payload.trim() : fallback,
    };
  }
  const obj = payload as {
    error?: string | { code?: string; message?: string; details?: unknown } | null;
    message?: string;
    code?: string;
    details?: unknown;
  };
  if (typeof obj.error === "string" && obj.error.trim()) {
    return { message: obj.error, code: obj.code, details: obj.details };
  }
  if (obj.error && typeof obj.error === "object") {
    const nested = obj.error as { code?: string; message?: string; details?: unknown };
    return {
      message:
        typeof nested.message === "string" && nested.message.trim()
          ? nested.message
          : typeof obj.message === "string" && obj.message.trim()
          ? obj.message
          : fallback,
      code: typeof nested.code === "string" ? nested.code : obj.code,
      details: nested.details ?? obj.details,
    };
  }
  if (typeof obj.message === "string" && obj.message.trim()) {
    return { message: obj.message, code: obj.code, details: obj.details };
  }
  return { message: fallback, code: obj.code, details: obj.details };
}

/**
 * Centralized typed live API client for all Varnam screens.
 * - Attaches Supabase session `Authorization: Bearer <access_token>` when present
 * - Attaches `x-branch-id` when an Owner selects a specific branch
 * - Handles 401 (redirect /login), 403 (clear error), and 409 (actionable conflict)
 */
export async function apiFetch<T = unknown>(
  path: string,
  init: RequestInit & { skipAuthRedirect?: boolean } = {}
): Promise<T> {
  const { skipAuthRedirect, headers: inputHeaders, ...rest } = init;
  const headers = new Headers(inputHeaders);

  if (!(rest.body instanceof FormData) && rest.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  try {
    const supabase = createClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (session?.access_token && !headers.has("Authorization")) {
      headers.set("Authorization", `Bearer ${session.access_token}`);
    }
  } catch {
    // Cookie-based SSR session still works when browser session lookup isn't available
  }

  const branchId = getSelectedBranchId();
  if (branchId && !headers.has("x-branch-id")) {
    headers.set("x-branch-id", branchId);
  }

  const res = await fetch(path, {
    ...rest,
    headers,
    cache: rest.cache ?? "no-store",
  });

  if (res.status === 401 && !skipAuthRedirect && typeof window !== "undefined") {
    const pathname = window.location.pathname;
    if (pathname !== "/login") {
      window.location.assign(`/login?next=${encodeURIComponent(pathname)}`);
    }
  }

  const contentType = res.headers.get("content-type") || "";
  const isJson = contentType.includes("application/json");
  const payload = isJson ? await res.json().catch(() => null) : await res.text().catch(() => null);

  if (!res.ok) {
    const defaultMsg =
      res.status === 409
        ? "Conflict: This item or QR tag was already updated. Please refresh."
        : res.status === 403
        ? "You do not have permission to perform this action."
        : res.status === 401
        ? "Session expired. Please sign in again."
        : `Request failed (HTTP ${res.status})`;

    const parsedErr = extractApiError(payload, defaultMsg);
    throw new ApiError(parsedErr.message, res.status, parsedErr.code, parsedErr.details);
  }

  return payload as T;
}
