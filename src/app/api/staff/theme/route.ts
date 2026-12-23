import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { safeGet, safeSet } from "@/lib/redis";
import { DEFAULT_THEME_COLORS, sanitizeThemeColors, type ShopTheme } from "@/lib/theme/presets";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req);
  if (!guard.ok) return guard.response;

  const { shopId, shopCode } = guard.access;
  const cacheKey = `shop:theme:${shopId}`;

  const cached = await safeGet<ShopTheme>(cacheKey);
  if (cached?.colors) {
    return NextResponse.json(cached, { headers: { "X-Cache": "HIT" } });
  }

  try {
    const admin = createAdminSupabaseClient();
    const { data: shop } = await admin
      .from("shops")
      .select("theme_palette_id, theme_colors")
      .eq("id", shopId)
      .maybeSingle();

    const theme: ShopTheme = {
      palette_id: (shop?.theme_palette_id as string) || "heritage_silk",
      colors: sanitizeThemeColors(shop?.theme_colors),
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
    });
  }
}
