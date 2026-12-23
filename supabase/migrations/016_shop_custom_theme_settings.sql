-- Varnam Boutique QR Inventory, Assisted Selling & Counter Billing
-- 016_shop_custom_theme_settings.sql
-- Multi-Role Theme Engine: stores per-shop palette ID and strict 9-key HEX colors.

ALTER TABLE public.shops
  ADD COLUMN IF NOT EXISTS theme_palette_id text NOT NULL DEFAULT 'heritage_silk',
  ADD COLUMN IF NOT EXISTS theme_colors jsonb NOT NULL DEFAULT '{
    "bg_canvas": "#FAF8F5",
    "bg_sidebar": "#0B1B3D",
    "sidebar_active": "#D97706",
    "sidebar_text": "#E2E8F0",
    "primary_text": "#0B1B3D",
    "accent_action": "#D97706",
    "accent_alert": "#C2410C",
    "card_bg": "#FFFFFF",
    "card_border": "#E6DDD0"
  }'::jsonb;

CREATE OR REPLACE FUNCTION public.is_valid_shop_theme_colors(p_colors jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT
    p_colors IS NOT NULL
    AND jsonb_typeof(p_colors) = 'object'
    AND (p_colors->>'bg_canvas') ~ '^#[0-9A-Fa-f]{6}$'
    AND (p_colors->>'bg_sidebar') ~ '^#[0-9A-Fa-f]{6}$'
    AND (p_colors->>'sidebar_active') ~ '^#[0-9A-Fa-f]{6}$'
    AND (p_colors->>'sidebar_text') ~ '^#[0-9A-Fa-f]{6}$'
    AND (p_colors->>'primary_text') ~ '^#[0-9A-Fa-f]{6}$'
    AND (p_colors->>'accent_action') ~ '^#[0-9A-Fa-f]{6}$'
    AND (p_colors->>'accent_alert') ~ '^#[0-9A-Fa-f]{6}$'
    AND (p_colors->>'card_bg') ~ '^#[0-9A-Fa-f]{6}$'
    AND (p_colors->>'card_border') ~ '^#[0-9A-Fa-f]{6}$';
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'shops_theme_colors_hex_check'
  ) THEN
    ALTER TABLE public.shops
      ADD CONSTRAINT shops_theme_colors_hex_check
      CHECK (public.is_valid_shop_theme_colors(theme_colors));
  END IF;
END;
$$;
