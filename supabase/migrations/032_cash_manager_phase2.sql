-- ============================================================================
-- Migration 032: Cash Manager Phase 2 (Estimates/Alterations, Cash Drawer Day Book,
-- Quick Counter Services, Low-Stock Threshold, Suppliers & Purchase Bills)
-- ============================================================================
-- Preserves all 024/028/029/030/031 protections:
-- - No public.branches table exists; branch_id is nullable/uuid matching 022/031.
-- - Physical pieces table is public.dress_items.
-- - Zero new PostgREST write permissions.
-- - staff_pin_hash, cost_price, compensation_note remain strictly revoked.
-- - suppliers, purchase_bills, supplier_payments: ALL privileges revoked from
--   PUBLIC, anon, authenticated (owner/admin access strictly via service_role).
-- - All new RPCs are SECURITY DEFINER, SET search_path = public, pg_temp,
--   REVOKE ALL FROM PUBLIC, anon, authenticated, GRANT EXECUTE TO service_role.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. public.shops: estimate sequence & cash-out PIN threshold
-- ----------------------------------------------------------------------------
ALTER TABLE public.shops
  ADD COLUMN IF NOT EXISTS next_estimate_seq integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS max_cash_out_without_pin numeric(12,2) NOT NULL DEFAULT 1000;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shops_max_cash_out_without_pin_check') THEN
    ALTER TABLE public.shops
      ADD CONSTRAINT shops_max_cash_out_without_pin_check
      CHECK (max_cash_out_without_pin >= 0);
  END IF;
END;
$$;

-- Safe column-level SELECT grant (staff_pin_hash remains strictly revoked)
GRANT SELECT (max_cash_out_without_pin) ON TABLE public.shops TO authenticated;

-- ----------------------------------------------------------------------------
-- 2. public.estimates & public.estimate_items
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.estimates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  estimate_number text NOT NULL,
  estimate_type text NOT NULL DEFAULT 'estimate'
    CHECK (estimate_type IN ('estimate', 'alteration')),
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'converted', 'cancelled', 'expired')),
  customer_name text,
  customer_phone text,
  pickup_at timestamptz,
  notes text,
  subtotal numeric(12,2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  discount_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  tax_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  grand_total numeric(12,2) NOT NULL DEFAULT 0 CHECK (grand_total >= 0),
  converted_invoice_id uuid REFERENCES public.invoices(id) ON DELETE SET NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  UNIQUE (shop_id, estimate_number)
);

CREATE INDEX IF NOT EXISTS idx_estimates_shop_status_created
  ON public.estimates (shop_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.estimate_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  estimate_id uuid NOT NULL REFERENCES public.estimates(id) ON DELETE CASCADE,
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  piece_id uuid REFERENCES public.dress_items(id) ON DELETE SET NULL,
  variant_id uuid REFERENCES public.design_variants(id) ON DELETE SET NULL,
  item_name text NOT NULL,
  size text,
  hsn_code text,
  qty integer NOT NULL DEFAULT 1 CHECK (qty > 0),
  unit_price numeric(12,2) NOT NULL CHECK (unit_price >= 0),
  tax_rate numeric(5,2) NOT NULL DEFAULT 5 CHECK (tax_rate >= 0),
  line_total numeric(12,2) NOT NULL CHECK (line_total >= 0),
  alteration_note text
);

CREATE INDEX IF NOT EXISTS idx_estimate_items_estimate
  ON public.estimate_items (estimate_id);

-- ----------------------------------------------------------------------------
-- 3. public.cash_drawer_entries
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cash_drawer_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  entry_type text NOT NULL CHECK (entry_type IN ('opening_float', 'cash_in', 'cash_out', 'owner_drop')),
  category text NOT NULL,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  note text NOT NULL,
  pin_verified boolean NOT NULL DEFAULT false,
  recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  recorded_by_name text,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cash_drawer_shop_branch_recorded
  ON public.cash_drawer_entries (shop_id, branch_id, recorded_at DESC);

