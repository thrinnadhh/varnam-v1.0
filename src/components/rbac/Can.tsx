"use client";

import type { ReactNode } from "react";
import { hasAnyPermission, hasPermission, type Permission } from "@/lib/rbac/permissions";
import { useStaffSession } from "@/hooks/useStaffSession";

interface CanProps {
  perform: Permission | readonly Permission[];
  fallback?: ReactNode;
  children: ReactNode;
}

/**
 * Element-level RBAC gate reading authoritative role from live `/api/auth/me`.
 */
export function Can({ perform, fallback = null, children }: CanProps) {
  const { role } = useStaffSession({ redirectOnUnauth: false });
  const allowed =
    role !== null &&
    (Array.isArray(perform)
      ? hasAnyPermission(role, perform)
      : hasPermission(role, perform as Permission));

  return allowed ? <>{children}</> : <>{fallback}</>;
}
