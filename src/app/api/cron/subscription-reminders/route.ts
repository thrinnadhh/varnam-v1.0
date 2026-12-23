import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { safeSet } from "@/lib/redis";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

function getCronSecret(): string {
  const cfEnv = (globalThis as { __CF_ENV__?: Record<string, string | undefined> }).__CF_ENV__;
  return (cfEnv?.CRON_SECRET || process.env.CRON_SECRET || "").trim();
}

function verifyCronAuth(req: Request): NextResponse | null {
  const secret = getCronSecret();
  if (!secret) {
    return NextResponse.json({ error: "CRON_SECRET_NOT_CONFIGURED" }, { status: 503 });
  }
  const auth = req.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const a = Buffer.from(token, "utf8");
  const b = Buffer.from(secret, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return null;
}

async function runReminders(req: Request) {
  const authErr = verifyCronAuth(req);
  if (authErr) return authErr;

  const admin = createAdminSupabaseClient();
  const { data: rules } = await admin
    .from("reminder_automation_rules")
    .select("*")
    .eq("is_enabled", true);

  const { data: shops } = await admin
    .from("shops")
    .select("id, name, plan_expires_at, grace_until, payment_status, account_status");

  const todayStr = new Date().toISOString().slice(0, 10);
  const nowMs = Date.now();
  let created = 0;

  for (const rule of rules ?? []) {
    const code = rule.rule_code as string;
    for (const shop of shops ?? []) {
      const exp = shop.plan_expires_at ? new Date(shop.plan_expires_at as string) : null;
      const grace = shop.grace_until ? new Date(shop.grace_until as string) : null;
      let shouldSend = false;

      if (code === "expiry_7d" && exp) {
        const diffDays = Math.ceil((exp.getTime() - nowMs) / 86400000);
        shouldSend = diffDays > 3 && diffDays <= 7;
      } else if (code === "expiry_3d" && exp) {
        const diffDays = Math.ceil((exp.getTime() - nowMs) / 86400000);
        shouldSend = diffDays > 0 && diffDays <= 3;
      } else if (code === "expiry_0d" && exp) {
        shouldSend = exp.toISOString().slice(0, 10) === todayStr;
      } else if (code === "grace_ending_1d" && grace) {
        const diffDays = Math.ceil((grace.getTime() - nowMs) / 86400000);
        shouldSend = diffDays === 1;
      } else if (code === "unpaid_followup") {
        shouldSend = shop.payment_status === "unpaid" || shop.payment_status === "overdue";
      }

      if (!shouldSend) continue;

      const ruleKey = `${code}_${todayStr}`;
      const title = String(rule.title_template || "Subscription Reminder")
        .replaceAll("{{shop_name}}", String(shop.name || "your boutique"))
        .replaceAll("{{expiry_date}}", exp ? exp.toISOString().slice(0, 10) : "")
        .replaceAll("{{grace_date}}", grace ? grace.toISOString().slice(0, 10) : "");

      const message = String(rule.message_template || "")
        .replaceAll("{{shop_name}}", String(shop.name || "your boutique"))
        .replaceAll("{{expiry_date}}", exp ? exp.toISOString().slice(0, 10) : "")
        .replaceAll("{{grace_date}}", grace ? grace.toISOString().slice(0, 10) : "");

      const channel = (rule.channel as "popup" | "email" | "both") || "both";
      const { error } = await admin.from("owner_notices").insert({
        shop_id: shop.id,
        title,
        message,
        severity: code.includes("3d") || code.includes("0d") || code.includes("grace") ? "urgent" : "warning",
        channel,
        show_as_popup: channel === "popup" || channel === "both",
        is_dismissible: true,
        email_status: "not_sent",
        rule_key: ruleKey,
      });

      if (!error) created += 1;
    }
  }

  const heartbeat = { status: "ok", created, ran_at: new Date().toISOString() };
  await safeSet("cron:last_subscription_reminders", heartbeat, 86400 * 7);

  return NextResponse.json(heartbeat);
}

export async function GET(req: Request) {
  return runReminders(req);
}

export async function POST(req: Request) {
  return runReminders(req);
}
