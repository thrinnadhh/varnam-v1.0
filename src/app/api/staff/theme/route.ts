import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { safeGet, safeSet } from "@/lib/redis";
import {
  DEFAULT_THEME_COLORS,
  DEFAULT_TYPOGRAPHY,
  sanitizeThemeColors,
  sanitizeTypography,
  type ShopTheme,
} from "@/lib/theme/presets";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req);
  if (!guard.ok) return guard.response;

  const { shopId, shopCode } = guard.access;
  const cacheKey = `shop:theme:${shopId}`;

  const cached = await safeGet<ShopTheme>(cacheKey);
  if (cached?.colors && cached?.typography) {
    return NextResponse.json(cached, { headers: { "X-Cache": "HIT" } });
  }

  try {
    const admin = createAdminSupabaseClient();
    const { data: shop } = await admin
      .from("shops")
      .select(
        "theme_palette_id, theme_colors, theme_typography, logo_url, upi_id, receipt_footer, auto_unclip_on_checkout, auto_lock_minutes"
      )
      .eq("id", shopId)
      .maybeSingle();

    const theme: ShopTheme = {
      palette_id: (shop?.theme_palette_id as string) || "heritage_silk",
      colors: sanitizeThemeColors(shop?.theme_colors),
      typography: sanitizeTypography(shop?.theme_typography),
      logo_url: (shop?.logo_url as string | null) ?? null,
      upi_id: (shop?.upi_id as string | null) ?? null,
      receipt_footer: (shop?.receipt_footer as string | null) ?? null,
      auto_unclip_on_checkout:
        typeof shop?.auto_unclip_on_checkout === "boolean" ? shop.auto_unclip_on_checkout : true,
      auto_lock_minutes:
        typeof shop?.auto_lock_minutes === "number" ? shop.auto_lock_minutes : 15,
    };

    await Promise.all([
      safeSet(cacheKey, theme, 3600),
      safeSet(`shop:theme:code:${shopCode.toUpperCase()}`, theme, 3600),
    ]);

    return NextResponse.json(theme, { headers: { "X-Cache": "MISS" } });
  } catch {
    return NextResponse.json({
      palette_id: "heritage_silk",
      colors: DEFAULT_THEME_COLORS,
      typography: DEFAULT_TYPOGRAPHY,
      auto_unclip_on_checkout: true,
      auto_lock_minutes: 15,
    });
  }
}