-- ----------------------------------------------------------------------------
-- 4. public.shop_service_items
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.shop_service_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  name text NOT NULL,
  default_price numeric(12,2) NOT NULL CHECK (default_price >= 0),
  hsn_code text NOT NULL DEFAULT '998822',
  gst_rate numeric(5,2) NOT NULL DEFAULT 5 CHECK (gst_rate >= 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_shop_service_items_shop_active
  ON public.shop_service_items (shop_id, is_active);

-- ----------------------------------------------------------------------------
-- 5. public.design_variants: low_stock_threshold
-- ----------------------------------------------------------------------------
ALTER TABLE public.design_variants
  ADD COLUMN IF NOT EXISTS low_stock_threshold integer NOT NULL DEFAULT 2;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'design_variants_low_stock_threshold_check') THEN
    ALTER TABLE public.design_variants
      ADD CONSTRAINT design_variants_low_stock_threshold_check
      CHECK (low_stock_threshold >= 0);
  END IF;
END;
$$;

-- Safe column-level SELECT grant (cost_price remains strictly revoked)
GRANT SELECT (low_stock_threshold) ON TABLE public.design_variants TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. public.suppliers, public.purchase_bills, public.supplier_payments
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  name text NOT NULL,
  contact_person text,
  phone text,
  gstin text,
  city text,
  notes text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_suppliers_shop_active
  ON public.suppliers (shop_id, is_active);

CREATE TABLE IF NOT EXISTS public.purchase_bills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  branch_id uuid,
  supplier_id uuid NOT NULL REFERENCES public.suppliers(id) ON DELETE RESTRICT,
  bill_number text NOT NULL,
  bill_date date NOT NULL DEFAULT CURRENT_DATE,
  due_date date,
  subtotal numeric(12,2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  tax_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  grand_total numeric(12,2) NOT NULL DEFAULT 0 CHECK (grand_total >= 0),
  amount_paid numeric(12,2) NOT NULL DEFAULT 0 CHECK (amount_paid >= 0),
  balance_due numeric(12,2) NOT NULL DEFAULT 0 CHECK (balance_due >= 0),
  payment_status text NOT NULL DEFAULT 'unpaid'
    CHECK (payment_status IN ('paid', 'partial', 'unpaid')),
  notes text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shop_id, supplier_id, bill_number)
);

CREATE INDEX IF NOT EXISTS idx_purchase_bills_shop_status_due
  ON public.purchase_bills (shop_id, payment_status, due_date);

CREATE TABLE IF NOT EXISTS public.supplier_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  purchase_bill_id uuid NOT NULL REFERENCES public.purchase_bills(id) ON DELETE CASCADE,
  supplier_id uuid NOT NULL REFERENCES public.suppliers(id) ON DELETE RESTRICT,
  amount numeric(12,2) NOT NULL CHECK (amount > 0),
  method text NOT NULL CHECK (method IN ('cash', 'upi', 'bank_transfer', 'cheque')),
  reference_no text,
  paid_at timestamptz NOT NULL DEFAULT now(),
  recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  recorded_by_name text,
  note text
);

CREATE INDEX IF NOT EXISTS idx_supplier_payments_bill_paid
  ON public.supplier_payments (purchase_bill_id, paid_at DESC);

-- ----------------------------------------------------------------------------
-- 7. RLS & Privilege Lockdown
-- ----------------------------------------------------------------------------
ALTER TABLE public.estimates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.estimate_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cash_drawer_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shop_service_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_bills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.supplier_payments ENABLE ROW LEVEL SECURITY;

-- Zero direct PostgREST writes on counter tables
REVOKE INSERT, UPDATE, DELETE ON TABLE public.estimates FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.estimate_items FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.cash_drawer_entries FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.shop_service_items FROM PUBLIC, anon, authenticated;

-- Strict full isolation on supplier/procurement tables (server-side service_role only)
REVOKE ALL ON TABLE public.suppliers FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.purchase_bills FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.supplier_payments FROM PUBLIC, anon, authenticated;

-- Tenant-scoped SELECT policies for authenticated staff on non-sensitive tables
DROP POLICY IF EXISTS "estimates_member_select" ON public.estimates;
CREATE POLICY "estimates_member_select" ON public.estimates
  FOR SELECT TO authenticated
  USING (public.has_shop_role(shop_id, ARRAY['owner', 'admin', 'billing_manager']));

