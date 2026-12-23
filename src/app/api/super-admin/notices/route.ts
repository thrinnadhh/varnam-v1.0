import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePlatformSuperAdmin } from "@/lib/super-admin-guard";
import { recordPlatformAudit } from "@/lib/platform-audit";

const createNoticeSchema = z.object({
  target: z.enum(["single", "expiring_soon", "unpaid"]).default("single"),
  shop_id: z.string().uuid().optional(),
  title: z.string().trim().min(2).max(160),
  message: z.string().trim().min(2).max(1500),
  severity: z.enum(["info", "warning", "urgent"]).default("info"),
  channel: z.enum(["popup", "email", "both"]).default("popup"),
  is_dismissible: z.boolean().default(true),
  expires_days: z.number().int().min(1).max(90).optional(),
});

export async function GET() {
  const guard = await requirePlatformSuperAdmin();
  if (!guard.ok) return guard.response;

  const { data, error } = await guard.admin
    .from("owner_notices")
    .select("*, shops(shop_code, name)")
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ notices: data ?? [] });
}

export async function POST(req: Request) {
  const guard = await requirePlatformSuperAdmin();
  if (!guard.ok) return guard.response;

  const parsed = createNoticeSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid notice payload" },
      { status: 400 }
    );
  }

  const d = parsed.data;
  let targetShopIds: string[] = [];

  if (d.target === "single") {
    if (!d.shop_id) {
      return NextResponse.json({ error: "shop_id is required for single target" }, { status: 400 });
    }
    targetShopIds = [d.shop_id];
  } else if (d.target === "expiring_soon") {
    const in7d = new Date(Date.now() + 7 * 86400000).toISOString();
    const { data } = await guard.admin
      .from("shops")
      .select("id")
      .lte("plan_expires_at", in7d);
    targetShopIds = (data ?? []).map((r) => r.id as string);
  } else if (d.target === "unpaid") {
    const { data } = await guard.admin
      .from("shops")
      .select("id")
      .in("payment_status", ["unpaid", "overdue"]);
    targetShopIds = (data ?? []).map((r) => r.id as string);
  }

  if (targetShopIds.length === 0) {
    return NextResponse.json({ ok: true, sent_count: 0, notices: [] });
  }

  const expiresAt = d.expires_days
    ? new Date(Date.now() + d.expires_days * 86400000).toISOString()
    : null;

  const rows = targetShopIds.map((shopId) => ({
    shop_id: shopId,
    title: d.title,
    message: d.message,
    severity: d.severity,
    channel: d.channel,
    show_as_popup: d.channel === "popup" || d.channel === "both",
    is_dismissible: d.is_dismissible,
    email_status: "not_sent" as const,
    expires_at: expiresAt,
    sent_by: guard.user.id,
  }));

  const { data: inserted, error } = await guard.admin
    .from("owner_notices")
    .insert(rows)
    .select("*");

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  await recordPlatformAudit({
    actorId: guard.user.id,
    action: "notice.sent",
    targetShopId: targetShopIds.length === 1 ? targetShopIds[0] : null,
    metadata: {
      target: d.target,
      count: targetShopIds.length,
      channel: d.channel,
      severity: d.severity,
      title: d.title,
    },
  });

  return NextResponse.json({ ok: true, sent_count: inserted?.length ?? 0, notices: inserted ?? [] }, { status: 201 });
}
