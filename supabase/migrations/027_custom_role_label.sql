-- ============================================================================
-- Migration 027: Custom Role Label on shop_members
-- ============================================================================
-- Lets boutique Owners create any custom employee role name (e.g. "Tailor",
-- "Stylist", "Floor Helper", "Stock Manager") for display and filtering while
-- keeping actual RBAC permissions strictly governed by `shop_members.role`
-- ('owner' | 'admin' | 'billing_manager' | 'salesperson').
-- ============================================================================

ALTER TABLE public.shop_members
  ADD COLUMN IF NOT EXISTS custom_role_label text NULL
  CHECK (custom_role_label IS NULL OR char_length(btrim(custom_role_label)) BETWEEN 1 AND 60);

CREATE INDEX IF NOT EXISTS idx_shop_members_shop_custom_role
  ON public.shop_members (shop_id, lower(custom_role_label))
  WHERE custom_role_label IS NOT NULL;
