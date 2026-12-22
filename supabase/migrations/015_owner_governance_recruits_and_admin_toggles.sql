-- Varnam Boutique QR Inventory, Assisted Selling & Counter Billing
-- 015_owner_governance_recruits_and_admin_toggles.sql
-- Owner Governance:
--   1. Admin-recruited staff approval gate (`recruitment_status`)
--   2. Per-Admin granular permission toggles (`can_update_bills`, `can_approve_prices`, `can_update_permissions`)
--   3. Staff profile details (`date_of_joining`, `phone`)
--   4. Owner bill approval tracking on `public.invoices`

ALTER TABLE public.shop_members
  ADD COLUMN IF NOT EXISTS recruitment_status text NOT NULL DEFAULT 'approved',
  ADD COLUMN IF NOT EXISTS recruited_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS recruitment_reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS recruitment_reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS recruitment_note text,
  ADD COLUMN IF NOT EXISTS date_of_joining date DEFAULT CURRENT_DATE,
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS can_update_bills boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS can_approve_prices boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS can_update_permissions boolean NOT NULL DEFAULT true;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'shop_members_recruitment_status_check'
  ) THEN
    ALTER TABLE public.shop_members
      ADD CONSTRAINT shop_members_recruitment_status_check
      CHECK (recruitment_status IN ('pending_owner_approval', 'approved', 'rejected'));
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_shop_members_pending_recruits
  ON public.shop_members (shop_id, recruitment_status)
  WHERE recruitment_status = 'pending_owner_approval';

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS bill_approval_status text NOT NULL DEFAULT 'pending_approval',
  ADD COLUMN IF NOT EXISTS bill_approved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS bill_approved_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'invoices_bill_approval_status_check'
  ) THEN
    ALTER TABLE public.invoices
      ADD CONSTRAINT invoices_bill_approval_status_check
      CHECK (bill_approval_status IN ('pending_approval', 'approved'));
  END IF;
END;
$$;

-- Upgrade Salesperson Leaderboard RPC to include Date of Joining & Phone
DROP FUNCTION IF EXISTS public.get_shop_salesperson_leaderboard(uuid, timestamptz, timestamptz, uuid);

CREATE FUNCTION public.get_shop_salesperson_leaderboard(
  p_shop_id uuid,
  p_from timestamptz,
  p_to timestamptz,
  p_branch_id uuid DEFAULT NULL
)
RETURNS TABLE (
  user_id uuid,
  full_name text,
  staff_code text,
  role text,
  date_of_joining date,
  phone text,
  bills_count bigint,
  items_sold_count bigint,
  gross_sales numeric,
  net_sales numeric,
  returns_count bigint,
  pictures_uploaded bigint,
  items_tagged bigint,
  pending_approvals_count bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    sm.user_id,
    COALESCE(sm.display_name, 'Staff') AS full_name,
    sm.staff_code,
    sm.role,
    sm.date_of_joining,
    sm.phone,
    COALESCE((
      SELECT COUNT(*) FROM public.invoices i
      WHERE i.shop_id = p_shop_id
        AND i.salesperson_id = sm.user_id
        AND i.status <> 'voided'
        AND i.created_at BETWEEN p_from AND p_to
    ), 0) AS bills_count,
    COALESCE((
      SELECT SUM(ii.qty) FROM public.invoice_items ii
      JOIN public.invoices i ON i.id = ii.invoice_id
      WHERE i.shop_id = p_shop_id
        AND i.salesperson_id = sm.user_id
        AND i.status <> 'voided'
        AND i.created_at BETWEEN p_from AND p_to
    ), 0)::bigint AS items_sold_count,
    COALESCE((
      SELECT SUM(i.subtotal) FROM public.invoices i
      WHERE i.shop_id = p_shop_id
        AND i.salesperson_id = sm.user_id
        AND i.status <> 'voided'
        AND i.created_at BETWEEN p_from AND p_to
    ), 0)::numeric AS gross_sales,
    COALESCE((
      SELECT SUM(i.grand_total) FROM public.invoices i
      WHERE i.shop_id = p_shop_id
        AND i.salesperson_id = sm.user_id
        AND i.status <> 'voided'
        AND i.created_at BETWEEN p_from AND p_to
    ), 0)::numeric AS net_sales,
    COALESCE((
      SELECT COUNT(*) FROM public.invoice_returns ir
      JOIN public.invoices i ON i.id = ir.invoice_id
      WHERE ir.shop_id = p_shop_id
        AND i.salesperson_id = sm.user_id
        AND ir.created_at BETWEEN p_from AND p_to
    ), 0) AS returns_count,
    COALESCE((
      SELECT COUNT(*) FROM public.variant_photos vp
      WHERE vp.shop_id = p_shop_id
        AND vp.uploaded_by = sm.user_id
        AND vp.created_at BETWEEN p_from AND p_to
    ), 0) AS pictures_uploaded,
    COALESCE((
      SELECT COUNT(*) FROM public.qr_tag_events e
      WHERE e.shop_id = p_shop_id
        AND e.actor_id = sm.user_id
        AND e.event_type = 'assigned'
        AND e.created_at BETWEEN p_from AND p_to
    ), 0) AS items_tagged,
    COALESCE((
      SELECT COUNT(*) FROM public.design_variants dv
      WHERE dv.shop_id = p_shop_id
        AND dv.submitted_by = sm.user_id
        AND dv.approval_status = 'pending_approval'
    ), 0) AS pending_approvals_count
  FROM public.shop_members sm
  WHERE sm.shop_id = p_shop_id
    AND sm.is_active = true
    AND sm.role = 'salesperson'
    AND (p_branch_id IS NULL OR sm.branch_id = p_branch_id)
  ORDER BY net_sales DESC, items_tagged DESC;
$$;

REVOKE ALL ON FUNCTION public.get_shop_salesperson_leaderboard(uuid, timestamptz, timestamptz, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_shop_salesperson_leaderboard(uuid, timestamptz, timestamptz, uuid) TO authenticated, service_role;
