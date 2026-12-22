import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import type { Permission, StaffRole } from "@/lib/rbac/permissions";
import type { createServerSupabaseClient } from "@/lib/supabase/server";

export interface StaffContext {
  userId: string;
  email: string | null;
  shopId: string;
  branchId: string;
  shopCode: string;
  role: StaffRole;
}

export async function getStaffContext(
  req?: Request,
  requiredPermission?: Permission | readonly Permission[]
): Promise<
  | { ok: true; ctx: StaffContext; supabase: Awaited<ReturnType<typeof createServerSupabaseClient>> }
  | { ok: false; response: NextResponse }
> {
  const effectiveReq = req ?? new Request("https://internal.local/");
  const guard = await requireStaffAccess(effectiveReq, requiredPermission);
  if (!guard.ok) return guard;

  return {
    ok: true,
    supabase: guard.access.supabase,
    ctx: {
      userId: guard.access.user.id,
      email: guard.access.user.email ?? null,
      shopId: guard.access.shopId,
      branchId: guard.access.branchId,
      shopCode: guard.access.shopCode,
      role: guard.access.role,
    },
  };
}
