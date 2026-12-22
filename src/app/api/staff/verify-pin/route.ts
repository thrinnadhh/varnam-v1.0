import { NextResponse } from "next/server";
import { getStaffContext } from "@/lib/auth";
import { verifyPinSchema } from "@/lib/validators";
import { verifyPinHash } from "@/lib/pin-hash";
import {
  checkPinLockout,
  clearPinFailures,
  recordPinFailure,
  MAX_PIN_ATTEMPTS,
} from "@/lib/cache";

export async function POST(req: Request) {
  const auth = await getStaffContext(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json();
    const parsed = verifyPinSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Enter a 4-digit PIN" }, { status: 400 });
    }

    const lockout = await checkPinLockout(auth.ctx.shopId, auth.ctx.userId);
    if (lockout.locked) {
      return NextResponse.json(
        {
          verified: false,
          locked: true,
          retry_after_sec: lockout.retryAfterSec,
          error: `Too many failed attempts. Try again in ${Math.ceil(lockout.retryAfterSec / 60)} min.`,
        },
        { status: 429, headers: { "Retry-After": String(lockout.retryAfterSec) } }
      );
    }

    const { data: shop, error } = await auth.supabase
      .from("shops")
      .select("staff_pin_hash")
      .eq("id", auth.ctx.shopId)
      .single();

    if (error || !shop) {
      return NextResponse.json({ error: "Shop not found" }, { status: 404 });
    }

    if (!shop.staff_pin_hash) {
      return NextResponse.json({
        verified: true,
        pin_not_configured: true,
        expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        message: "No shop PIN set yet; unlocked using active staff session.",
      });
    }

    const verified = verifyPinHash(parsed.data.pin, shop.staff_pin_hash);
    if (!verified) {
      const fail = await recordPinFailure(auth.ctx.shopId, auth.ctx.userId);
      const remaining = Math.max(0, MAX_PIN_ATTEMPTS - fail.attempts);
      return NextResponse.json(
        {
          verified: false,
          locked: fail.locked,
          remaining_attempts: remaining,
          error: fail.locked
            ? "PIN locked for 15 minutes due to repeated failures."
            : `Incorrect PIN (${remaining} attempt${remaining === 1 ? "" : "s"} left)`,
        },
        { status: fail.locked ? 429 : 401 }
      );
    }

    await clearPinFailures(auth.ctx.shopId, auth.ctx.userId);
    return NextResponse.json({
      verified: true,
      expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    });
  } catch (err) {
    console.error("POST /api/staff/verify-pin error:", err);
    return NextResponse.json({ error: "PIN check failed" }, { status: 500 });
  }
}
