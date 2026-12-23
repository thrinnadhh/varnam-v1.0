"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  hasAnyPermission,
  hasPermission,
  type Permission,
  type StaffRole,
} from "@/lib/rbac/permissions";

export interface StaffSessionUser {
  userId: string;
  email: string | null;
  name: string;
  shopId: string;
  shopCode: string;
  shopName: string;
  branchId: string;
  role: StaffRole;
  isActive: boolean;
  canApprovePrices?: boolean;
  permissions: Permission[];
  defaultHome: string;
}

export function useStaffSession(options?: { redirectOnUnauth?: boolean }) {
  const router = useRouter();
  const redirectOnUnauth = options?.redirectOnUnauth ?? true;
  const [user, setUser] = useState<StaffSessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/auth/me", { cache: "no-store" });
      if (res.status === 401 || res.status === 403) {
        setUser(null);
        if (redirectOnUnauth) {
          const reason = res.status === 403 ? "revoked" : "expired";
          router.replace(`/login?reason=${reason}`);
        }
        return;
      }
      if (!res.ok) {
        throw new Error("Unable to verify session");
      }
      const data = (await res.json()) as StaffSessionUser;
      setUser(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Session error");
    } finally {
      setLoading(false);
    }
  }, [redirectOnUnauth, router]);

  useEffect(() => {
    void load();
  }, [load]);

  const can = useCallback(
    (perm: Permission) => (user ? hasPermission(user.role, perm) : false),
    [user]
  );

  const canAny = useCallback(
    (perms: readonly Permission[]) => (user ? hasAnyPermission(user.role, perms) : false),
    [user]
  );

  return {
    user,
    role: user?.role ?? null,
    loading,
    error,
    refresh: load,
    can,
    canAny,
    defaultHome: user?.defaultHome ?? "/login",
  };
}
