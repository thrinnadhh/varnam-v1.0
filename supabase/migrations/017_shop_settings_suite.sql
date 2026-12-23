-- 017_shop_settings_suite.sql
-- Unified Shop Settings Suite: Typography, Store Identity & Print,
-- Billing Guardrails, QR & Inventory Rules, Auto-Lock & Alert Prefs.

ALTER TABLE public.shops
  ADD COLUMN IF NOT EXISTS theme_typography JSONB NOT NULL DEFAULT '{
    "font_scale": "standard",
    "heading_font": "editorial_serif",
    "ui_density": "default",
    "tabular_nums": true
  }'::jsonb,
  ADD COLUMN IF NOT EXISTS logo_url TEXT,
  ADD COLUMN IF NOT EXISTS upi_id TEXT,
  ADD COLUMN IF NOT EXISTS discount_pin_required BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS auto_unclip_on_checkout BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS receipt_footer TEXT,
  ADD COLUMN IF NOT EXISTS whatsapp_template TEXT,
  ADD COLUMN IF NOT EXISTS low_qr_threshold INTEGER NOT NULL DEFAULT 20,
  ADD COLUMN IF NOT EXISTS require_price_approval BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS default_qr_layout TEXT NOT NULL DEFAULT '65-up',
  ADD COLUMN IF NOT EXISTS auto_lock_minutes INTEGER NOT NULL DEFAULT 15,
  ADD COLUMN IF NOT EXISTS alert_prefs JSONB NOT NULL DEFAULT '{
    "voids": true,
    "returns": true,
    "high_discount": true,
    "pending_approvals": true
  }'::jsonb;

-- Validate typography JSON shape
CREATE OR REPLACE FUNCTION public.is_valid_shop_typography(p_typo JSONB)
RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
AS $$
BEGIN
  IF p_typo IS NULL OR jsonb_typeof(p_typo) <> 'object' THEN
    RETURN false;
  END IF;
  IF (p_typo->>'font_scale') NOT IN ('compact', 'standard', 'comfortable', 'large') THEN
    RETURN false;
  END IF;
  IF (p_typo->>'heading_font') NOT IN ('editorial_serif', 'modern_sans') THEN
    RETURN false;
  END IF;
  IF (p_typo->>'ui_density') NOT IN ('compact', 'default', 'spacious') THEN
    RETURN false;
  END IF;
  IF jsonb_typeof(p_typo->'tabular_nums') <> 'boolean' THEN
    RETURN false;
  END IF;
  RETURN true;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'shops_theme_typography_check'
  ) THEN
    ALTER TABLE public.shops
      ADD CONSTRAINT shops_theme_typography_check
      CHECK (public.is_valid_shop_typography(theme_typography));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'shops_low_qr_threshold_check'
  ) THEN
    ALTER TABLE public.shops
      ADD CONSTRAINT shops_low_qr_threshold_check
      CHECK (low_qr_threshold >= 1 AND low_qr_threshold <= 500);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'shops_default_qr_layout_check'
  ) THEN
    ALTER TABLE public.shops
      ADD CONSTRAINT shops_default_qr_layout_check
      CHECK (default_qr_layout IN ('50-up', '65-up', '96-up'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'shops_auto_lock_minutes_check'
  ) THEN
    ALTER TABLE public.shops
      ADD CONSTRAINT shops_auto_lock_minutes_check
      CHECK (auto_lock_minutes IN (0, 5, 15, 30, 60));
  END IF;
END $$;

-- Ensure active owner/admin can read/update their own shop settings (RLS already enabled on shops;
-- salesperson/billing_manager have zero direct write access).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'shops' AND policyname = 'shops_owner_admin_update'
  ) THEN
    CREATE POLICY shops_owner_admin_update ON public.shops
      FOR UPDATE
      USING (
        EXISTS (
          SELECT 1 FROM public.shop_members sm
          WHERE sm.shop_id = shops.id
            AND sm.user_id = auth.uid()
            AND sm.is_active = true
            AND sm.role IN ('owner', 'admin')
        )
      )
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM public.shop_members sm
          WHERE sm.shop_id = shops.id
            AND sm.user_id = auth.uid()
            AND sm.is_active = true
            AND sm.role IN ('owner', 'admin')
        )
      );
  END IF;
END $$;
