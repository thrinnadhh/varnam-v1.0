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
    const obj = (payload && typeof payload === "object" ? payload : {}) as {
      error?: string;
      code?: string;
      details?: unknown;
    };
    const defaultMsg =
      res.status === 409
        ? "Conflict: This item or QR tag was already updated. Please refresh."
        : res.status === 403
        ? "You do not have permission to perform this action."
        : res.status === 401
        ? "Session expired. Please sign in again."
        : `Request failed (HTTP ${res.status})`;

    throw new ApiError(obj.error || defaultMsg, res.status, obj.code, obj.details);
  }

  return payload as T;
}
