import { NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { verifyAppLockPin } from "@/lib/auth/pin-crypto";

const MAX_ATTEMPTS = 5;

const verifyPinSchema = z.object({
  pin: z.string().regex(/^\d{4}$/, "Enter a 4-digit PIN."),
});

export async function POST(req: Request) {
  let userId: string | null = null;
  try {
    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase.auth.getUser();
    if (!error && data?.user) userId = data.user.id;
  } catch {
    userId = null;
  }

  if (!userId) {
    return NextResponse.json(
      { error: { code: "UNAUTHORIZED", message: "Authentication required." } },
      { status: 401 }
    );
  }

  const parsed = verifyPinSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "INVALID_PIN", message: "Enter a valid 4-digit PIN." } },
      { status: 400 }
    );
  }

  const admin = createAdminSupabaseClient();
  const { data: row, error } = await admin
    .from("user_app_locks")
    .select("user_id, pin_hash, failed_attempts, locked_until")
    .eq("user_id", userId)
    .maybeSingle();

  if (error || !row || !row.pin_hash) {
    return NextResponse.json(
      { error: { code: "PIN_NOT_CONFIGURED", message: "No app lock PIN is configured." } },
      { status: 400 }
    );
  }

  const currentAttempts = Number(row.failed_attempts ?? 0);
  if (currentAttempts >= MAX_ATTEMPTS) {
    return NextResponse.json(
      {
        error: "TOO_MANY_ATTEMPTS",
        message: "Too many incorrect attempts. Please sign in again with your password or passkey.",
        remaining_attempts: 0,
        force_signout: true,
      },
      { status: 429 }
    );
  }

  const ok = await verifyAppLockPin(parsed.data.pin, row.pin_hash as string);
  if (!ok) {
    const nextAttempts = currentAttempts + 1;
    const forceSignout = nextAttempts >= MAX_ATTEMPTS;
    await admin
      .from("user_app_locks")
      .update({
        failed_attempts: nextAttempts,
        locked_until: forceSignout ? new Date(Date.now() + 15 * 60_000).toISOString() : null,
      })
      .eq("user_id", userId);

    if (forceSignout) {
      return NextResponse.json(
        {
          error: "TOO_MANY_ATTEMPTS",
          message: "5 incorrect attempts reached. Signing you out for security.",
          remaining_attempts: 0,
          force_signout: true,
        },
        { status: 429 }
      );
    }

    return NextResponse.json(
      {
        error: "INVALID_PIN",
        message: `Incorrect PIN. ${MAX_ATTEMPTS - nextAttempts} attempt${
          MAX_ATTEMPTS - nextAttempts === 1 ? "" : "s"
        } remaining.`,
        remaining_attempts: MAX_ATTEMPTS - nextAttempts,
      },
      { status: 401 }
    );
  }

  await admin
    .from("user_app_locks")
    .update({ failed_attempts: 0, locked_until: null })
    .eq("user_id", userId);

  return NextResponse.json({ unlocked: true });
}
