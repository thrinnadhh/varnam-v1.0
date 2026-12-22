-- Varnam Boutique QR Inventory, Assisted Selling & Counter Billing
-- 009_salesperson_profile_table_perms_and_logs.sql
-- Salesperson Staff Code, Product Table Access Controls, Immutable Permission Logs,
-- Saved CSV Mapping, Primary Cover Photos, and Salesperson Performance RPC.

-- ============================================================================
-- 1. Salesperson Staff Code & Product Table Access on `shop_members`
-- ============================================================================
ALTER TABLE public.shop_members
  ADD COLUMN IF NOT EXISTS staff_code text,
  ADD COLUMN IF NOT EXISTS product_table_access text NOT NULL DEFAULT 'read_only';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'shop_members_product_table_access_check'
  ) THEN
    ALTER TABLE public.shop_members
      ADD CONSTRAINT shop_members_product_table_access_check
      CHECK (product_table_access IN ('off', 'read_only', 'read_write'));
  END IF;
END;
$$;

-- Backfill staff_code deterministically per shop: <SHOP_CODE>-SP-01, -02, ...
WITH ranked AS (
  SELECT
    sm.id,
    s.shop_code || '-SP-' || lpad(ROW_NUMBER() OVER (PARTITION BY sm.shop_id ORDER BY sm.created_at, sm.id)::text, 2, '0') AS code
  FROM public.shop_members sm
  JOIN public.shops s ON s.id = sm.shop_id
)
UPDATE public.shop_members m
SET staff_code = r.code
FROM ranked r
WHERE m.id = r.id
  AND m.staff_code IS NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'uq_shop_members_staff_code'
  ) THEN
    ALTER TABLE public.shop_members
      ADD CONSTRAINT uq_shop_members_staff_code UNIQUE (shop_id, staff_code);
  END IF;
END;
$$;

-- ============================================================================
-- 2. Saved CSV Mapping, Photo Ownership/Cover & Invoice Attribution
-- ============================================================================
ALTER TABLE public.shop_policies
  ADD COLUMN IF NOT EXISTS saved_csv_column_mapping jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.variant_photos
  ADD COLUMN IF NOT EXISTS uploaded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS is_primary boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0;

ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS salesperson_id uuid REFERENCES auth.users(id) ON DELETE SET NULL;

-- ============================================================================
-- 3. Immutable Permission Assignment Logs (`permission_assignment_logs`)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.permission_assignment_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  target_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  permission_key text NOT NULL,
  old_value text,
  new_value text NOT NULL,
  changed_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  changed_by_role text NOT NULL,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_perm_logs_shop_created
  ON public.permission_assignment_logs (shop_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.prevent_perm_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE: permission_assignment_logs rows cannot be updated or deleted';
END;
$$;

DROP TRIGGER IF EXISTS trg_perm_logs_immutable ON public.permission_assignment_logs;
CREATE TRIGGER trg_perm_logs_immutable
  BEFORE UPDATE OR DELETE ON public.permission_assignment_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_perm_log_mutation();

ALTER TABLE public.permission_assignment_logs ENABLE ROW LEVEL SECURITY;

-- ONLY Owner of the shop (and service_role) can SELECT permission assignment logs
DROP POLICY IF EXISTS "perm_logs_select_owner_only" ON public.permission_assignment_logs;
CREATE POLICY "perm_logs_select_owner_only" ON public.permission_assignment_logs
  FOR SELECT TO authenticated
  USING (public.has_shop_role(shop_id, ARRAY['owner']));

-- Product Modification Audit Indexing
CREATE INDEX IF NOT EXISTS idx_audit_logs_product_filter
  ON public.audit_logs (shop_id, entity_type, actor_user_id, created_at DESC);

-- ============================================================================
-- 4. Salesperson Performance RPC (`get_salesperson_profile_stats`)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_salesperson_profile_stats(
  p_shop_id uuid,
  p_user_id uuid,
  p_period text DEFAULT 'month'
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_since timestamptz;
  v_member public.shop_members%ROWTYPE;
  v_pics_period int := 0;
  v_pics_total int := 0;
  v_sales_count int := 0;
  v_sales_amount numeric(12,2) := 0;
  v_items_tagged int := 0;
BEGIN
  v_since := CASE lower(COALESCE(p_period, 'month'))
    WHEN 'week' THEN now() - interval '7 days'
    WHEN 'month' THEN now() - interval '30 days'
    WHEN '3_months' THEN now() - interval '90 days'
    WHEN 'semi_annual' THEN now() - interval '180 days'
    WHEN 'year' THEN now() - interval '365 days'
    ELSE now() - interval '30 days'
  END;

  SELECT * INTO v_member
  FROM public.shop_members
  WHERE shop_id = p_shop_id AND user_id = p_user_id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('found', false);
  END IF;

  SELECT
    COUNT(*) FILTER (WHERE created_at >= v_since)::int,
    COUNT(*)::int
  INTO v_pics_period, v_pics_total
  FROM public.variant_photos
  WHERE shop_id = p_shop_id AND uploaded_by = p_user_id;

  SELECT
    COUNT(*)::int,
    COALESCE(SUM(grand_total), 0)::numeric(12,2)
  INTO v_sales_count, v_sales_amount
  FROM public.invoices
  WHERE shop_id = p_shop_id
    AND status <> 'voided'
    AND created_at >= v_since
    AND COALESCE(salesperson_id, created_by) = p_user_id;

  SELECT COUNT(*)::int INTO v_items_tagged
  FROM public.audit_logs
  WHERE shop_id = p_shop_id
    AND actor_user_id = p_user_id
    AND action IN ('tag.bound', 'tag.replaced')
    AND created_at >= v_since;

  RETURN jsonb_build_object(
    'found', true,
    'staff_code', v_member.staff_code,
    'role', v_member.role,
    'product_table_access', v_member.product_table_access,
    'period', p_period,
    'pictures_uploaded_count', v_pics_period,
    'pictures_uploaded_total', v_pics_total,
    'sales_count', v_sales_count,
    'sales_amount', v_sales_amount,
    'items_tagged_count', v_items_tagged
  );
END;
$$;
