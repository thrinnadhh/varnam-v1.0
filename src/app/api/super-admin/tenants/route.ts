import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePlatformSuperAdmin } from "@/lib/super-admin-guard";
import { hashPin } from "@/lib/pin-hash";

const provisionSchema = z.object({
  shop_code: z.string().trim().regex(/^[A-Za-z0-9]{3,5}$/),
  name: z.string().trim().min(2).max(120),
  owner_email: z.string().email(),
  owner_password: z.string().min(6).max(100).optional(),
  owner_name: z.string().trim().max(120).optional(),
  pin: z.string().regex(/^\d{4}$/).optional(),
  starter_tag_count: z.number().int().min(0).max(200).optional(),
});

export async function GET() {
  const guard = await requirePlatformSuperAdmin();
  if (!guard.ok) return guard.response;

  const { admin } = guard;
  const since30 = new Date(Date.now() - 30 * 86400 * 1000).toISOString();

  const [{ data: shops, error }, { data: items }, { data: tags }, { data: invoices }, { data: subs }] =
    await Promise.all([
      admin
        .from("shops")
        .select("id, shop_code, name, phone, billing_mode, is_suspended, feature_flags, created_at")
        .order("created_at", { ascending: false }),
      admin.from("dress_items").select("shop_id, status"),
      admin.from("qr_tags").select("shop_id, status"),
      admin.from("invoices").select("shop_id, grand_total, status").gte("created_at", since30),
      admin.from("shop_subscriptions").select("shop_id, plan_code, status, expires_at, grace_days, lock_reason, custom_max_active_dresses, subscription_plans(max_active_dresses, name)"),
    ]);

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  const subMap = new Map<string, Record<string, unknown>>();
  for (const s of subs ?? []) {
    subMap.set(s.shop_id as string, s as Record<string, unknown>);
  }

  const itemCounts = new Map<string, number>();
  for (const it of items ?? []) {
    if (it.status === "available") {
      itemCounts.set(it.shop_id as string, (itemCounts.get(it.shop_id as string) ?? 0) + 1);
    }
  }
  const tagCounts = new Map<string, number>();
  for (const t of tags ?? []) {
    tagCounts.set(t.shop_id as string, (tagCounts.get(t.shop_id as string) ?? 0) + 1);
  }
  const billCounts = new Map<string, number>();
  for (const inv of invoices ?? []) {
    if (inv.status !== "voided") {
      billCounts.set(inv.shop_id as string, (billCounts.get(inv.shop_id as string) ?? 0) + 1);
    }
  }

  return NextResponse.json({
    tenants: (shops ?? []).map((s) => {
      const sub = subMap.get(s.id as string);
      const planRel = sub?.subscription_plans as { max_active_dresses?: number; name?: string } | Array<{ max_active_dresses?: number; name?: string }> | null;
      const plan = Array.isArray(planRel) ? planRel[0] : planRel;
      const expiresAt = sub?.expires_at as string | undefined;
      const daysRemaining = expiresAt ? Math.max(0, Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 86400000)) : null;
      return {
        ...s,
        active_item_count: itemCounts.get(s.id as string) ?? 0,
        qr_tag_count: tagCounts.get(s.id as string) ?? 0,
        bills_30d: billCounts.get(s.id as string) ?? 0,
        plan_code: (sub?.plan_code as string) ?? "starter",
        plan_name: plan?.name ?? "Starter",
        subscription_status: (sub?.status as string) ?? "trial",
        expires_at: expiresAt ?? null,
        days_remaining: daysRemaining,
        lock_reason: (sub?.lock_reason as string | null) ?? null,
        effective_max_active_dresses: Number(sub?.custom_max_active_dresses ?? plan?.max_active_dresses ?? 600),
      };
    }),
  });
}

export async function POST(req: Request) {
  const guard = await requirePlatformSuperAdmin();
  if (!guard.ok) return guard.response;

  const { admin } = guard;
  const parsed = provisionSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid provision payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const email = parsed.data.owner_email.trim().toLowerCase();
  const { data: usersList } = await admin.auth.admin.listUsers({ perPage: 200 });
  let ownerUserId = usersList?.users?.find((u) => u.email?.toLowerCase() === email)?.id ?? null;

  if (!ownerUserId) {
    if (!parsed.data.owner_password) {
      return NextResponse.json(
        { error: "Password is required when creating a new owner account." },
        { status: 400 }
      );
    }
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email,
      password: parsed.data.owner_password,
      email_confirm: true,
      user_metadata: parsed.data.owner_name ? { full_name: parsed.data.owner_name } : undefined,
    });
    if (createErr || !created.user) {
      return NextResponse.json(
        { error: createErr?.message || "Failed to create owner auth user" },
        { status: 400 }
      );
    }
    ownerUserId = created.user.id;
  }

  const { data, error } = await admin.rpc("provision_new_shop", {
    p_shop_code: parsed.data.shop_code.toUpperCase(),
    p_name: parsed.data.name,
    p_owner_user_id: ownerUserId,
    p_pin_hash: parsed.data.pin ? hashPin(parsed.data.pin) : null,
    p_starter_tag_count: parsed.data.starter_tag_count ?? 0,
  });

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json(data, { status: 201 });
}
