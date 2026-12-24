import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { mapRpcErrorToHttpStatus } from "@/lib/qr-tokens";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ estimateId: string }> }
) {
  const guard = await requireStaffAccess(req, "billing:checkout");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const { estimateId } = await context.params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(estimateId)) {
    return NextResponse.json({ error: "Invalid estimate ID" }, { status: 400 });
  }

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin.rpc("cancel_estimate_slip", {
    p_shop_id: access.shopId,
    p_branch_id: access.branchId ?? access.shopId,
    p_estimate_id: estimateId,
    p_actor_id: access.user.id,
    p_role: access.role,
  });

  if (error) {
    const rawMsg = error.message || "Failed to cancel estimate";
    if (rawMsg.includes("ESTIMATE_NOT_OPEN")) {
      return NextResponse.json(
        { error: { code: "ESTIMATE_NOT_OPEN", message: "Estimate is already closed." } },
        { status: 409 }
      );
    }
    const mapped = mapRpcErrorToHttpStatus(rawMsg);
    return NextResponse.json({ error: mapped.error }, { status: mapped.status });
  }

  return NextResponse.json({ estimate: data });
}
