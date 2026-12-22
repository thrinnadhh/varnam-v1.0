import { NextResponse } from "next/server";
import { buildAuthMePayload, requireStaffAccess } from "@/lib/auth-guard";

/**
 * GET /api/auth/me
 * Returns the authenticated staff member's authoritative role, branch, permissions,
 * and defaultHome straight from the server (Redis fail-open cache -> Supabase DB).
 */
export async function GET(req: Request) {
  const guard = await requireStaffAccess(req);
  if (!guard.ok) return guard.response;

  return NextResponse.json(buildAuthMePayload(guard.access), {
    headers: { "Cache-Control": "private, no-store" },
  });
}
