-- Varnam Boutique QR Inventory, Assisted Selling & Counter Billing
-- 001b_core_extensions.sql
-- Run right after 001_initial_schema.sql

ALTER TABLE public.shops
  ADD COLUMN IF NOT EXISTS next_group_seq int NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS is_tax_inclusive boolean NOT NULL DEFAULT true;

-- Support 'marked_retired' in tag event audit log
ALTER TABLE public.qr_tag_events
  DROP CONSTRAINT IF EXISTS qr_tag_events_event_type_check;

ALTER TABLE public.qr_tag_events
  ADD CONSTRAINT qr_tag_events_event_type_check
  CHECK (event_type IN (
    'batch_created', 'assigned', 'replaced', 'unclipped_freed',
    'marked_lost', 'marked_damaged', 'marked_retired',
    'sold', 'returned', 'moved_group'
  ));

-- Daily scan analytics flushed periodically from Redis
CREATE TABLE IF NOT EXISTS public.variant_daily_scans (
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  variant_id uuid NOT NULL REFERENCES public.design_variants(id) ON DELETE CASCADE,
  scan_date date NOT NULL,
  scan_count int NOT NULL DEFAULT 0 CHECK (scan_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (shop_id, variant_id, scan_date)
);

-- Prevent changing shop_code once QR tags have been generated for that shop
CREATE OR REPLACE FUNCTION public.protect_shop_code_after_print()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.shop_code IS DISTINCT FROM OLD.shop_code THEN
    IF EXISTS (SELECT 1 FROM public.qr_tags WHERE shop_id = OLD.id) THEN
      RAISE EXCEPTION 'VALIDATION: shop_code cannot be changed after QR tags are generated';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_shop_code ON public.shops;
CREATE TRIGGER trg_protect_shop_code
  BEFORE UPDATE OF shop_code ON public.shops
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_shop_code_after_print();
