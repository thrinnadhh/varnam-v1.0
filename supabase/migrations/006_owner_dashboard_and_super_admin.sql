-- Varnam Boutique QR Inventory, Assisted Selling & Counter Billing
-- 006_owner_dashboard_and_super_admin.sql
-- Immutable Audit Log, Shift Reconciliation, Shop Policies, QR Print Batches,
-- Service Add-ons, Analytics RPCs, and Isolated Platform Super Admin.

-- ============================================================================
-- 1. Immutable Audit Log (`audit_logs`)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  branch_id uuid,
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_role text NOT NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  before_json jsonb,
  after_json jsonb,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_shop_created
  ON public.audit_logs (shop_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action
  ON public.audit_logs (shop_id, action, created_at DESC);

-- Trigger enforcing strict immutability (no UPDATE or DELETE allowed)
CREATE OR REPLACE FUNCTION public.prevent_audit_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE: audit_logs rows cannot be updated or deleted';
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_audit_log_mutation();

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "audit_logs_select_admin" ON public.audit_logs;
CREATE POLICY "audit_logs_select_admin" ON public.audit_logs
  FOR SELECT TO authenticated
  USING (public.has_shop_role(shop_id, ARRAY['owner', 'admin']));

DROP POLICY IF EXISTS "audit_logs_insert_staff" ON public.audit_logs;
CREATE POLICY "audit_logs_insert_staff" ON public.audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (public.is_shop_member(shop_id));

-- Explicitly no UPDATE or DELETE policies (denied for all roles)

-- ============================================================================
-- 2. Shift Close & Counter Reconciliation (`shift_reconciliations`)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.shift_reconciliations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  branch_id uuid,
  shift_date date NOT NULL,
  closed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  system_cash numeric(12,2) NOT NULL DEFAULT 0,
  declared_cash numeric(12,2) NOT NULL DEFAULT 0,
  system_upi numeric(12,2) NOT NULL DEFAULT 0,
  declared_upi numeric(12,2) NOT NULL DEFAULT 0,
  system_card numeric(12,2) NOT NULL DEFAULT 0,
  declared_card numeric(12,2) NOT NULL DEFAULT 0,
  system_store_credit numeric(12,2) NOT NULL DEFAULT 0,
  variance_total numeric(12,2) GENERATED ALWAYS AS (
    (declared_cash - system_cash) +
    (declared_upi - system_upi) +
    (declared_card - system_card)
  ) STORED,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_shift_recon_shop_date
  ON public.shift_reconciliations (shop_id, shift_date DESC);

ALTER TABLE public.shift_reconciliations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "shift_recon_select" ON public.shift_reconciliations;
CREATE POLICY "shift_recon_select" ON public.shift_reconciliations
  FOR SELECT TO authenticated
  USING (public.has_shop_role(shop_id, ARRAY['owner', 'admin', 'billing_manager']));

DROP POLICY IF EXISTS "shift_recon_insert" ON public.shift_reconciliations;
CREATE POLICY "shift_recon_insert" ON public.shift_reconciliations
  FOR INSERT TO authenticated
  WITH CHECK (public.has_shop_role(shop_id, ARRAY['owner', 'admin', 'billing_manager']));

-- ============================================================================
-- 3. Shop & Branch Policy Settings (`shop_policies`)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.shop_policies (
  shop_id uuid PRIMARY KEY REFERENCES public.shops(id) ON DELETE CASCADE,
  invoice_prefix text NOT NULL DEFAULT 'INV-',
  receipt_footer text DEFAULT 'Thank you for shopping with us!',
  max_billing_discount_pct numeric(5,2) NOT NULL DEFAULT 10.00,
  return_window_days int NOT NULL DEFAULT 7,
  refund_default_store_credit boolean NOT NULL DEFAULT true,
  unclip_alert_hours int NOT NULL DEFAULT 2,
  admin_can_view_cost_price boolean NOT NULL DEFAULT false,
  logo_url text,
  whatsapp_receipt_template text DEFAULT 'Thank you for shopping at {{shop_name}}! Your receipt #{{invoice_number}} ({{total}}): {{receipt_url}}',
  public_shop_enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.shop_policies (shop_id, invoice_prefix)
SELECT id, shop_code || '-'
FROM public.shops
ON CONFLICT (shop_id) DO NOTHING;

ALTER TABLE public.shop_policies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "shop_policies_select" ON public.shop_policies;
CREATE POLICY "shop_policies_select" ON public.shop_policies
  FOR SELECT TO authenticated
  USING (public.is_shop_member(shop_id));

DROP POLICY IF EXISTS "shop_policies_update" ON public.shop_policies;
CREATE POLICY "shop_policies_update" ON public.shop_policies
  FOR UPDATE TO authenticated
  USING (public.has_shop_role(shop_id, ARRAY['owner', 'admin']))
  WITH CHECK (public.has_shop_role(shop_id, ARRAY['owner', 'admin']));

-- ============================================================================
-- 4. QR Print Batch History (`qr_print_batches`) & Service Add-ons
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.qr_print_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  branch_id uuid,
  batch_no int,
  layout text NOT NULL CHECK (layout IN ('50-up', '65-up', '96-up')),
  tag_count int NOT NULL CHECK (tag_count > 0),
  prefix text NOT NULL,
  start_code text,
  end_code text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_qr_print_batches_shop
  ON public.qr_print_batches (shop_id, created_at DESC);

ALTER TABLE public.qr_print_batches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "qr_print_batches_select" ON public.qr_print_batches;
CREATE POLICY "qr_print_batches_select" ON public.qr_print_batches
  FOR SELECT TO authenticated
  USING (public.has_shop_role(shop_id, ARRAY['owner', 'admin', 'billing_manager']));

DROP POLICY IF EXISTS "qr_print_batches_insert" ON public.qr_print_batches;
CREATE POLICY "qr_print_batches_insert" ON public.qr_print_batches
  FOR INSERT TO authenticated
  WITH CHECK (public.has_shop_role(shop_id, ARRAY['owner', 'admin']));

-- Non-QR service add-ons (falls/pico, stitching, lining, packaging)
CREATE TABLE IF NOT EXISTS public.service_addons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  name text NOT NULL,
  price numeric(10,2) NOT NULL CHECK (price >= 0),
  hsn_code text DEFAULT '9988',
  tax_rate numeric(5,2) NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.service_addons ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_addons_select" ON public.service_addons;
CREATE POLICY "service_addons_select" ON public.service_addons
  FOR SELECT TO authenticated
  USING (public.is_shop_member(shop_id));

DROP POLICY IF EXISTS "service_addons_manage" ON public.service_addons;
CREATE POLICY "service_addons_manage" ON public.service_addons
  FOR ALL TO authenticated
  USING (public.has_shop_role(shop_id, ARRAY['owner', 'admin']))
  WITH CHECK (public.has_shop_role(shop_id, ARRAY['owner', 'admin']));

-- Soft archive flag on design_variants
ALTER TABLE public.design_variants
  ADD COLUMN IF NOT EXISTS is_archived boolean NOT NULL DEFAULT false;

-- ============================================================================
-- 5. Platform Super Admin Isolation (`platform_admins`) & Tenant Flags
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.platform_admins (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.platform_admins ENABLE ROW LEVEL SECURITY;
-- Zero client policies: accessed strictly via server-side service_role!

ALTER TABLE public.shops
  ADD COLUMN IF NOT EXISTS is_suspended boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS feature_flags jsonb NOT NULL DEFAULT '{"max_branches": 3, "vton_enabled": false, "vton_monthly_cap": 0}'::jsonb;

-- ============================================================================
-- 6. Analytics & Reporting SQL RPCs
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_owner_kpi_summary(
  p_shop_id uuid,
  p_branch_id uuid DEFAULT NULL,
  p_from timestamptz DEFAULT (date_trunc('day', now())),
  p_to timestamptz DEFAULT now()
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_net_sales numeric(12,2) := 0;
  v_gst_collected numeric(12,2) := 0;
  v_returns_voids numeric(12,2) := 0;
  v_bill_count int := 0;
  v_avg_bill numeric(12,2) := 0;
  v_cash numeric(12,2) := 0;
  v_upi numeric(12,2) := 0;
  v_card numeric(12,2) := 0;
  v_credit numeric(12,2) := 0;
  v_gross_profit numeric(12,2) := 0;
  v_cost_basis numeric(12,2) := 0;
  v_margin_pct numeric(6,2) := 0;
BEGIN
  SELECT
    COALESCE(SUM(CASE WHEN status <> 'voided' THEN grand_total ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN status <> 'voided' THEN tax_amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN status IN ('voided', 'returned') THEN grand_total ELSE 0 END), 0),
    COUNT(*) FILTER (WHERE status <> 'voided')
  INTO v_net_sales, v_gst_collected, v_returns_voids, v_bill_count
  FROM public.invoices
  WHERE shop_id = p_shop_id
    AND created_at >= p_from
    AND created_at <= p_to;

  IF v_bill_count > 0 THEN
    v_avg_bill := ROUND(v_net_sales / v_bill_count, 2);
  END IF;

  SELECT
    COALESCE(SUM(CASE WHEN ip.method = 'cash' THEN ip.amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN ip.method = 'upi' THEN ip.amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN ip.method = 'card' THEN ip.amount ELSE 0 END), 0),
    COALESCE(SUM(CASE WHEN ip.method = 'store_credit' THEN ip.amount ELSE 0 END), 0)
  INTO v_cash, v_upi, v_card, v_credit
  FROM public.invoice_payments ip
  JOIN public.invoices inv ON inv.id = ip.invoice_id
  WHERE inv.shop_id = p_shop_id
    AND inv.status <> 'voided'
    AND inv.created_at >= p_from
    AND inv.created_at <= p_to;

  SELECT
    COALESCE(SUM(ii.line_total - COALESCE(dv.cost_price, 0) * ii.qty), 0),
    COALESCE(SUM(ii.line_total), 0)
  INTO v_gross_profit, v_cost_basis
  FROM public.invoice_items ii
  JOIN public.invoices inv ON inv.id = ii.invoice_id
  LEFT JOIN public.design_variants dv ON dv.id = ii.variant_id
  WHERE inv.shop_id = p_shop_id
    AND inv.status <> 'voided'
    AND ii.line_status = 'sold'
    AND inv.created_at >= p_from
    AND inv.created_at <= p_to
    AND dv.cost_price IS NOT NULL;

  IF v_cost_basis > 0 THEN
    v_margin_pct := ROUND((v_gross_profit / v_cost_basis) * 100, 2);
  END IF;

  RETURN jsonb_build_object(
    'net_sales', v_net_sales,
    'gst_collected', v_gst_collected,
    'returns_voids_total', v_returns_voids,
    'bill_count', v_bill_count,
    'avg_bill_value', v_avg_bill,
    'payment_split', jsonb_build_object(
      'cash', v_cash,
      'upi', v_upi,
      'card', v_card,
      'store_credit', v_credit
    ),
    'gross_margin', v_gross_profit,
    'margin_pct', v_margin_pct
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_qr_pool_health(
  p_shop_id uuid,
  p_branch_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'active_on_floor', COUNT(*) FILTER (
      WHERE t.status = 'assigned' AND EXISTS (
        SELECT 1 FROM public.dress_items di
        WHERE di.active_qr_tag_id = t.id AND di.status IN ('available', 'reserved')
      )
    ),
    'pending_unclip', COUNT(*) FILTER (
      WHERE t.status = 'assigned' AND EXISTS (
        SELECT 1 FROM public.dress_items di
        WHERE di.active_qr_tag_id = t.id AND di.status = 'sold'
      )
    ),
    'free_reusable', COUNT(*) FILTER (WHERE t.status = 'available'),
    'lost_or_damaged', COUNT(*) FILTER (WHERE t.status IN ('lost', 'damaged', 'retired')),
    'total_tags', COUNT(*)
  )
  FROM public.qr_tags t
  WHERE t.shop_id = p_shop_id;
$$;

CREATE OR REPLACE FUNCTION public.get_scan_to_sale_analytics(
  p_shop_id uuid,
  p_branch_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_high_scans_low_sales jsonb;
  v_fast_movers jsonb;
  v_dead_stock jsonb;
BEGIN
  SELECT COALESCE(jsonb_agg(row_to_json(x)), '[]'::jsonb) INTO v_high_scans_low_sales
  FROM (
    SELECT
      dv.id AS variant_id,
      dv.color_label,
      dg.group_code,
      dg.title AS group_title,
      dv.retail_price,
      COALESCE(SUM(vds.scan_count), 0)::int AS scan_count,
      COUNT(DISTINCT di.id) FILTER (WHERE di.status = 'sold')::int AS sold_count,
      COUNT(DISTINCT di.id) FILTER (WHERE di.status = 'available')::int AS available_count
    FROM public.design_variants dv
    JOIN public.dress_groups dg ON dg.id = dv.group_id
    LEFT JOIN public.variant_daily_scans vds ON vds.variant_id = dv.id AND vds.shop_id = p_shop_id
    LEFT JOIN public.dress_items di ON di.variant_id = dv.id
    WHERE dv.shop_id = p_shop_id AND dv.is_archived = false
    GROUP BY dv.id, dv.color_label, dg.group_code, dg.title, dv.retail_price
    ORDER BY scan_count DESC, sold_count ASC
    LIMIT 15
  ) x;

  SELECT COALESCE(jsonb_agg(row_to_json(x)), '[]'::jsonb) INTO v_fast_movers
  FROM (
    SELECT
      dv.id AS variant_id,
      dv.color_label,
      dg.group_code,
      dg.title AS group_title,
      dv.retail_price,
      COUNT(DISTINCT di.id) FILTER (WHERE di.status = 'sold')::int AS sold_count,
      COUNT(DISTINCT di.id) FILTER (WHERE di.status = 'available')::int AS available_count
    FROM public.design_variants dv
    JOIN public.dress_groups dg ON dg.id = dv.group_id
    LEFT JOIN public.dress_items di ON di.variant_id = dv.id
    WHERE dv.shop_id = p_shop_id
    GROUP BY dv.id, dv.color_label, dg.group_code, dg.title, dv.retail_price
    HAVING COUNT(DISTINCT di.id) FILTER (WHERE di.status = 'sold') > 0
    ORDER BY sold_count DESC
    LIMIT 15
  ) x;

  SELECT COALESCE(jsonb_agg(row_to_json(x)), '[]'::jsonb) INTO v_dead_stock
  FROM (
    SELECT
      di.id AS item_id,
      dv.id AS variant_id,
      dv.color_label,
      dg.group_code,
      di.size_code,
      dv.retail_price,
      EXTRACT(DAY FROM now() - di.created_at)::int AS age_days,
      CASE
        WHEN now() - di.created_at >= interval '90 days' THEN '90+'
        WHEN now() - di.created_at >= interval '60 days' THEN '60+'
        WHEN now() - di.created_at >= interval '30 days' THEN '30+'
        ELSE '<30'
      END AS bucket
    FROM public.dress_items di
    JOIN public.design_variants dv ON dv.id = di.variant_id
    JOIN public.dress_groups dg ON dg.id = dv.group_id
    WHERE di.shop_id = p_shop_id
      AND di.status = 'available'
      AND dv.is_archived = false
    ORDER BY di.created_at ASC
    LIMIT 50
  ) x;

  RETURN jsonb_build_object(
    'high_scans_low_sales', v_high_scans_low_sales,
    'fast_movers', v_fast_movers,
    'dead_stock', v_dead_stock
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_store_credit_liability(
  p_shop_id uuid,
  p_branch_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH issued AS (
    SELECT COALESCE(SUM(ii.line_total), 0) AS total_issued
    FROM public.invoice_items ii
    JOIN public.invoices inv ON inv.id = ii.invoice_id
    WHERE inv.shop_id = p_shop_id AND ii.line_status = 'returned'
  ),
  redeemed AS (
    SELECT COALESCE(SUM(ip.amount), 0) AS total_redeemed
    FROM public.invoice_payments ip
    JOIN public.invoices inv ON inv.id = ip.invoice_id
    WHERE inv.shop_id = p_shop_id AND inv.status <> 'voided' AND ip.method = 'store_credit'
  )
  SELECT jsonb_build_object(
    'total_issued', issued.total_issued,
    'total_redeemed', redeemed.total_redeemed,
    'active_liability', GREATEST(0, issued.total_issued - redeemed.total_redeemed)
  )
  FROM issued, redeemed;
$$;

CREATE OR REPLACE FUNCTION public.get_staff_accountability(
  p_shop_id uuid,
  p_branch_id uuid DEFAULT NULL,
  p_from timestamptz DEFAULT (now() - interval '30 days'),
  p_to timestamptz DEFAULT now()
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(jsonb_agg(row_to_json(x)), '[]'::jsonb)
  FROM (
    SELECT
      sm.user_id,
      sm.role,
      sm.is_active,
      COUNT(inv.id) FILTER (WHERE inv.status <> 'voided')::int AS bills_closed,
      COALESCE(SUM(inv.grand_total) FILTER (WHERE inv.status <> 'voided'), 0)::numeric(12,2) AS net_revenue,
      COALESCE(
        ROUND(AVG(CASE WHEN inv.subtotal > 0 THEN (inv.discount_amount / inv.subtotal) * 100 ELSE 0 END)
              FILTER (WHERE inv.status <> 'voided'), 2),
        0
      ) AS avg_discount_pct,
      COUNT(inv.id) FILTER (WHERE inv.status = 'voided')::int AS void_count,
      COUNT(inv.id) FILTER (WHERE inv.status IN ('returned', 'partially_returned'))::int AS return_count,
      (
        SELECT COUNT(*)::int FROM public.audit_logs al
        WHERE al.shop_id = p_shop_id
          AND al.actor_user_id = sm.user_id
          AND al.action = 'discount.override'
          AND al.created_at >= p_from AND al.created_at <= p_to
      ) AS override_count
    FROM public.shop_members sm
    LEFT JOIN public.invoices inv
      ON inv.shop_id = sm.shop_id
      AND inv.created_by = sm.user_id
      AND inv.created_at >= p_from AND inv.created_at <= p_to
    WHERE sm.shop_id = p_shop_id
    GROUP BY sm.user_id, sm.role, sm.is_active
    ORDER BY net_revenue DESC
  ) x;
$$;

-- ============================================================================
-- 7. Atomic Tenant Provisioning RPC (Replaces seed-shop.ts)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.provision_new_shop(
  p_shop_code text,
  p_name text,
  p_owner_user_id uuid,
  p_pin_hash text DEFAULT NULL,
  p_starter_tag_count int DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_code text := upper(btrim(p_shop_code));
  v_shop public.shops%ROWTYPE;
  v_batch jsonb := NULL;
BEGIN
  IF v_code !~ '^[A-Z0-9]{3,5}$' THEN
    RAISE EXCEPTION 'VALIDATION: shop_code must be 3-5 uppercase alphanumeric characters';
  END IF;

  INSERT INTO public.shops (shop_code, name, staff_pin_hash)
  VALUES (v_code, btrim(p_name), p_pin_hash)
  RETURNING * INTO v_shop;

  INSERT INTO public.shop_members (shop_id, branch_id, user_id, role, is_active)
  VALUES (v_shop.id, v_shop.id, p_owner_user_id, 'owner', true)
  ON CONFLICT (shop_id, user_id) DO UPDATE SET role = 'owner', is_active = true;

  INSERT INTO public.shop_policies (shop_id, invoice_prefix)
  VALUES (v_shop.id, v_code || '-')
  ON CONFLICT (shop_id) DO NOTHING;

  IF p_starter_tag_count > 0 AND p_starter_tag_count <= 200 THEN
    v_batch := public.generate_qr_batch(v_shop.id, p_starter_tag_count, p_owner_user_id);
  END IF;

  RETURN jsonb_build_object(
    'shop', to_jsonb(v_shop) - 'staff_pin_hash',
    'starter_batch', v_batch
  );
END;
$$;

REVOKE ALL ON FUNCTION public.provision_new_shop(text, text, uuid, text, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.provision_new_shop(text, text, uuid, text, int) TO service_role;
