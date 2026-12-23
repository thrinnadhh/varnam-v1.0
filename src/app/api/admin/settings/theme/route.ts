import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import { safeDel } from "@/lib/redis";
import { recordAuditLog } from "@/lib/audit/logger";
import { HEX_COLOR_RE, sanitizeThemeColors } from "@/lib/theme/presets";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const hexSchema = z.string().trim().regex(HEX_COLOR_RE, "Must be a valid 7-character HEX color (e.g. #0B1B3D)");

const themePatchSchema = z.object({
  palette_id: z.string().trim().min(1).max(60),
  colors: z.object({
    bg_canvas: hexSchema,
    bg_sidebar: hexSchema,
    sidebar_active: hexSchema,
    sidebar_text: hexSchema,
    primary_text: hexSchema,
    accent_action: hexSchema,
    accent_alert: hexSchema,
    card_bg: hexSchema,
    card_border: hexSchema,
  }),
});

export async function PATCH(req: Request) {
  const guard = await requireStaffAccess(req, ["settings:shop_ops_edit", "settings:shop_edit"]);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const subCheck = await requireActiveSubscription(access.shopId);
  if (!subCheck.ok) return subCheck.response;

  const parsed = themePatchSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid theme color payload" },
      { status: 400 }
    );
  }

  const normalizedColors = sanitizeThemeColors(parsed.data.colors);
  const admin = createAdminSupabaseClient();

  const { data: before } = await admin
    .from("shops")
    .select("theme_palette_id, theme_colors")
    .eq("id", access.shopId)
    .maybeSingle();

  const { data: updated, error } = await admin
    .from("shops")
    .update({
      theme_palette_id: parsed.data.palette_id,
      theme_colors: normalizedColors,
    })
    .eq("id", access.shopId)
    .select("theme_palette_id, theme_colors")
    .single();

  if (error || !updated) {
    return NextResponse.json({ error: error?.message || "Failed to update theme" }, { status: 400 });
  }

  await Promise.all([
    safeDel(`shop:theme:${access.shopId}`),
    safeDel(`shop:theme:code:${access.shopCode.toUpperCase()}`),
    safeDel(`shop:policy:${access.shopId}`),
    recordAuditLog({
      shopId: access.shopId,
      branchId: access.branchId,
      actorUserId: access.user.id,
      actorRole: access.role,
      action: "theme_updated",
      entityType: "shop_theme",
      entityId: access.shopId,
      displayCode: access.shopCode,
      before: {
        palette_id: (before?.theme_palette_id as string) || "heritage_silk",
        ...(before?.theme_colors && typeof before.theme_colors === "object"
          ? (before.theme_colors as Record<string, unknown>)
          : {}),
      },
      after: {
        palette_id: parsed.data.palette_id,
        ...normalizedColors,
      },
      summary: `Updated shop theme to ${parsed.data.palette_id}`,
    }),
  ]);

  return NextResponse.json({
    palette_id: updated.theme_palette_id as string,
    colors: sanitizeThemeColors(updated.theme_colors),
  });
}
