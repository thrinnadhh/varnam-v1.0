import { NextResponse } from "next/server";
import { safeGet, safeSet } from "@/lib/redis";
import { DEFAULT_THEME_COLORS, sanitizeThemeColors, type ShopTheme } from "@/lib/theme/presets";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export async function GET(
  _req: Request,
  context: { params: Promise<{ shopCode: string }> }
) {
  const { shopCode } = await context.params;
  const code = shopCode.trim().toUpperCase();
  const cacheKey = `shop:theme:code:${code}`;

  const cached = await safeGet<ShopTheme>(cacheKey);
  if (cached?.colors) {
    return NextResponse.json(cached, {
      headers: { "Cache-Control": "public, max-age=60", "X-Cache": "HIT" },
    });
  }

  try {
    const admin = createAdminSupabaseClient();
    const { data: shop } = await admin
      .from("shops")
      .select("id, theme_palette_id, theme_colors")
      .eq("shop_code", code)
      .maybeSingle();

    const theme: ShopTheme = {
      palette_id: (shop?.theme_palette_id as string) || "heritage_silk",
      colors: sanitizeThemeColors(shop?.theme_colors),
    };

    if (shop?.id) {
      await Promise.all([
        safeSet(cacheKey, theme, 3600),
        safeSet(`shop:theme:${shop.id}`, theme, 3600),
      ]);
    }

    return NextResponse.json(theme, { headers: { "X-Cache": "MISS" } });
  } catch {
    return NextResponse.json({
      palette_id: "heritage_silk",
      colors: DEFAULT_THEME_COLORS,
    });
  }
}
