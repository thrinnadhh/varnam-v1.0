-- ============================================================================
-- Migration 037: Owner-Controlled QR Tag Privacy & Price Visibility Settings
-- ============================================================================
-- Defaults ('public' + true) preserve existing showroom behavior until the
-- owner explicitly switches to 'staff_only' or hides selling prices from outsiders.

ALTER TABLE public.shops
  ADD COLUMN IF NOT EXISTS qr_visibility_mode text NOT NULL DEFAULT 'public'
    CHECK (qr_visibility_mode IN ('public', 'staff_only')),
  ADD COLUMN IF NOT EXISTS qr_public_show_price boolean NOT NULL DEFAULT true;

-- Backfill any existing shops where legacy show_public_prices was explicitly false
UPDATE public.shops
SET qr_public_show_price = false
WHERE show_public_prices = false
  AND qr_public_show_price = true;
