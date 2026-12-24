import { NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { hashAppLockPin, verifyAppLockPin } from "@/lib/auth/pin-crypto";
import { writeAuditLog } from "@/lib/audit";

const patchAppLockSchema = z.object({
  lock_enabled: z.boolean().optional(),
  lock_method: z.enum(["biometric", "pin", "biometric_or_pin"]).optional(),
  idle_timeout_seconds: z.union([
    z.literal(60),
    z.literal(180),
    z.literal(300),
    z.literal(600),
    z.literal(900),
  ]).optional(),
  lock_on_background: z.boolean().optional(),
  new_pin: z.string().regex(/^\d{4}$/, "PIN must be exactly 4 digits.").nullable().optional(),
  current_pin: z.string().regex(/^\d{4}$/, "Current PIN must be 4 digits.").optional(),
});

interface AppLockRow {
  user_id: string;
  lock_enabled: boolean;
  lock_method: "biometric" | "pin" | "biometric_or_pin";
  idle_timeout_seconds: number;
  lock_on_background: boolean;
  pin_hash: string | null;
  failed_attempts: number;
  locked_until: string | null;
  updated_at: string;
}

function toSafeDto(row: AppLockRow | null) {
  return {
    lock_enabled: Boolean(row?.lock_enabled ?? false),
    lock_method: (row?.lock_method ?? "biometric_or_pin") as "biometric" | "pin" | "biometric_or_pin",
    idle_timeout_seconds: Number(row?.idle_timeout_seconds ?? 180),
    lock_on_background: row?.lock_on_background ?? true,
    has_pin: Boolean(row?.pin_hash),
    failed_attempts: Number(row?.failed_attempts ?? 0),
    locked_until: row?.locked_until ?? null,
    updated_at: row?.updated_at ?? null,
  };
}

async function getAuthedUser() {
  try {
    const supabase = await createServerSupabaseClient();
    const { data, error } = await supabase.auth.getUser();
    if (error || !data?.user) return null;
    return data.user;
  } catch {
    return null;
  }
}

export async function GET() {
  const user = await getAuthedUser();
  if (!user) {
    return NextResponse.json(
      { error: { code: "UNAUTHORIZED", message: "Authentication required." } },
      { status: 401 }
    );
  }

  const admin = createAdminSupabaseClient();
  const { data, error } = await admin
    .from("user_app_locks")
    .select(
      "user_id, lock_enabled, lock_method, idle_timeout_seconds, lock_on_background, pin_hash, failed_attempts, locked_until, updated_at"
    )
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) {
    return NextResponse.json(
      { error: { code: "APP_LOCK_READ_FAILED", message: "Could not load app lock settings." } },
      { status: 500 }
    );
  }

  return NextResponse.json(toSafeDto(data as AppLockRow | null));
}

export async function PATCH(req: Request) {
  const user = await getAuthedUser();
  if (!user) {
    return NextResponse.json(
      { error: { code: "UNAUTHORIZED", message: "Authentication required." } },
      { status: 401 }
    );
  }

  const parsed = patchAppLockSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_PAYLOAD",
          message: parsed.error.issues[0]?.message || "Invalid app lock settings.",
        },
      },
      { status: 400 }
    );
  }

  const d = parsed.data;
  const admin = createAdminSupabaseClient();
  const { data: existingRaw } = await admin
    .from("user_app_locks")
    .select(
      "user_id, lock_enabled, lock_method, idle_timeout_seconds, lock_on_background, pin_hash, failed_attempts, locked_until, updated_at"
    )
    .eq("user_id", user.id)
    .maybeSingle();

  const existing = existingRaw as AppLockRow | null;
  const hasExistingPin = Boolean(existing?.pin_hash);

  // If disabling an existing PIN-protected lock OR changing/clearing an existing PIN, verify current_pin
  const isDisablingProtected =
    d.lock_enabled === false && Boolean(existing?.lock_enabled) && hasExistingPin;
  const isChangingPin = d.new_pin !== undefined && hasExistingPin;

  if (isDisablingProtected || isChangingPin) {
    if (!d.current_pin) {
      return NextResponse.json(
        {
          error: {
            code: "CURRENT_PIN_REQUIRED",
            message: "Enter your current 4-digit PIN to change or disable app lock.",
          },
        },
        { status: 403 }
      );
    }
    const ok = await verifyAppLockPin(d.current_pin, existing?.pin_hash);
    if (!ok) {
      return NextResponse.json(
        {
          error: {
            code: "INVALID_CURRENT_PIN",
            message: "Current PIN is incorrect.",
          },
        },
        { status: 401 }
      );
    }
  }

  const nextMethod = d.lock_method ?? existing?.lock_method ?? "biometric_or_pin";
  const nextEnabled = d.lock_enabled ?? existing?.lock_enabled ?? false;
  let nextPinHash = existing?.pin_hash ?? null;

  if (d.new_pin === null) {
    nextPinHash = null;
  } else if (typeof d.new_pin === "string") {
    nextPinHash = await hashAppLockPin(d.new_pin);
  }

  if (nextEnabled && (nextMethod === "pin" || nextMethod === "biometric_or_pin") && !nextPinHash) {
    return NextResponse.json(
      {
        error: {
          code: "PIN_REQUIRED",
          message: "Please set a 4-digit fallback PIN before enabling this lock method.",
        },
      },
      { status: 400 }
    );
  }

  const upsertPayload = {
    user_id: user.id,
    lock_enabled: nextEnabled,
    lock_method: nextMethod,
    idle_timeout_seconds: d.idle_timeout_seconds ?? existing?.idle_timeout_seconds ?? 180,
    lock_on_background: d.lock_on_background ?? existing?.lock_on_background ?? true,
    pin_hash: nextPinHash,
    failed_attempts: d.new_pin !== undefined || d.lock_enabled !== undefined ? 0 : (existing?.failed_attempts ?? 0),
    locked_until: d.new_pin !== undefined || d.lock_enabled !== undefined ? null : (existing?.locked_until ?? null),
  };

  const { data: saved, error: saveErr } = await admin
    .from("user_app_locks")
    .upsert(upsertPayload, { onConflict: "user_id" })
    .select(
      "user_id, lock_enabled, lock_method, idle_timeout_seconds, lock_on_background, pin_hash, failed_attempts, locked_until, updated_at"
    )
    .single();

  if (saveErr || !saved) {
    return NextResponse.json(
      { error: { code: "APP_LOCK_SAVE_FAILED", message: "Could not save app lock settings." } },
      { status: 500 }
    );
  }

  // Immutable audit event if user belongs to a shop (never logs PIN or hash)
  const { data: membership } = await admin
    .from("shop_members")
    .select("shop_id, branch_id, role")
    .eq("user_id", user.id)
    .eq("is_active", true)
    .limit(1)
    .maybeSingle();

  if (membership?.shop_id) {
    await writeAuditLog({
      shopId: membership.shop_id as string,
      branchId: (membership.branch_id as string | null) ?? (membership.shop_id as string),
      actorUserId: user.id,
      actorRole: (membership.role as string) || "staff",
      action: "app_lock_updated",
      entityType: "user_app_locks",
      entityId: user.id,
      afterJson: {
        lock_enabled: upsertPayload.lock_enabled,
        lock_method: upsertPayload.lock_method,
        idle_timeout_seconds: upsertPayload.idle_timeout_seconds,
        lock_on_background: upsertPayload.lock_on_background,
        has_pin: Boolean(upsertPayload.pin_hash),
        pin_changed: d.new_pin !== undefined,
      },
    });
  }

  return NextResponse.json(toSafeDto(saved as AppLockRow));
}
