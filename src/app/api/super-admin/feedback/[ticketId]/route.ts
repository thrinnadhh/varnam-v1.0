import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePlatformSuperAdmin } from "@/lib/super-admin-guard";
import { recordPlatformAudit } from "@/lib/platform-audit";

const patchTicketSchema = z.object({
  status: z.enum(["new", "under_review", "planned", "in_progress", "resolved", "closed"]).optional(),
  priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
  super_admin_note: z.string().trim().max(1000).optional().nullable(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ ticketId: string }> }
) {
  const guard = await requirePlatformSuperAdmin();
  if (!guard.ok) return guard.response;

  const { ticketId } = await context.params;
  const parsed = patchTicketSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid ticket update" },
      { status: 400 }
    );
  }

  const updates: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (parsed.data.status !== undefined) {
    updates.status = parsed.data.status;
    if (parsed.data.status === "resolved" || parsed.data.status === "closed") {
      updates.resolved_by = guard.user.id;
      updates.resolved_at = new Date().toISOString();
    }
  }
  if (parsed.data.priority !== undefined) updates.priority = parsed.data.priority;
  if (parsed.data.super_admin_note !== undefined) {
    updates.super_admin_note = parsed.data.super_admin_note || null;
  }

  const { data, error } = await guard.admin
    .from("platform_feedback_tickets")
    .update(updates)
    .eq("id", ticketId)
    .select("*")
    .single();

  if (error || !data) {
    return NextResponse.json({ error: error?.message || "Ticket not found" }, { status: 404 });
  }

  await recordPlatformAudit({
    actorId: guard.user.id,
    action: "feedback.updated",
    targetShopId: data.shop_id as string,
    metadata: { ticket_id: ticketId, status: data.status },
  });

  return NextResponse.json({ ticket: data });
}
