import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import { safeDel } from "@/lib/redis";
import { recordAuditLog } from "@/lib/audit/logger";
import { HEX_COLOR_RE, sanitizeThemeColors, sanitizeTypography } from "@/lib/theme/presets";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const hexSchema = z
  .string()
  .trim()
  .regex(HEX_COLOR_RE, "Must be a valid 7-character HEX color (e.g. #0B1B3D)");

const typographySchema = z.object({
  font_scale: z.enum(["compact", "standard", "comfortable", "large"]),
  heading_font: z.enum(["editorial_serif", "modern_sans"]),
  ui_density: z.enum(["compact", "default", "spacious"]),
  tabular_nums: z.boolean(),
});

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
  typography: typographySchema.optional(),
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
      { error: parsed.error.issues[0]?.message || "Invalid theme payload" },
      { status: 400 }
    );
  }

  const normalizedColors = sanitizeThemeColors(parsed.data.colors);
  const normalizedTypography = parsed.data.typography
    ? sanitizeTypography(parsed.data.typography)
    : undefined;
  const admin = createAdminSupabaseClient();

  const { data: before } = await admin
    .from("shops")
    .select("theme_palette_id, theme_colors, theme_typography")
    .eq("id", access.shopId)
    .maybeSingle();

  const updatePayload: Record<string, unknown> = {
    theme_palette_id: parsed.data.palette_id,
    theme_colors: normalizedColors,
  };
  if (normalizedTypography) {
    updatePayload.theme_typography = normalizedTypography;
  }

  const { data: updated, error } = await admin
    .from("shops")
    .update(updatePayload)
    .eq("id", access.shopId)
    .select("theme_palette_id, theme_colors, theme_typography")
    .single();

  if (error || !updated) {
    return NextResponse.json({ error: error?.message || "Failed to update theme" }, { status: 400 });
  }

  const shopCode = access.shopCode.toUpperCase();
  await Promise.all([
    safeDel(`shop:theme:${access.shopId}`),
    safeDel(`shop:theme:code:${shopCode}`),
    safeDel(`shop:policy:${access.shopId}`),
    safeDel(`shop:meta:${access.shopId}`),
    recordAuditLog({
      shopId: access.shopId,
      branchId: access.branchId,
      actorUserId: access.user.id,
      actorRole: access.role,
      action: "theme_updated",
      entityType: "shop_theme",
      entityId: access.shopId,
      displayCode: shopCode,
      before: {
        palette_id: (before?.theme_palette_id as string) || "heritage_silk",
        ...(before?.theme_colors && typeof before.theme_colors === "object"
          ? (before.theme_colors as Record<string, unknown>)
          : {}),
        ...(before?.theme_typography && typeof before.theme_typography === "object"
          ? { typography: before.theme_typography }
          : {}),
      },
      after: {
        palette_id: parsed.data.palette_id,
        ...normalizedColors,
        ...(normalizedTypography ? { typography: normalizedTypography } : {}),
      },
      summary: `Updated shop theme (${parsed.data.palette_id})${
        normalizedTypography ? ` · font ${normalizedTypography.font_scale}` : ""
      }`,
    }),
  ]);

  return NextResponse.json({
    palette_id: updated.theme_palette_id as string,
    colors: sanitizeThemeColors(updated.theme_colors),
    typography: sanitizeTypography(updated.theme_typography),
  });
}
