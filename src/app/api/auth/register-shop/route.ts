import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@supabase/supabase-js";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { hashPin } from "@/lib/pin-hash";
import { checkRateLimit, evictRbacCache } from "@/lib/cache";
import { getClientIp } from "@/lib/auth-guard";

const registerShopSchema = z.object({
  name: z.string().trim().min(2, "Boutique name must be at least 2 characters").max(120),
  shop_code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{3,5}$/, "Shop code must be 3–5 letters or digits"),
  owner_name: z.string().trim().min(2, "Owner name is required").max(120),
  email: z.string().trim().email("Enter a valid email address"),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
  pin: z.string().regex(/^\d{4}$/, "Staff PIN must be exactly 4 digits").optional().nullable(),
});

/**
 * POST /api/auth/register-shop
 * Public self-service boutique onboarding.
 * Provisions a new shop on the 14-day Starter Trial and assigns the caller as Owner.
 */
export async function POST(req: Request) {
  const ip = getClientIp(req);
  const rl = await checkRateLimit({ bucket: "register-shop", ip, limit: 10, windowSec: 60 });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: { code: "RATE_LIMITED", message: "Too many registration attempts. Please try again in a minute." } },
      { status: 429 }
    );
  }

  const parsed = registerShopSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_PAYLOAD",
          message: parsed.error.issues[0]?.message || "Invalid registration details.",
        },
      },
      { status: 400 }
    );
  }

  const shopCode = parsed.data.shop_code.toUpperCase();
  const email = parsed.data.email.toLowerCase();
  const admin = createAdminSupabaseClient();

  // If the requested shop_code already exists, automatically append a numeric suffix
  // while keeping the code within 3–5 uppercase alphanumeric characters (e.g. KCH -> KCH2).
  let resolvedShopCode = shopCode;
  for (let suffix = 2; suffix <= 999; suffix++) {
    const { data: taken } = await admin
      .from("shops")
      .select("id")
      .eq("shop_code", resolvedShopCode)
      .maybeSingle();
    if (!taken) break;
    const baseLen = Math.max(1, 5 - String(suffix).length);
    resolvedShopCode = `${shopCode.slice(0, baseLen)}${suffix}`;
  }

  // Locate existing auth user by email (paginated safely)
  let ownerUserId: string | null = null;
  for (let page = 1; page <= 10; page++) {
    const { data: list } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    const match = list?.users?.find((u) => u.email?.toLowerCase() === email);
    if (match) {
      ownerUserId = match.id;
      break;
    }
    if (!list?.users || list.users.length < 200) break;
  }

  if (ownerUserId) {
    // Existing account: require matching password before linking a new shop
    const verifyClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } }
    );
    const { error: signInErr } = await verifyClient.auth.signInWithPassword({
      email,
      password: parsed.data.password,
    });
    if (signInErr) {
      return NextResponse.json(
        {
          error: {
            code: "ACCOUNT_EXISTS",
            message: "This email is already registered. Sign in with your existing password instead.",
          },
        },
        { status: 409 }
      );
    }

    const { data: existingMember } = await admin
      .from("shop_members")
      .select("shop_id")
      .eq("user_id", ownerUserId)
      .eq("is_active", true)
      .limit(1)
      .maybeSingle();

    if (existingMember) {
      return NextResponse.json(
        {
          error: {
            code: "ALREADY_REGISTERED",
            message: "Your account is already linked to an active shop. Please sign in.",
          },
        },
        { status: 409 }
      );
    }
  } else {
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email,
      password: parsed.data.password,
      email_confirm: true,
      user_metadata: {
        full_name: parsed.data.owner_name,
      },
      app_metadata: {
        must_change_password: false,
      },
    });
    if (createErr || !created?.user) {
      return NextResponse.json(
        {
          error: {
            code: "USER_CREATE_FAILED",
            message: createErr?.message || "Could not create owner account.",
          },
        },
        { status: 400 }
      );
    }
    ownerUserId = created.user.id;
  }

  const { data: provisioned, error: provErr } = await admin.rpc("provision_new_shop", {
    p_shop_code: resolvedShopCode,
    p_name: parsed.data.name,
    p_owner_user_id: ownerUserId,
    p_pin_hash: parsed.data.pin ? hashPin(parsed.data.pin) : null,
    p_starter_tag_count: 20,
  });

  if (provErr) {
    return NextResponse.json(
      {
        error: {
          code: "PROVISION_FAILED",
          message: provErr.message || "Could not register boutique.",
        },
      },
      { status: 400 }
    );
  }

  const shopObj = (provisioned as { shop?: { id?: string; shop_code?: string } })?.shop ?? null;

  // Start newly self-registered shops in pending-payment state until activated
  // via Cashfree payment or a valid platform coupon/free-trial code on /activate.
  if (shopObj?.id) {
    await admin
      .from("shop_subscriptions")
      .update({
        status: "locked",
        lock_reason: "Activation required: complete payment or apply a coupon code.",
      })
      .eq("shop_id", shopObj.id);
    await admin
      .from("shops")
      .update({
        account_status: "on_hold",
        payment_status: "unpaid",
        status_reason: "Activation required: complete payment or apply a coupon code.",
      })
      .eq("id", shopObj.id);
  }

  await evictRbacCache({ userId: ownerUserId });

  return NextResponse.json(
    {
      ok: true,
      shop: shopObj,
      defaultHome: "/activate",
    },
    { status: 201 }
  );
}
