import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePlatformSuperAdmin } from "@/lib/super-admin-guard";
import { recordPlatformAudit } from "@/lib/platform-audit";

const patchRuleSchema = z.object({
  id: z.string().uuid(),
  is_enabled: z.boolean().optional(),
  channel: z.enum(["popup", "email", "both"]).optional(),
  title_template: z.string().trim().min(2).max(160).optional(),
  message_template: z.string().trim().min(2).max(1000).optional(),
});

export async function GET() {
  const guard = await requirePlatformSuperAdmin();
  if (!guard.ok) return guard.response;

  const { data, error } = await guard.admin
    .from("reminder_automation_rules")
    .select("*")
    .order("days_offset", { ascending: true });

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ rules: data ?? [] });
}

export async function PATCH(req: Request) {
  const guard = await requirePlatformSuperAdmin();
  if (!guard.ok) return guard.response;

  const parsed = patchRuleSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid rule update" },
      { status: 400 }
    );
  }

  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (parsed.data.is_enabled !== undefined) updates.is_enabled = parsed.data.is_enabled;
  if (parsed.data.channel !== undefined) updates.channel = parsed.data.channel;
  if (parsed.data.title_template !== undefined) updates.title_template = parsed.data.title_template;
  if (parsed.data.message_template !== undefined) updates.message_template = parsed.data.message_template;

  const { data, error } = await guard.admin
    .from("reminder_automation_rules")
    .update(updates)
    .eq("id", parsed.data.id)
    .select("*")
    .single();

  if (error || !data) {
    return NextResponse.json({ error: error?.message || "Rule not found" }, { status: 404 });
  }

  await recordPlatformAudit({
    actorId: guard.user.id,
    action: "reminder_rule.updated",
    metadata: { rule_code: data.rule_code, is_enabled: data.is_enabled },
  });

  return NextResponse.json({ rule: data });
}
