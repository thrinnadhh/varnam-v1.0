-- Varnam Boutique QR Inventory, Assisted Selling & Counter Billing
-- 013_product_price_approval_stamp.sql
-- Adds Admin/Owner Approval Stamp workflow columns to public.design_variants.

ALTER TABLE public.design_variants
  ADD COLUMN IF NOT EXISTS approval_status text NOT NULL DEFAULT 'approved',
  ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS approval_note text,
  ADD COLUMN IF NOT EXISTS submitted_price numeric(12,2),
  ADD COLUMN IF NOT EXISTS submitted_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'design_variants_approval_status_check'
  ) THEN
    ALTER TABLE public.design_variants
      ADD CONSTRAINT design_variants_approval_status_check
      CHECK (approval_status IN ('pending_approval', 'approved', 'rejected'));
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_design_variants_approval_queue
  ON public.design_variants (shop_id, approval_status, updated_at DESC);