DROP POLICY IF EXISTS "estimate_items_member_select" ON public.estimate_items;
CREATE POLICY "estimate_items_member_select" ON public.estimate_items
  FOR SELECT TO authenticated
  USING (public.has_shop_role(shop_id, ARRAY['owner', 'admin', 'billing_manager']));

DROP POLICY IF EXISTS "cash_drawer_entries_member_select" ON public.cash_drawer_entries;
CREATE POLICY "cash_drawer_entries_member_select" ON public.cash_drawer_entries
  FOR SELECT TO authenticated
  USING (public.has_shop_role(shop_id, ARRAY['owner', 'admin', 'billing_manager']));

DROP POLICY IF EXISTS "shop_service_items_member_select" ON public.shop_service_items;
CREATE POLICY "shop_service_items_member_select" ON public.shop_service_items
  FOR SELECT TO authenticated
  USING (public.is_shop_member(shop_id));

-- ----------------------------------------------------------------------------
-- 8. Atomic RPCs (all service_role ONLY)
-- ----------------------------------------------------------------------------

-- 8a. create_estimate_slip
CREATE OR REPLACE FUNCTION public.create_estimate_slip(
  p_shop_id uuid,
  p_branch_id uuid,
  p_payload jsonb,
  p_actor_id uuid,
  p_actor_name text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_shop public.shops%ROWTYPE;
  v_branch_id uuid := COALESCE(p_branch_id, p_shop_id);
  v_estimate_type text := CASE WHEN (p_payload->>'estimate_type') = 'alteration' THEN 'alteration' ELSE 'estimate' END;
  v_customer_name text := NULLIF(btrim(COALESCE(p_payload->>'customer_name', '')), '');
  v_customer_phone text := NULLIF(regexp_replace(COALESCE(p_payload->>'customer_phone', ''), '[^0-9]', '', 'g'), '');
  v_pickup_at timestamptz := NULLIF(btrim(COALESCE(p_payload->>'pickup_at', '')), '')::timestamptz;
  v_expires_at timestamptz := NULLIF(btrim(COALESCE(p_payload->>'expires_at', '')), '')::timestamptz;
  v_notes text := NULLIF(btrim(COALESCE(p_payload->>'notes', '')), '');
  v_discount numeric(12,2) := GREATEST(0, ROUND(COALESCE((p_payload->>'discount_amount')::numeric, 0), 2));
  v_seq int;
  v_est_no text;
  v_line jsonb;
  v_prepared jsonb := '[]'::jsonb;
  v_piece_id uuid;
  v_item public.dress_items%ROWTYPE;
  v_variant public.design_variants%ROWTYPE;
  v_item_name text;
  v_size text;
  v_hsn text;
  v_qty int;
  v_unit_price numeric(12,2);
  v_tax_rate numeric(5,2);
  v_alt_note text;
  v_gross numeric(12,2);
  v_line_tax numeric(12,2);
  v_line_total numeric(12,2);
  v_subtotal numeric(12,2) := 0;
  v_tax_total numeric(12,2) := 0;
  v_grand_total numeric(12,2) := 0;
  v_est public.estimates%ROWTYPE;
  v_items_json jsonb := '[]'::jsonb;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'FORBIDDEN: service_role required';
  END IF;

  IF jsonb_typeof(p_payload->'items') <> 'array' OR jsonb_array_length(p_payload->'items') = 0 THEN
    RAISE EXCEPTION 'VALIDATION: Estimate must contain at least one item';
  END IF;

  IF v_customer_phone IS NOT NULL AND char_length(v_customer_phone) > 10 THEN
    v_customer_phone := right(v_customer_phone, 10);
  END IF;

  SELECT * INTO v_shop FROM public.shops WHERE id = p_shop_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Shop not found';
  END IF;

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_payload->'items') LOOP
    v_piece_id := COALESCE(
      NULLIF(v_line->>'piece_id', ''),
      NULLIF(v_line->>'dress_item_id', '')
    )::uuid;
    v_alt_note := NULLIF(btrim(COALESCE(v_line->>'alteration_note', '')), '');

    IF v_piece_id IS NOT NULL THEN
      SELECT * INTO v_item
      FROM public.dress_items
      WHERE id = v_piece_id AND shop_id = p_shop_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'NOT_FOUND: Dress item % not found in this shop', v_piece_id;
      END IF;
      IF v_item.status <> 'available' THEN
        RAISE EXCEPTION 'CONFLICT: ITEM_UNAVAILABLE — Dress item % is %', v_item.id, v_item.status;
      END IF;

      SELECT * INTO v_variant
      FROM public.design_variants
      WHERE id = v_item.variant_id AND shop_id = p_shop_id;

      IF NOT FOUND OR COALESCE(v_variant.approval_status, 'approved') <> 'approved' THEN
        RAISE EXCEPTION 'CONFLICT: VARIANT_NOT_APPROVED — Design % is not approved for sale', COALESCE(v_variant.color_label, v_piece_id::text);
      END IF;

      v_qty := 1;
      v_unit_price := ROUND(v_variant.retail_price, 2);
      v_item_name := COALESCE(NULLIF(btrim(COALESCE(v_line->>'item_name', v_line->>'description', '')), ''), v_variant.color_label);
      v_size := v_item.size_code;
      v_hsn := COALESCE(NULLIF(btrim(v_variant.hsn_code), ''), NULLIF(btrim(COALESCE(v_line->>'hsn_code', '')), ''));
      v_tax_rate := CASE WHEN v_shop.billing_mode = 'tax_invoice' THEN COALESCE(v_variant.tax_rate, 0) ELSE 0 END;
    ELSE
      v_variant := NULL;
      v_qty := GREATEST(1, COALESCE((v_line->>'qty')::int, 1));
      v_unit_price := ROUND(COALESCE((v_line->>'unit_price')::numeric, 0), 2);
      v_item_name := NULLIF(btrim(COALESCE(v_line->>'item_name', v_line->>'description', '')), '');
      v_size := NULLIF(btrim(COALESCE(v_line->>'size', '')), '');
      v_hsn := NULLIF(btrim(COALESCE(v_line->>'hsn_code', '')), '');
      v_tax_rate := CASE WHEN v_shop.billing_mode = 'tax_invoice' THEN GREATEST(0, COALESCE((v_line->>'tax_rate')::numeric, 5)) ELSE 0 END;

      IF v_item_name IS NULL OR v_unit_price < 0 THEN
        RAISE EXCEPTION 'VALIDATION: Invalid custom/service line item on estimate';
      END IF;
    END IF;

    v_gross := ROUND(v_unit_price * v_qty, 2);
    IF v_shop.billing_mode = 'tax_invoice' AND v_tax_rate > 0 THEN
      IF v_shop.is_tax_inclusive THEN
        v_line_tax := ROUND(v_gross * v_tax_rate / (100.0 + v_tax_rate), 2);
        v_line_total := v_gross;
      ELSE
        v_line_tax := ROUND(v_gross * v_tax_rate / 100.0, 2);
        v_line_total := v_gross + v_line_tax;
      END IF;
    ELSE
      v_line_tax := 0;
      v_line_total := v_gross;
    END IF;

    v_subtotal := v_subtotal + v_gross;
    v_tax_total := v_tax_total + v_line_tax;
    v_grand_total := v_grand_total + v_line_total;

    v_prepared := v_prepared || jsonb_build_array(
      jsonb_build_object(
        'piece_id', v_piece_id,
        'variant_id', CASE WHEN v_piece_id IS NOT NULL THEN v_variant.id ELSE NULL END,
        'item_name', v_item_name,
        'size', v_size,
        'hsn_code', v_hsn,
        'qty', v_qty,
        'unit_price', v_unit_price,
        'tax_rate', v_tax_rate,
        'line_total', v_line_total,
        'alteration_note', v_alt_note
      )
    );
  END LOOP;

  IF v_discount > v_grand_total THEN
    RAISE EXCEPTION 'VALIDATION: Discount exceeds estimate total';
  END IF;
  v_grand_total := ROUND(v_grand_total - v_discount, 2);

  v_seq := COALESCE(v_shop.next_estimate_seq, 1);
  UPDATE public.shops SET next_estimate_seq = v_seq + 1 WHERE id = p_shop_id;
  v_est_no := 'EST-' || v_shop.shop_code || '-' || lpad(v_seq::text, GREATEST(5, char_length(v_seq::text)), '0');

  INSERT INTO public.estimates (
    shop_id, branch_id, estimate_number, estimate_type, status,
    customer_name, customer_phone, pickup_at, notes,
    subtotal, discount_amount, tax_amount, grand_total,
    created_by, created_by_name, expires_at
  )
  VALUES (
    p_shop_id, v_branch_id, v_est_no, v_estimate_type, 'open',
    v_customer_name, v_customer_phone, v_pickup_at, v_notes,
    v_subtotal, v_discount, v_tax_total, v_grand_total,
    p_actor_id, NULLIF(btrim(COALESCE(p_actor_name, '')), ''), v_expires_at
  )
  RETURNING * INTO v_est;

  FOR v_line IN SELECT * FROM jsonb_array_elements(v_prepared) LOOP
    INSERT INTO public.estimate_items (
      estimate_id, shop_id, piece_id, variant_id,
      item_name, size, hsn_code, qty, unit_price, tax_rate, line_total, alteration_note
    )
    VALUES (
      v_est.id, p_shop_id,
      NULLIF(v_line->>'piece_id', '')::uuid,
      NULLIF(v_line->>'variant_id', '')::uuid,
      v_line->>'item_name',
      NULLIF(v_line->>'size', ''),
      NULLIF(v_line->>'hsn_code', ''),
      (v_line->>'qty')::int,
      (v_line->>'unit_price')::numeric,
      (v_line->>'tax_rate')::numeric,
      (v_line->>'line_total')::numeric,
      NULLIF(v_line->>'alteration_note', '')
    );
  END LOOP;

  SELECT COALESCE(jsonb_agg(to_jsonb(ei)), '[]'::jsonb)
  INTO v_items_json
  FROM public.estimate_items ei
  WHERE ei.estimate_id = v_est.id;

  RETURN to_jsonb(v_est) || jsonb_build_object('items', v_items_json);
