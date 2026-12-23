import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const createFeedbackSchema = z.object({
  category: z.enum(["feature_request", "support", "bug_report", "billing_help"]),
  priority: z.enum(["low", "normal", "high", "urgent"]).default("normal"),
  subject: z.string().trim().min(3).max(160),
  message: z.string().trim().min(5).max(2000),
});

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req);
  if (!guard.ok) return guard.response;

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin
    .from("platform_feedback_tickets")
    .select("id, category, priority, subject, message, status, super_admin_note, submitted_by_role, created_at, updated_at")
    .eq("shop_id", guard.access.shopId)
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ tickets: data ?? [] });
}

export async function POST(req: Request) {
  const guard = await requireStaffAccess(req);
  if (!guard.ok) return guard.response;

  const parsed = createFeedbackSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid feedback submission" },
      { status: 400 }
    );
  }

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin
    .from("platform_feedback_tickets")
    .insert({
      shop_id: guard.access.shopId,
      submitted_by: guard.access.user.id,
      submitted_by_role: guard.access.role,
      category: parsed.data.category,
      priority: parsed.data.priority,
      subject: parsed.data.subject,
      message: parsed.data.message,
      status: "new",
    })
    .select("id, category, priority, subject, status, created_at")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ ticket: data }, { status: 201 });
}
