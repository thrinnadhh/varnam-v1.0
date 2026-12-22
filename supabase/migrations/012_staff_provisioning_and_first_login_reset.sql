-- Varnam Boutique QR Inventory, Assisted Selling & Counter Billing
-- 012_staff_provisioning_and_first_login_reset.sql
-- Adds display_name, must_change_password, and password_changed_at to shop_members
-- for Owner/Admin staff provisioning with forced first-login password change.

ALTER TABLE public.shop_members
  ADD COLUMN IF NOT EXISTS display_name text,
  ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS password_changed_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_shop_members_must_change_pw
  ON public.shop_members (user_id, must_change_password)
  WHERE must_change_password = true;