END;
$$;

REVOKE ALL ON FUNCTION public.create_estimate_slip(uuid, uuid, jsonb, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_estimate_slip(uuid, uuid, jsonb, uuid, text) TO service_role;

-- 8b. convert_estimate_to_invoice
CREATE OR REPLACE FUNCTION public.convert_estimate_to_invoice(
  p_shop_id uuid,
  p_estimate_id uuid,
  p_payload jsonb,
  p_actor_id uuid,
  p_discount_override_verified boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_est public.estimates%ROWTYPE;
  v_ei public.estimate_items%ROWTYPE;
  v_items jsonb := '[]'::jsonb;
  v_merged jsonb;
  v_inv_res jsonb;
  v_inv_id uuid;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'FORBIDDEN: service_role required';
  END IF;

  SELECT * INTO v_est
  FROM public.estimates
  WHERE id = p_estimate_id AND shop_id = p_shop_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Estimate not found in this shop';
  END IF;

  IF v_est.status <> 'open' THEN
    RAISE EXCEPTION 'CONFLICT: ESTIMATE_NOT_OPEN — Estimate % is already %', v_est.estimate_number, v_est.status;
  END IF;

  FOR v_ei IN
    SELECT * FROM public.estimate_items
    WHERE estimate_id = v_est.id
    ORDER BY id ASC
  LOOP
    IF v_ei.piece_id IS NOT NULL THEN
      v_items := v_items || jsonb_build_array(
        jsonb_build_object(
          'dress_item_id', v_ei.piece_id,
          'description', v_ei.item_name,
          'hsn_code', v_ei.hsn_code,
          'qty', 1
        )
      );
    ELSE
      v_items := v_items || jsonb_build_array(
        jsonb_build_object(
          'description', v_ei.item_name,
          'hsn_code', v_ei.hsn_code,
          'qty', v_ei.qty,
          'unit_price', v_ei.unit_price,
          'tax_rate', v_ei.tax_rate
        )
      );
    END IF;
  END LOOP;

  IF jsonb_array_length(v_items) = 0 THEN
    RAISE EXCEPTION 'VALIDATION: Estimate has no items to convert';
  END IF;

  v_merged := jsonb_build_object(
    'branch_id', COALESCE(NULLIF(p_payload->>'branch_id', ''), v_est.branch_id::text),
    'customer_name', COALESCE(NULLIF(btrim(COALESCE(p_payload->>'customer_name', '')), ''), v_est.customer_name),
    'customer_phone', COALESCE(NULLIF(btrim(COALESCE(p_payload->>'customer_phone', '')), ''), v_est.customer_phone),
    'discount_amount', COALESCE((p_payload->>'discount_amount')::numeric, v_est.discount_amount, 0)
  ) || COALESCE(p_payload, '{}'::jsonb) || jsonb_build_object('items', v_items);

  v_inv_res := public.create_checkout_invoice(
    p_shop_id,
    v_merged,
    p_actor_id,
    COALESCE(p_discount_override_verified, false)
  );

  v_inv_id := NULLIF(v_inv_res->>'invoice_id', '')::uuid;

  UPDATE public.estimates
  SET status = 'converted',
      converted_invoice_id = v_inv_id
  WHERE id = v_est.id;

  RETURN v_inv_res || jsonb_build_object(
    'estimate_id', v_est.id,
    'estimate_number', v_est.estimate_number
  );
END;
$$;

REVOKE ALL ON FUNCTION public.convert_estimate_to_invoice(uuid, uuid, jsonb, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.convert_estimate_to_invoice(uuid, uuid, jsonb, uuid, boolean) TO service_role;

-- 8c. cancel_estimate_slip
CREATE OR REPLACE FUNCTION public.cancel_estimate_slip(
  p_shop_id uuid,
  p_branch_id uuid,
  p_estimate_id uuid,
  p_actor_id uuid,
  p_role text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_est public.estimates%ROWTYPE;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'FORBIDDEN: service_role required';
  END IF;

  SELECT * INTO v_est
  FROM public.estimates
  WHERE id = p_estimate_id AND shop_id = p_shop_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Estimate not found in this shop';
  END IF;

  IF COALESCE(p_role, '') <> 'owner' AND p_branch_id IS NOT NULL AND v_est.branch_id <> p_branch_id THEN
    RAISE EXCEPTION 'FORBIDDEN: Cannot cancel an estimate from another branch';
  END IF;

  IF v_est.status <> 'open' THEN
    RAISE EXCEPTION 'CONFLICT: ESTIMATE_NOT_OPEN — Estimate % is already %', v_est.estimate_number, v_est.status;
  END IF;

  UPDATE public.estimates
  SET status = 'cancelled'
  WHERE id = v_est.id
  RETURNING * INTO v_est;

  RETURN to_jsonb(v_est);
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_estimate_slip(uuid, uuid, uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_estimate_slip(uuid, uuid, uuid, uuid, text) TO service_role;

-- 8d. record_cash_drawer_entry
CREATE OR REPLACE FUNCTION public.record_cash_drawer_entry(
  p_shop_id uuid,
  p_branch_id uuid,
  p_entry_type text,
  p_category text,
  p_amount numeric,
  p_note text,
  p_pin_verified boolean,
  p_actor_id uuid,
  p_actor_name text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.cash_drawer_entries%ROWTYPE;
  v_actor_role text;
  v_cat text := NULLIF(btrim(COALESCE(p_category, '')), '');
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_amt numeric(12,2) := ROUND(COALESCE(p_amount, 0), 2);
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'FORBIDDEN: service_role required';
  END IF;

  IF p_entry_type NOT IN ('opening_float', 'cash_in', 'cash_out', 'owner_drop') THEN
    RAISE EXCEPTION 'VALIDATION: Invalid cash drawer entry_type';
  END IF;
  IF v_amt <= 0 THEN
    RAISE EXCEPTION 'VALIDATION: Amount must be greater than zero';
  END IF;
  IF v_cat IS NULL OR v_note IS NULL THEN
    RAISE EXCEPTION 'VALIDATION: Category and note are required';
  END IF;

  INSERT INTO public.cash_drawer_entries (
    shop_id, branch_id, entry_type, category, amount, note,
    pin_verified, recorded_by, recorded_by_name, recorded_at
  )
  VALUES (
    p_shop_id, COALESCE(p_branch_id, p_shop_id), p_entry_type, v_cat, v_amt, v_note,
    COALESCE(p_pin_verified, false), p_actor_id, NULLIF(btrim(COALESCE(p_actor_name, '')), ''), now()
  )
  RETURNING * INTO v_row;

  SELECT sm.role INTO v_actor_role
  FROM public.shop_members sm
  WHERE sm.shop_id = p_shop_id AND sm.user_id = p_actor_id
  LIMIT 1;

  IF v_actor_role IS NULL OR v_actor_role NOT IN ('salesperson', 'billing_manager', 'admin', 'owner') THEN
    v_actor_role := 'system';
  END IF;

  INSERT INTO public.audit_logs (
    shop_id, branch_id, actor_user_id, actor_role, action,
    entity_type, entity_id, after_json, reason
  )
  VALUES (
    p_shop_id, v_row.branch_id, p_actor_id, v_actor_role,
    'cash_drawer_' || p_entry_type,
    'cash_drawer_entry', v_row.id::text,
    jsonb_build_object(
      'entry_type', v_row.entry_type,
      'category', v_row.category,
      'amount', v_row.amount,
      'pin_verified', v_row.pin_verified,
      'recorded_by_name', v_row.recorded_by_name
    ),
    v_row.note
  );

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.record_cash_drawer_entry(uuid, uuid, text, text, numeric, text, boolean, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_cash_drawer_entry(uuid, uuid, text, text, numeric, text, boolean, uuid, text) TO service_role;

-- 8e. create_purchase_bill
CREATE OR REPLACE FUNCTION public.create_purchase_bill(
  p_shop_id uuid,
  p_branch_id uuid,
  p_supplier_id uuid,
  p_bill_number text,
  p_bill_date date,
  p_due_date date,
  p_subtotal numeric,
  p_tax_amount numeric,
  p_grand_total numeric,
  p_initial_paid numeric,
  p_initial_method text,
  p_initial_ref text,
  p_notes text,
  p_actor_id uuid,
  p_actor_name text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_bill_no text := NULLIF(btrim(COALESCE(p_bill_number, '')), '');
  v_subtotal numeric(12,2) := ROUND(COALESCE(p_subtotal, 0), 2);
  v_tax numeric(12,2) := ROUND(COALESCE(p_tax_amount, 0), 2);
  v_grand numeric(12,2) := ROUND(COALESCE(p_grand_total, 0), 2);
  v_paid numeric(12,2) := ROUND(COALESCE(p_initial_paid, 0), 2);
  v_balance numeric(12,2);
  v_status text;
  v_bill public.purchase_bills%ROWTYPE;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'FORBIDDEN: service_role required';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.suppliers WHERE id = p_supplier_id AND shop_id = p_shop_id) THEN
    RAISE EXCEPTION 'NOT_FOUND: Supplier not found in this shop';
  END IF;
  IF v_bill_no IS NULL THEN
    RAISE EXCEPTION 'VALIDATION: bill_number is required';
  END IF;
  IF v_subtotal < 0 OR v_tax < 0 OR v_grand < 0 OR v_paid < 0 THEN
    RAISE EXCEPTION 'VALIDATION: Amounts cannot be negative';
  END IF;
  IF v_paid > v_grand + 0.01 THEN
    RAISE EXCEPTION 'VALIDATION: Initial paid amount exceeds grand total';
  END IF;

  v_balance := ROUND(GREATEST(0, v_grand - v_paid), 2);
  IF v_balance <= 0.01 THEN
    v_balance := 0;
    v_paid := v_grand;
    v_status := 'paid';
  ELSIF v_paid > 0 THEN
    v_status := 'partial';
  ELSE
    v_status := 'unpaid';
  END IF;

  INSERT INTO public.purchase_bills (
    shop_id, branch_id, supplier_id, bill_number, bill_date, due_date,
    subtotal, tax_amount, grand_total, amount_paid, balance_due,
    payment_status, notes, created_by
  )
  VALUES (
    p_shop_id, p_branch_id, p_supplier_id, v_bill_no, COALESCE(p_bill_date, CURRENT_DATE), p_due_date,
    v_subtotal, v_tax, v_grand, v_paid, v_balance,
    v_status, NULLIF(btrim(COALESCE(p_notes, '')), ''), p_actor_id
  )
  RETURNING * INTO v_bill;

  IF v_paid > 0 THEN
    IF COALESCE(p_initial_method, '') NOT IN ('cash', 'upi', 'bank_transfer', 'cheque') THEN
      RAISE EXCEPTION 'VALIDATION: Invalid initial payment method';
    END IF;
    INSERT INTO public.supplier_payments (
      shop_id, purchase_bill_id, supplier_id, amount, method,
      reference_no, paid_at, recorded_by, recorded_by_name, note
    )
    VALUES (
      p_shop_id, v_bill.id, p_supplier_id, v_paid, p_initial_method,
      NULLIF(btrim(COALESCE(p_initial_ref, '')), ''), now(), p_actor_id,
      NULLIF(btrim(COALESCE(p_actor_name, '')), ''), 'Initial payment on bill entry'
    );
  END IF;

  RETURN to_jsonb(v_bill);
END;
$$;

REVOKE ALL ON FUNCTION public.create_purchase_bill(uuid, uuid, uuid, text, date, date, numeric, numeric, numeric, numeric, text, text, text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_purchase_bill(uuid, uuid, uuid, text, date, date, numeric, numeric, numeric, numeric, text, text, text, uuid, text) TO service_role;

-- 8f. record_supplier_payment
CREATE OR REPLACE FUNCTION public.record_supplier_payment(
  p_shop_id uuid,
  p_purchase_bill_id uuid,
  p_amount numeric,
  p_method text,
  p_reference_no text,
  p_note text,
  p_actor_id uuid,
  p_actor_name text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_bill public.purchase_bills%ROWTYPE;
  v_amt numeric(12,2) := ROUND(COALESCE(p_amount, 0), 2);
  v_pay public.supplier_payments%ROWTYPE;
  v_new_paid numeric(12,2);
  v_new_balance numeric(12,2);
  v_new_status text;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'FORBIDDEN: service_role required';
  END IF;

  IF p_method NOT IN ('cash', 'upi', 'bank_transfer', 'cheque') THEN
    RAISE EXCEPTION 'VALIDATION: Invalid payment method';
  END IF;
  IF v_amt <= 0 THEN
    RAISE EXCEPTION 'VALIDATION: Payment amount must be greater than zero';
  END IF;

  SELECT * INTO v_bill
  FROM public.purchase_bills
  WHERE id = p_purchase_bill_id AND shop_id = p_shop_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Purchase bill not found in this shop';
  END IF;
  IF v_bill.balance_due <= 0.01 THEN
    RAISE EXCEPTION 'CONFLICT: Purchase bill is already settled';
  END IF;
  IF v_amt > v_bill.balance_due + 0.01 THEN
    RAISE EXCEPTION 'VALIDATION: Payment amount (%) exceeds balance due (%)', v_amt, v_bill.balance_due;
  END IF;

  INSERT INTO public.supplier_payments (
    shop_id, purchase_bill_id, supplier_id, amount, method,
    reference_no, paid_at, recorded_by, recorded_by_name, note
  )
  VALUES (
    p_shop_id, v_bill.id, v_bill.supplier_id, v_amt, p_method,
    NULLIF(btrim(COALESCE(p_reference_no, '')), ''), now(), p_actor_id,
    NULLIF(btrim(COALESCE(p_actor_name, '')), ''), NULLIF(btrim(COALESCE(p_note, '')), '')
  )
  RETURNING * INTO v_pay;

  v_new_paid := ROUND(COALESCE(v_bill.amount_paid, 0) + v_amt, 2);
  v_new_balance := ROUND(GREATEST(0, v_bill.grand_total - v_new_paid), 2);
  IF v_new_balance <= 0.01 THEN
    v_new_balance := 0;
    v_new_paid := v_bill.grand_total;
    v_new_status := 'paid';
  ELSE
    v_new_status := 'partial';
  END IF;

  UPDATE public.purchase_bills
  SET amount_paid = v_new_paid,
      balance_due = v_new_balance,
      payment_status = v_new_status
  WHERE id = v_bill.id
  RETURNING * INTO v_bill;

  RETURN jsonb_build_object(
    'bill', to_jsonb(v_bill),
    'payment', to_jsonb(v_pay)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_supplier_payment(uuid, uuid, numeric, text, text, text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_supplier_payment(uuid, uuid, numeric, text, text, text, uuid, text) TO service_role;
