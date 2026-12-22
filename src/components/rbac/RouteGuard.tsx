"use client";

import { useEffect, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  getDefaultHomeRoute,
  hasAnyPermission,
  hasPermission,
  type Permission,
} from "@/lib/rbac/permissions";
import { useStaffSession } from "@/hooks/useStaffSession";

interface RouteGuardProps {
  requiredPermission: Permission | readonly Permission[];
  children: ReactNode;
}

/**
 * Route-level RBAC guard.
 * Redirects unauthorized users immediately to `DEFAULT_HOME_BY_ROLE[role]`
 * without flashing restricted content.
 */
export function RouteGuard({ requiredPermission, children }: RouteGuardProps) {
  const router = useRouter();
  const { role, loading } = useStaffSession();

  const allowed =
    role !== null &&
    (Array.isArray(requiredPermission)
      ? hasAnyPermission(role, requiredPermission)
      : hasPermission(role, requiredPermission as Permission));

  useEffect(() => {
    if (loading) return;
    if (!role) {
      router.replace("/login");
      return;
    }
    if (!allowed) {
      router.replace(getDefaultHomeRoute(role));
    }
  }, [allowed, loading, role, router]);

  if (loading || !allowed) {
    return null;
  }

  return <>{children}</>;
}
