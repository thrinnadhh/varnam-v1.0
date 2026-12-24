-- ============================================================================
-- Migration 031: Cash Manager Phase 1 (Partial/Advance Payments, Settlements,
-- HSN/GST Split & Over-Refund Protection)
-- ============================================================================
-- Preserves all 024/028/029/030 protections:
-- - Zero new PostgREST write permissions.
-- - staff_pin_hash, cost_price, compensation_note remain strictly revoked.
-- - All new/updated RPCs are SECURITY DEFINER, SET search_path = public, pg_temp,
--   REVOKE ALL FROM PUBLIC, anon, authenticated, GRANT EXECUTE TO service_role.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. public.shops: Partial payment, printer & GST state settings
-- ----------------------------------------------------------------------------
ALTER TABLE public.shops
  ADD COLUMN IF NOT EXISTS allow_partial_payments boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS partial_payment_min_pct numeric(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS default_due_days integer NOT NULL DEFAULT 7,
  ADD COLUMN IF NOT EXISTS receipt_paper_width text NOT NULL DEFAULT '80mm',
  ADD COLUMN IF NOT EXISTS shop_state_code text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shops_partial_payment_min_pct_check') THEN
    ALTER TABLE public.shops
      ADD CONSTRAINT shops_partial_payment_min_pct_check
      CHECK (partial_payment_min_pct >= 0 AND partial_payment_min_pct <= 100);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shops_default_due_days_check') THEN
    ALTER TABLE public.shops
      ADD CONSTRAINT shops_default_due_days_check
      CHECK (default_due_days >= 0 AND default_due_days <= 365);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shops_receipt_paper_width_check') THEN
    ALTER TABLE public.shops
      ADD CONSTRAINT shops_receipt_paper_width_check
      CHECK (receipt_paper_width IN ('58mm', '80mm', 'a4'));
  END IF;
END;
$$;

-- Safe column-level SELECT grant (staff_pin_hash remains strictly revoked)
GRANT SELECT (
  allow_partial_payments,
  partial_payment_min_pct,
  default_due_days,
  receipt_paper_width,
  shop_state_code
) ON TABLE public.shops TO authenticated;

-- ----------------------------------------------------------------------------
-- 2. public.invoices: Payment status, dues tracking & GST supply metadata
-- ----------------------------------------------------------------------------
ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'paid',
  ADD COLUMN IF NOT EXISTS amount_paid numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS balance_due numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS due_at timestamptz,
  ADD COLUMN IF NOT EXISTS settled_at timestamptz,
  ADD COLUMN IF NOT EXISTS payment_note text,
  ADD COLUMN IF NOT EXISTS supply_type text NOT NULL DEFAULT 'intra_state',
  ADD COLUMN IF NOT EXISTS customer_gstin text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_payment_status_check') THEN
    ALTER TABLE public.invoices
      ADD CONSTRAINT invoices_payment_status_check
      CHECK (payment_status IN ('paid', 'partial', 'unpaid', 'voided'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_supply_type_check') THEN
    ALTER TABLE public.invoices
      ADD CONSTRAINT invoices_supply_type_check
      CHECK (supply_type IN ('intra_state', 'inter_state'));
  END IF;
END;
$$;

-- Backfill existing rows safely
UPDATE public.invoices
SET amount_paid = grand_total,
    balance_due = 0,
    payment_status = 'paid',
    settled_at = COALESCE(settled_at, created_at)
WHERE status <> 'voided'
  AND amount_paid = 0
  AND balance_due = 0;

UPDATE public.invoices
SET payment_status = 'voided',
    balance_due = 0
WHERE status = 'voided'
  AND payment_status <> 'voided';

CREATE INDEX IF NOT EXISTS idx_invoices_shop_due
  ON public.invoices (shop_id, balance_due, due_at)
  WHERE balance_due > 0 AND status <> 'voided';

-- ----------------------------------------------------------------------------
-- 3. public.invoice_payments: Settlement & collection audit fields
-- ----------------------------------------------------------------------------
-- Note: No public.branches table exists; branch_id is nullable uuid matching invoices.branch_id.
ALTER TABLE public.invoice_payments
  ADD COLUMN IF NOT EXISTS paid_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS branch_id uuid,
  ADD COLUMN IF NOT EXISTS collected_by uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS collected_by_name text,
  ADD COLUMN IF NOT EXISTS is_settlement boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS note text;

UPDATE public.invoice_payments ip
SET paid_at = COALESCE(ip.created_at, inv.created_at),
    branch_id = COALESCE(inv.branch_id, inv.shop_id)
FROM public.invoices inv
WHERE inv.id = ip.invoice_id
  AND ip.branch_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_invoice_payments_paid_at
  ON public.invoice_payments (paid_at DESC);

CREATE INDEX IF NOT EXISTS idx_invoice_payments_branch_paid
  ON public.invoice_payments (branch_id, paid_at DESC);

-- ----------------------------------------------------------------------------
-- 4. HSN & CGST/SGST/IGST columns on design_variants & invoice_items
-- ----------------------------------------------------------------------------
ALTER TABLE public.design_variants
  ADD COLUMN IF NOT EXISTS hsn_code text;

-- Safe column-level SELECT grant (cost_price remains strictly revoked)
GRANT SELECT (hsn_code) ON TABLE public.design_variants TO authenticated;

ALTER TABLE public.invoice_items
  ADD COLUMN IF NOT EXISTS hsn_code text,
  ADD COLUMN IF NOT EXISTS cgst_amount numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS sgst_amount numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS igst_amount numeric(12,2) NOT NULL DEFAULT 0;

-- ----------------------------------------------------------------------------
-- 5. Upgrade public.create_checkout_invoice (partial payments + HSN/GST split)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_checkout_invoice(
  p_shop_id uuid,
  p_payload jsonb,
  p_actor_id uuid DEFAULT NULL,
  p_discount_override_verified boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := COALESCE(auth.uid(), p_actor_id);
  v_shop public.shops%ROWTYPE;
  v_branch_id uuid := COALESCE(NULLIF(p_payload->>'branch_id', '')::uuid, p_shop_id);
  v_idem_key text := NULLIF(btrim(COALESCE(p_payload->>'idempotency_key', '')), '');
  v_existing public.invoices%ROWTYPE;
  v_item_ids uuid[];
  v_raw_item_count int;
  v_locked_count int;
  v_line jsonb;
  v_lines_prepared jsonb := '[]'::jsonb;
  v_line_count int;
  v_idx int := 0;
  v_dress_item public.dress_items%ROWTYPE;
  v_variant public.design_variants%ROWTYPE;
  v_tag public.qr_tags%ROWTYPE;
  v_dress_item_id uuid;
  v_qty int;
  v_unit_price numeric(10,2);
  v_line_disc numeric(10,2);
  v_gross numeric(10,2);
  v_net_before_bill numeric(10,2);
  v_tax_rate numeric(5,2);
  v_hsn text;
  v_desc text;
  v_size text;
  v_subtotal numeric(10,2) := 0;
  v_line_disc_total numeric(10,2) := 0;
  v_net_total numeric(10,2) := 0;
  v_bill_disc numeric(10,2) := COALESCE((p_payload->>'bill_discount_amount')::numeric, (p_payload->>'discount_amount')::numeric, 0);
  v_manual_disc numeric(12,2) := 0;
  v_manual_disc_pct numeric(7,2) := 0;
  v_coupon_code_raw text := NULLIF(UPPER(btrim(COALESCE(p_payload->>'coupon_code', ''))), '');
  v_coupon public.shop_coupons%ROWTYPE;
  v_coupon_id uuid := NULL;
  v_coupon_code text := NULL;
  v_coupon_disc numeric(12,2) := 0;
  v_total_bill_disc numeric(12,2) := 0;
  v_disc_type text := NULLIF(btrim(p_payload->>'discount_type'), '');
  v_disc_val numeric(12,2) := COALESCE((p_payload->>'discount_value')::numeric, v_bill_disc);
  v_bill_disc_remaining numeric(12,2);
  v_bill_disc_share numeric(12,2);
  v_after_bill_disc numeric(12,2);
  v_line_tax numeric(10,2);
  v_cgst numeric(12,2);
  v_sgst numeric(12,2);
  v_igst numeric(12,2);
  v_line_total numeric(10,2);
  v_tax_total numeric(10,2) := 0;
  v_grand_total numeric(10,2) := 0;
  v_supply_type text := CASE WHEN (p_payload->>'supply_type') = 'inter_state' THEN 'inter_state' ELSE 'intra_state' END;
  v_payment_note text := NULLIF(btrim(COALESCE(p_payload->>'payment_note', '')), '');
  v_collected_by_name text := NULLIF(btrim(COALESCE(p_payload->>'collected_by_name', '')), '');
  v_due_at_raw text := NULLIF(btrim(COALESCE(p_payload->>'due_at', '')), '');
  v_due_at timestamptz := NULL;
  v_settled_at timestamptz := NULL;
  v_payment_status text := 'paid';
  v_amount_paid numeric(12,2) := 0;
  v_balance_due numeric(12,2) := 0;
  v_min_advance numeric(12,2) := 0;
  v_payment jsonb;
  v_pay_sum numeric(12,2) := 0;
  v_sc_pay_sum numeric(12,2) := 0;
  v_pay_method text;
  v_pay_amount numeric(12,2);
  v_has_upi boolean := false;
  v_has_cash boolean := false;
  v_pay_count int := 0;
  v_payment_mode text := NULLIF(btrim(p_payload->>'payment_mode'), '');
  v_inv_seq int;
  v_inv_no text;
  v_txn_id text;
  v_customer_phone text := NULLIF(regexp_replace(COALESCE(p_payload->>'customer_phone', ''), '[^0-9]', '', 'g'), '');
  v_customer_name text := NULLIF(btrim(p_payload->>'customer_name'), '');
  v_customer_email text := NULLIF(btrim(p_payload->>'customer_email'), '');
  v_customer_gstin text := NULLIF(btrim(p_payload->>'customer_gstin'), '');
  v_customer_notes text := NULLIF(btrim(p_payload->>'customer_notes'), '');
  v_is_walk_in boolean := COALESCE((p_payload->>'is_walk_in')::boolean, false);
  v_unclip_immediately boolean := COALESCE((p_payload->>'unclip_immediately')::boolean, false);
  v_salesperson_id uuid := NULLIF(p_payload->>'salesperson_id', '')::uuid;
  v_exchange_from_return_id uuid := NULLIF(p_payload->>'exchange_from_return_id', '')::uuid;
  v_customer_id uuid := NULL;
  v_cust_row public.shop_customers%ROWTYPE;
  v_new_sc_bal numeric(12,2);
  v_invoice public.invoices%ROWTYPE;
  v_pending_tags jsonb := '[]'::jsonb;
  v_short_tokens text[] := ARRAY[]::text[];
  v_variant_ids uuid[] := ARRAY[]::uuid[];
  v_group_ids uuid[] := ARRAY[]::uuid[];
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'FORBIDDEN: service_role required';
  END IF;

  -- Idempotency replay check BEFORE locking items
  IF v_idem_key IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.invoices
    WHERE shop_id = p_shop_id AND idempotency_key = v_idem_key;
    IF FOUND THEN
      RETURN jsonb_build_object(
        'invoice_id', v_existing.id,
        'transaction_id', v_existing.transaction_id,
        'invoice_number', v_existing.invoice_number,
        'public_token', v_existing.public_token,
        'subtotal', v_existing.subtotal,
        'discount_amount', v_existing.discount_amount,
        'coupon_code', v_existing.coupon_code,
        'coupon_discount_amount', v_existing.coupon_discount_amount,
        'store_credit_applied', v_existing.store_credit_applied,
        'tax_amount', v_existing.tax_amount,
        'grand_total', v_existing.grand_total,
        'payment_mode', v_existing.payment_mode,
        'payment_status', v_existing.payment_status,
        'amount_paid', v_existing.amount_paid,
        'balance_due', v_existing.balance_due,
        'due_at', v_existing.due_at,
        'settled_at', v_existing.settled_at,
        'unclipped_immediately', false,
        'pending_unclip_tags', '[]'::jsonb,
        'short_tokens', ARRAY[]::text[],
        'variant_ids', ARRAY[]::uuid[],
        'group_ids', ARRAY[]::uuid[],
        'idempotent_replay', true
      );
    END IF;
  END IF;

  IF jsonb_typeof(p_payload->'items') <> 'array' OR jsonb_array_length(p_payload->'items') = 0 THEN
    RAISE EXCEPTION 'VALIDATION: Checkout must contain at least one line item';
  END IF;

  IF jsonb_typeof(p_payload->'payments') <> 'array' THEN
    RAISE EXCEPTION 'VALIDATION: payments must be an array';
  END IF;

  IF v_bill_disc < 0 THEN
    RAISE EXCEPTION 'VALIDATION: Bill discount cannot be negative';
  END IF;

  IF v_customer_phone IS NOT NULL AND char_length(v_customer_phone) > 10 THEN
    v_customer_phone := right(v_customer_phone, 10);
  END IF;

  SELECT * INTO v_shop FROM public.shops WHERE id = p_shop_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Shop not found';
  END IF;

  SELECT
    COUNT(*),
    COALESCE(array_agg(DISTINCT (elem->>'dress_item_id')::uuid), ARRAY[]::uuid[])
  INTO v_raw_item_count, v_item_ids
  FROM jsonb_array_elements(p_payload->'items') AS elem
  WHERE NULLIF(elem->>'dress_item_id', '') IS NOT NULL;

  IF v_raw_item_count <> cardinality(v_item_ids) THEN
    RAISE EXCEPTION 'VALIDATION: Duplicate dress item found in checkout cart';
  END IF;

  IF cardinality(v_item_ids) > 0 THEN
    SELECT COUNT(*) INTO v_locked_count
    FROM (
      SELECT id FROM public.dress_items
      WHERE id = ANY (v_item_ids) AND shop_id = p_shop_id
      ORDER BY id FOR UPDATE
    ) locked;

    IF v_locked_count <> cardinality(v_item_ids) THEN
      RAISE EXCEPTION 'NOT_FOUND: One or more dress items do not belong to this shop';
    END IF;
  END IF;

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_payload->'items') LOOP
    v_dress_item_id := NULLIF(v_line->>'dress_item_id', '')::uuid;
    v_line_disc := ROUND(COALESCE((v_line->>'discount_amount')::numeric, 0), 2);

    IF v_dress_item_id IS NOT NULL THEN
      SELECT * INTO v_dress_item FROM public.dress_items WHERE id = v_dress_item_id;
      IF v_dress_item.status <> 'available' THEN
        RAISE EXCEPTION 'CONFLICT: ITEM_ALREADY_SOLD — Dress item % is already %', v_dress_item.id, v_dress_item.status;
      END IF;

      SELECT * INTO v_variant FROM public.design_variants WHERE id = v_dress_item.variant_id;
      IF COALESCE(v_variant.approval_status, 'approved') <> 'approved' THEN
        RAISE EXCEPTION 'CONFLICT: VARIANT_NOT_APPROVED — Design % is % and cannot be billed until approved', v_variant.color_label, v_variant.approval_status;
      END IF;

      SELECT * INTO v_tag FROM public.qr_tags WHERE id = v_dress_item.active_qr_tag_id;

      v_qty := 1;
      v_unit_price := ROUND(v_variant.retail_price, 2);
      v_tax_rate := CASE WHEN v_shop.billing_mode = 'tax_invoice' THEN v_variant.tax_rate ELSE 0 END;
      v_hsn := COALESCE(NULLIF(btrim(v_variant.hsn_code), ''), NULLIF(btrim(v_line->>'hsn_code'), ''));
      v_desc := COALESCE(NULLIF(btrim(v_line->>'description'), ''), v_variant.color_label);
      v_size := v_dress_item.size_code;

      v_variant_ids := array_append(v_variant_ids, v_variant.id);
      v_group_ids := array_append(v_group_ids, v_variant.group_id);
      IF v_tag.id IS NOT NULL THEN
        v_short_tokens := array_append(v_short_tokens, v_tag.short_token);
        IF NOT v_unclip_immediately THEN
          v_pending_tags := v_pending_tags || jsonb_build_array(
            jsonb_build_object(
              'tag_id', v_tag.id,
              'qr_tag_id', v_tag.id,
              'tag_code', COALESCE(v_tag.display_code, v_tag.tag_code),
              'short_token', v_tag.short_token,
              'dress_item_id', v_dress_item.id
            )
          );
        END IF;
      END IF;
    ELSE
      v_qty := COALESCE((v_line->>'qty')::int, 1);
      v_unit_price := ROUND(COALESCE((v_line->>'unit_price')::numeric, 0), 2);
      v_tax_rate := CASE WHEN v_shop.billing_mode = 'tax_invoice'
                         THEN COALESCE((v_line->>'tax_rate')::numeric, 0) ELSE 0 END;
      v_hsn := NULLIF(btrim(v_line->>'hsn_code'), '');
      v_desc := NULLIF(btrim(v_line->>'description'), '');
      v_size := NULL;
      v_variant := NULL;
      v_tag := NULL;

      IF v_desc IS NULL OR v_qty < 1 OR v_unit_price < 0 THEN
        RAISE EXCEPTION 'VALIDATION: Invalid custom add-on line item';
      END IF;
    END IF;

    v_gross := ROUND(v_unit_price * v_qty, 2);
    IF v_line_disc < 0 OR v_line_disc > v_gross THEN
      RAISE EXCEPTION 'VALIDATION: Line discount exceeds item total for %', v_desc;
    END IF;

    v_net_before_bill := v_gross - v_line_disc;
    v_subtotal := v_subtotal + v_gross;
    v_line_disc_total := v_line_disc_total + v_line_disc;
    v_net_total := v_net_total + v_net_before_bill;

    v_lines_prepared := v_lines_prepared || jsonb_build_array(
      jsonb_build_object(
        'dress_item_id', v_dress_item_id,
        'variant_id', CASE WHEN v_dress_item_id IS NOT NULL THEN v_variant.id ELSE NULL END,
        'tag_code_snapshot', CASE WHEN v_dress_item_id IS NOT NULL THEN COALESCE(v_tag.display_code, v_tag.tag_code) ELSE NULL END,
        'description', v_desc,
        'size_snapshot', v_size,
        'hsn_snapshot', v_hsn,
        'qty', v_qty,
        'unit_price', v_unit_price,
        'line_disc', v_line_disc,
        'net_before_bill', v_net_before_bill,
        'tax_rate', v_tax_rate
      )
    );
  END LOOP;

  -- Authoritative server-side manual discount cap & PIN guardrails
  v_manual_disc := ROUND(v_line_disc_total + v_bill_disc, 2);
  v_manual_disc_pct := CASE WHEN v_subtotal > 0 THEN ROUND((v_manual_disc / v_subtotal) * 100.0, 2) ELSE 0 END;

  IF v_manual_disc > 0 AND NOT COALESCE(p_discount_override_verified, false) THEN
    IF COALESCE(v_shop.discount_pin_required, false) THEN
      RAISE EXCEPTION 'FORBIDDEN: DISCOUNT_PIN_REQUIRED — Manager/Owner PIN is required to apply manual discounts.';
    END IF;
    IF v_shop.max_discount_pct IS NOT NULL AND v_manual_disc_pct > v_shop.max_discount_pct THEN
      RAISE EXCEPTION 'FORBIDDEN: DISCOUNT_LIMIT_EXCEEDED — Manual discount (% pct) exceeds shop cap (% pct).', v_manual_disc_pct, v_shop.max_discount_pct;
    END IF;
  END IF;

  -- Atomic Coupon Validation & Lock
  IF v_coupon_code_raw IS NOT NULL THEN
    SELECT * INTO v_coupon
    FROM public.shop_coupons
    WHERE shop_id = p_shop_id AND UPPER(code) = v_coupon_code_raw
    FOR UPDATE;

    IF NOT FOUND OR NOT v_coupon.is_active THEN
      RAISE EXCEPTION 'VALIDATION: Coupon % is invalid or inactive', v_coupon_code_raw;
    END IF;

    IF now() < v_coupon.valid_from OR (v_coupon.valid_until IS NOT NULL AND now() > v_coupon.valid_until) THEN
      RAISE EXCEPTION 'VALIDATION: Coupon % has expired or is not active yet', v_coupon_code_raw;
    END IF;

    IF v_net_total < v_coupon.min_order_amount THEN
      RAISE EXCEPTION 'VALIDATION: Minimum bill amount for coupon % is %', v_coupon_code_raw, v_coupon.min_order_amount;
    END IF;

    IF v_coupon.max_uses IS NOT NULL AND v_coupon.usage_count >= v_coupon.max_uses THEN
      RAISE EXCEPTION 'CONFLICT: Coupon % has reached its maximum usage limit', v_coupon_code_raw;
    END IF;

    IF NOT v_coupon.allow_stacking AND v_bill_disc > 0 THEN
      RAISE EXCEPTION 'VALIDATION: Coupon % cannot be stacked with manual discount', v_coupon_code_raw;
    END IF;

    IF v_coupon.discount_type = 'percent' THEN
      v_coupon_disc := ROUND(v_net_total * (v_coupon.discount_value / 100.0), 2);
      IF v_coupon.max_discount_cap IS NOT NULL THEN
        v_coupon_disc := LEAST(v_coupon_disc, v_coupon.max_discount_cap);
      END IF;
    ELSE
      v_coupon_disc := ROUND(v_coupon.discount_value, 2);
    END IF;

    v_coupon_disc := LEAST(v_coupon_disc, v_net_total);
    v_coupon_id := v_coupon.id;
    v_coupon_code := v_coupon.code;

    UPDATE public.shop_coupons
    SET usage_count = usage_count + 1
    WHERE id = v_coupon.id;
  END IF;

  v_total_bill_disc := ROUND(v_bill_disc + v_coupon_disc, 2);
  IF v_total_bill_disc > v_net_total THEN
    RAISE EXCEPTION 'VALIDATION: Combined discount exceeds net subtotal';
  END IF;

  v_line_count := jsonb_array_length(v_lines_prepared);
  v_bill_disc_remaining := v_total_bill_disc;

  FOR v_idx IN 1..v_line_count LOOP
    v_line := v_lines_prepared->(v_idx - 1);
    v_net_before_bill := (v_line->>'net_before_bill')::numeric;
    v_tax_rate := (v_line->>'tax_rate')::numeric;

    IF v_net_total = 0 OR v_total_bill_disc = 0 THEN
      v_bill_disc_share := 0;
    ELSIF v_idx = v_line_count THEN
      v_bill_disc_share := v_bill_disc_remaining;
    ELSE
      v_bill_disc_share := LEAST(
        v_bill_disc_remaining,
        ROUND(v_total_bill_disc * (v_net_before_bill / v_net_total), 2)
      );
    END IF;
    v_bill_disc_remaining := v_bill_disc_remaining - v_bill_disc_share;
    v_after_bill_disc := v_net_before_bill - v_bill_disc_share;

    IF v_shop.billing_mode = 'tax_invoice' AND v_tax_rate > 0 THEN
      IF v_shop.is_tax_inclusive THEN
        v_line_tax := ROUND(v_after_bill_disc * v_tax_rate / (100 + v_tax_rate), 2);
        v_line_total := v_after_bill_disc;
      ELSE
        v_line_tax := ROUND(v_after_bill_disc * v_tax_rate / 100, 2);
        v_line_total := v_after_bill_disc + v_line_tax;
      END IF;
    ELSE
      v_line_tax := 0;
      v_line_total := v_after_bill_disc;
    END IF;

    IF v_supply_type = 'inter_state' THEN
      v_cgst := 0;
      v_sgst := 0;
      v_igst := v_line_tax;
    ELSE
      v_cgst := ROUND(v_line_tax / 2.0, 2);
      v_sgst := ROUND(v_line_tax - v_cgst, 2);
      v_igst := 0;
    END IF;

    v_tax_total := v_tax_total + v_line_tax;
    v_grand_total := v_grand_total + v_line_total;

    v_lines_prepared := jsonb_set(
      v_lines_prepared,
      ARRAY[(v_idx - 1)::text],
      v_line || jsonb_build_object(
        'total_disc', (v_line->>'line_disc')::numeric + v_bill_disc_share,
        'tax_amount', v_line_tax,
        'cgst_amount', v_cgst,
        'sgst_amount', v_sgst,
        'igst_amount', v_igst,
        'line_total', v_line_total,
        'net_paid_amount', v_line_total
      )
    );
  END LOOP;

  FOR v_payment IN SELECT * FROM jsonb_array_elements(p_payload->'payments') LOOP
    v_pay_method := v_payment->>'method';
    v_pay_amount := ROUND(COALESCE((v_payment->>'amount')::numeric, 0), 2);
    v_pay_count := v_pay_count + 1;

    IF v_pay_method NOT IN ('cash', 'upi', 'card', 'store_credit') OR v_pay_amount <= 0 THEN
      RAISE EXCEPTION 'VALIDATION: Invalid payment row (%)', v_pay_method;
    END IF;
    IF v_pay_method = 'upi' THEN v_has_upi := true; END IF;
    IF v_pay_method = 'cash' THEN v_has_cash := true; END IF;
    IF v_pay_method = 'store_credit' THEN v_sc_pay_sum := v_sc_pay_sum + v_pay_amount; END IF;
    v_pay_sum := v_pay_sum + v_pay_amount;
  END LOOP;

  -- Partial / Advance / Full payment enforcement
  IF v_pay_sum > v_grand_total + 0.01 THEN
    RAISE EXCEPTION 'VALIDATION: Payment total (%) exceeds grand total (%)', v_pay_sum, v_grand_total;
  END IF;

  IF v_pay_sum < v_grand_total - 0.01 THEN
    IF NOT COALESCE(v_shop.allow_partial_payments, false) THEN
      RAISE EXCEPTION 'FORBIDDEN: PARTIAL_PAYMENTS_DISABLED — Partial or advance payments are disabled in shop settings.';
    END IF;

    IF v_customer_name IS NULL OR v_customer_phone IS NULL OR char_length(v_customer_phone) <> 10 THEN
      RAISE EXCEPTION 'VALIDATION: CUSTOMER_DETAILS_REQUIRED_FOR_PARTIAL — Customer name and 10-digit phone are required for partial/unpaid bills.';
    END IF;

    IF v_due_at_raw IS NULL THEN
      RAISE EXCEPTION 'VALIDATION: DUE_DATE_REQUIRED_FOR_PARTIAL — Due date and time are required for partial/unpaid bills.';
    END IF;

    BEGIN
      v_due_at := v_due_at_raw::timestamptz;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'VALIDATION: DUE_DATE_REQUIRED_FOR_PARTIAL — Invalid due date/time value.';
    END;

    v_min_advance := ROUND(v_grand_total * COALESCE(v_shop.partial_payment_min_pct, 0) / 100.0, 2);
    IF v_pay_sum < v_min_advance - 0.01 THEN
      RAISE EXCEPTION 'VALIDATION: MINIMUM_ADVANCE_REQUIRED — Minimum advance payment of % is required (% pct of %).',
        v_min_advance, v_shop.partial_payment_min_pct, v_grand_total;
    END IF;

    v_amount_paid := ROUND(v_pay_sum, 2);
    v_balance_due := ROUND(v_grand_total - v_amount_paid, 2);
    v_payment_status := CASE WHEN v_amount_paid > 0 THEN 'partial' ELSE 'unpaid' END;
    v_settled_at := NULL;
    v_is_walk_in := false;
  ELSE
    v_amount_paid := v_grand_total;
    v_balance_due := 0;
    v_payment_status := 'paid';
    v_settled_at := now();
    v_due_at := NULL;
  END IF;

  IF v_payment_mode IS NULL THEN
    IF v_pay_count = 0 THEN
      v_payment_mode := 'pending';
    ELSIF v_pay_count = 2 AND v_has_upi AND v_has_cash THEN
      v_payment_mode := 'upi_cash';
    ELSIF v_pay_count = 1 AND v_has_upi THEN
      v_payment_mode := 'upi';
    ELSIF v_pay_count = 1 AND v_has_cash THEN
      v_payment_mode := 'cash';
    ELSIF v_pay_count = 1 THEN
      v_payment_mode := (p_payload->'payments'->0->>'method');
    ELSE
      v_payment_mode := 'mixed';
    END IF;
  END IF;

  -- Upsert or lock customer
  IF NOT v_is_walk_in AND v_customer_phone IS NOT NULL AND char_length(v_customer_phone) >= 10 THEN
    INSERT INTO public.shop_customers (shop_id, phone, name, email, gstin, notes, total_visits, total_spent, last_visit_at)
    VALUES (p_shop_id, v_customer_phone, v_customer_name, v_customer_email, v_customer_gstin, v_customer_notes, 1, v_grand_total, now())
    ON CONFLICT (shop_id, phone) DO UPDATE SET
      name = COALESCE(EXCLUDED.name, public.shop_customers.name),
      email = COALESCE(EXCLUDED.email, public.shop_customers.email),
      gstin = COALESCE(EXCLUDED.gstin, public.shop_customers.gstin),
      notes = COALESCE(EXCLUDED.notes, public.shop_customers.notes),
      total_visits = public.shop_customers.total_visits + 1,
      total_spent = public.shop_customers.total_spent + EXCLUDED.total_spent,
      last_visit_at = now()
    RETURNING id INTO v_customer_id;
  END IF;

  -- Validate & lock Store Credit wallet BEFORE creating invoice
  IF v_sc_pay_sum > 0 THEN
    IF v_customer_id IS NULL THEN
      RAISE EXCEPTION 'VALIDATION: Customer phone is required to redeem Store Credit';
    END IF;
    SELECT * INTO v_cust_row FROM public.shop_customers WHERE id = v_customer_id FOR UPDATE;
    IF COALESCE(v_cust_row.store_credit_balance, 0) < v_sc_pay_sum THEN
      RAISE EXCEPTION 'CONFLICT: Insufficient Store Credit balance (available: %, requested: %)',
        v_cust_row.store_credit_balance, v_sc_pay_sum;
    END IF;
    v_new_sc_bal := ROUND(v_cust_row.store_credit_balance - v_sc_pay_sum, 2);
    UPDATE public.shop_customers SET store_credit_balance = v_new_sc_bal WHERE id = v_customer_id;
  END IF;

  v_inv_seq := v_shop.next_invoice_seq;
  UPDATE public.shops SET next_invoice_seq = v_inv_seq + 1 WHERE id = p_shop_id;

  v_inv_no := (CASE WHEN v_shop.billing_mode = 'tax_invoice' THEN 'INV-' ELSE 'REC-' END)
    || v_shop.shop_code || '-'
    || lpad(v_inv_seq::text, GREATEST(5, char_length(v_inv_seq::text)), '0');

  v_txn_id := public.next_shop_transaction_id(p_shop_id, v_shop.shop_code);

  INSERT INTO public.invoices (
    shop_id, branch_id, transaction_id, invoice_number, invoice_type,
    customer_id, customer_name, customer_phone, customer_email, customer_gstin, customer_notes,
    is_walk_in, payment_mode, payment_status, amount_paid, balance_due, due_at, settled_at, payment_note,
    supply_type, discount_type, discount_value, salesperson_id,
    coupon_id, coupon_code, coupon_discount_amount,
    idempotency_key, store_credit_applied, exchange_from_return_id,
    subtotal, discount_amount, tax_amount, grand_total, status, created_by
  )
  VALUES (
    p_shop_id, v_branch_id, v_txn_id, v_inv_no, v_shop.billing_mode,
    v_customer_id, v_customer_name, v_customer_phone, v_customer_email, v_customer_gstin, v_customer_notes,
    v_is_walk_in, v_payment_mode, v_payment_status, v_amount_paid, v_balance_due, v_due_at, v_settled_at, v_payment_note,
    v_supply_type, v_disc_type, v_disc_val, v_salesperson_id,
    v_coupon_id, v_coupon_code, v_coupon_disc,
    v_idem_key, v_sc_pay_sum, v_exchange_from_return_id,
    v_subtotal, v_line_disc_total + v_total_bill_disc, v_tax_total, v_grand_total,
    'completed', v_actor
  )
  RETURNING * INTO v_invoice;

  IF v_sc_pay_sum > 0 AND v_customer_id IS NOT NULL THEN
    INSERT INTO public.customer_store_credit_ledger (
      shop_id, customer_id, invoice_id, return_id, entry_type, amount, balance_after, note, created_by
    )
    VALUES (
      p_shop_id, v_customer_id, v_invoice.id, v_exchange_from_return_id, 'credit_redeemed',
      -v_sc_pay_sum, v_new_sc_bal,
      'Redeemed on ' || v_txn_id,
      v_actor
    );
  END IF;

  FOR v_line IN SELECT * FROM jsonb_array_elements(v_lines_prepared) LOOP
    v_dress_item_id := NULLIF(v_line->>'dress_item_id', '')::uuid;

    INSERT INTO public.invoice_items (
      invoice_id, dress_item_id, variant_id, tag_code_snapshot,
      description_snapshot, size_snapshot, hsn_snapshot, hsn_code, qty,
      unit_price, discount_amount, tax_rate, tax_amount,
      cgst_amount, sgst_amount, igst_amount,
      line_total, net_paid_amount, line_status
    )
    VALUES (
      v_invoice.id,
      v_dress_item_id,
      NULLIF(v_line->>'variant_id', '')::uuid,
      v_line->>'tag_code_snapshot',
      v_line->>'description',
      v_line->>'size_snapshot',
      v_line->>'hsn_snapshot',
      v_line->>'hsn_snapshot',
      (v_line->>'qty')::int,
      (v_line->>'unit_price')::numeric,
      (v_line->>'total_disc')::numeric,
      (v_line->>'tax_rate')::numeric,
      (v_line->>'tax_amount')::numeric,
      (v_line->>'cgst_amount')::numeric,
      (v_line->>'sgst_amount')::numeric,
      (v_line->>'igst_amount')::numeric,
      (v_line->>'line_total')::numeric,
      (v_line->>'net_paid_amount')::numeric,
      'sold'
    );

    IF v_dress_item_id IS NOT NULL THEN
      SELECT * INTO v_dress_item FROM public.dress_items WHERE id = v_dress_item_id;

      IF v_unclip_immediately AND v_dress_item.active_qr_tag_id IS NOT NULL THEN
        UPDATE public.qr_tags SET status = 'available', updated_at = now()
        WHERE id = v_dress_item.active_qr_tag_id;

        UPDATE public.dress_items
        SET status = 'sold', sold_at = now(), active_qr_tag_id = NULL
        WHERE id = v_dress_item_id;

        INSERT INTO public.qr_tag_events (
          shop_id, qr_tag_id, dress_item_id, variant_id, event_type, note, actor_id
        )
        VALUES (
          p_shop_id, v_dress_item.active_qr_tag_id, v_dress_item.id, v_dress_item.variant_id,
          'unclipped_freed', 'Auto-unclipped on checkout ' || v_txn_id, v_actor
        );
      ELSE
        UPDATE public.dress_items
        SET status = 'sold', sold_at = now()
        WHERE id = v_dress_item_id;
      END IF;

      INSERT INTO public.qr_tag_events (
        shop_id, qr_tag_id, dress_item_id, variant_id, event_type, note, actor_id
      )
      VALUES (
        p_shop_id, v_dress_item.active_qr_tag_id, v_dress_item.id, v_dress_item.variant_id,
        'sold', 'Invoice ' || v_inv_no || ' (' || v_txn_id || ')', v_actor
      );
    END IF;
  END LOOP;

  FOR v_payment IN SELECT * FROM jsonb_array_elements(p_payload->'payments') LOOP
    INSERT INTO public.invoice_payments (
      invoice_id, method, amount, reference_note,
      paid_at, branch_id, collected_by, collected_by_name, is_settlement, note
    )
    VALUES (
      v_invoice.id,
      v_payment->>'method',
      ROUND((v_payment->>'amount')::numeric, 2),
      NULLIF(btrim(v_payment->>'reference_note'), ''),
      now(),
      v_branch_id,
      v_actor,
      v_collected_by_name,
      false,
      v_payment_note
    );
  END LOOP;

  RETURN jsonb_build_object(
    'invoice_id', v_invoice.id,
    'transaction_id', v_invoice.transaction_id,
    'invoice_number', v_invoice.invoice_number,
    'public_token', v_invoice.public_token,
    'subtotal', v_invoice.subtotal,
    'discount_amount', v_invoice.discount_amount,
    'coupon_code', v_invoice.coupon_code,
    'coupon_discount_amount', v_invoice.coupon_discount_amount,
    'store_credit_applied', v_invoice.store_credit_applied,
    'tax_amount', v_invoice.tax_amount,
    'grand_total', v_invoice.grand_total,
    'payment_mode', v_invoice.payment_mode,
    'payment_status', v_invoice.payment_status,
    'amount_paid', v_invoice.amount_paid,
    'balance_due', v_invoice.balance_due,
    'due_at', v_invoice.due_at,
    'settled_at', v_invoice.settled_at,
    'unclipped_immediately', v_unclip_immediately,
    'pending_unclip_tags', v_pending_tags,
    'short_tokens', v_short_tokens,
    'variant_ids', (SELECT COALESCE(array_agg(DISTINCT x), ARRAY[]::uuid[]) FROM unnest(v_variant_ids) x),
    'group_ids', (SELECT COALESCE(array_agg(DISTINCT x), ARRAY[]::uuid[]) FROM unnest(v_group_ids) x),
    'idempotent_replay', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_checkout_invoice(uuid, jsonb, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_checkout_invoice(uuid, jsonb, uuid, boolean) TO service_role;

-- ----------------------------------------------------------------------------
-- 6. New atomic RPC: public.collect_invoice_balance (service_role only)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.collect_invoice_balance(
  p_shop_id uuid,
  p_branch_id uuid,
  p_invoice_id uuid,
  p_actor_user_id uuid,
  p_actor_name text,
  p_payments jsonb,
  p_note text DEFAULT NULL,
  p_new_due_at timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_inv public.invoices%ROWTYPE;
  v_payment jsonb;
  v_pay_method text;
  v_pay_amount numeric(12,2);
  v_pay_sum numeric(12,2) := 0;
  v_sc_pay_sum numeric(12,2) := 0;
  v_cust_row public.shop_customers%ROWTYPE;
  v_new_sc_bal numeric(12,2);
  v_new_amount_paid numeric(12,2);
  v_new_balance_due numeric(12,2);
  v_new_payment_status text;
  v_new_settled_at timestamptz;
  v_new_due_at timestamptz;
  v_eff_branch_id uuid;
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_actor_name text := NULLIF(btrim(COALESCE(p_actor_name, '')), '');
  v_history jsonb := '[]'::jsonb;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'FORBIDDEN: service_role required';
  END IF;

  IF jsonb_typeof(p_payments) <> 'array' OR jsonb_array_length(p_payments) = 0 THEN
    RAISE EXCEPTION 'VALIDATION: At least one payment row is required';
  END IF;

  SELECT * INTO v_inv
  FROM public.invoices
  WHERE id = p_invoice_id AND shop_id = p_shop_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Invoice not found in this shop';
  END IF;

  IF v_inv.status = 'voided' THEN
    RAISE EXCEPTION 'CONFLICT: Cannot collect balance on a voided invoice';
  END IF;

  IF COALESCE(v_inv.balance_due, 0) <= 0.01 THEN
    RAISE EXCEPTION 'CONFLICT: Invoice has no remaining balance due';
  END IF;

  FOR v_payment IN SELECT * FROM jsonb_array_elements(p_payments) LOOP
    v_pay_method := v_payment->>'method';
    v_pay_amount := ROUND(COALESCE((v_payment->>'amount')::numeric, 0), 2);
    IF v_pay_method NOT IN ('cash', 'upi', 'card', 'store_credit') OR v_pay_amount <= 0 THEN
      RAISE EXCEPTION 'VALIDATION: Invalid payment row (%)', v_pay_method;
    END IF;
    IF v_pay_method = 'store_credit' THEN
      v_sc_pay_sum := v_sc_pay_sum + v_pay_amount;
    END IF;
    v_pay_sum := v_pay_sum + v_pay_amount;
  END LOOP;

  IF v_pay_sum <= 0 THEN
    RAISE EXCEPTION 'VALIDATION: Collection amount must be greater than zero';
  END IF;

  IF v_pay_sum > v_inv.balance_due + 0.01 THEN
    RAISE EXCEPTION 'VALIDATION: Collection amount (%) exceeds balance due (%)', v_pay_sum, v_inv.balance_due;
  END IF;

  -- Lock & deduct store credit wallet if used in settlement
  IF v_sc_pay_sum > 0 THEN
    IF v_inv.customer_id IS NULL THEN
      RAISE EXCEPTION 'VALIDATION: Customer record required to redeem Store Credit';
    END IF;
    SELECT * INTO v_cust_row
    FROM public.shop_customers
    WHERE id = v_inv.customer_id AND shop_id = p_shop_id
    FOR UPDATE;
    IF NOT FOUND OR COALESCE(v_cust_row.store_credit_balance, 0) < v_sc_pay_sum THEN
      RAISE EXCEPTION 'CONFLICT: Insufficient Store Credit balance';
    END IF;
    v_new_sc_bal := ROUND(v_cust_row.store_credit_balance - v_sc_pay_sum, 2);
    UPDATE public.shop_customers SET store_credit_balance = v_new_sc_bal WHERE id = v_cust_row.id;

    INSERT INTO public.customer_store_credit_ledger (
      shop_id, customer_id, invoice_id, entry_type, amount, balance_after, note, created_by
    )
    VALUES (
      p_shop_id, v_cust_row.id, v_inv.id, 'credit_redeemed',
      -v_sc_pay_sum, v_new_sc_bal,
      'Balance settlement on ' || COALESCE(v_inv.transaction_id, v_inv.invoice_number),
      p_actor_user_id
    );
  END IF;

  v_eff_branch_id := COALESCE(p_branch_id, v_inv.branch_id, p_shop_id);

  FOR v_payment IN SELECT * FROM jsonb_array_elements(p_payments) LOOP
    INSERT INTO public.invoice_payments (
      invoice_id, method, amount, reference_note,
      paid_at, branch_id, collected_by, collected_by_name, is_settlement, note
    )
    VALUES (
      v_inv.id,
      v_payment->>'method',
      ROUND((v_payment->>'amount')::numeric, 2),
      NULLIF(btrim(v_payment->>'reference_note'), ''),
      now(),
      v_eff_branch_id,
      p_actor_user_id,
      v_actor_name,
      true,
      v_note
    );
  END LOOP;

  v_new_amount_paid := ROUND(COALESCE(v_inv.amount_paid, 0) + v_pay_sum, 2);
  v_new_balance_due := ROUND(GREATEST(0, v_inv.grand_total - v_new_amount_paid), 2);

  IF v_new_balance_due <= 0.01 THEN
    v_new_balance_due := 0;
    v_new_amount_paid := v_inv.grand_total;
    v_new_payment_status := 'paid';
    v_new_settled_at := now();
    v_new_due_at := NULL;
  ELSE
    v_new_payment_status := 'partial';
    v_new_settled_at := NULL;
    v_new_due_at := COALESCE(p_new_due_at, v_inv.due_at);
  END IF;

  UPDATE public.invoices
  SET amount_paid = v_new_amount_paid,
      balance_due = v_new_balance_due,
      payment_status = v_new_payment_status,
      settled_at = v_new_settled_at,
      due_at = v_new_due_at
  WHERE id = v_inv.id
  RETURNING * INTO v_inv;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', ip.id,
        'method', ip.method,
        'amount', ip.amount,
        'paid_at', ip.paid_at,
        'is_settlement', ip.is_settlement,
        'collected_by_name', ip.collected_by_name,
        'reference_note', ip.reference_note,
        'note', ip.note
      )
      ORDER BY ip.paid_at ASC, ip.created_at ASC
    ),
    '[]'::jsonb
  ) INTO v_history
  FROM public.invoice_payments ip
  WHERE ip.invoice_id = v_inv.id;

  RETURN jsonb_build_object(
    'invoice_id', v_inv.id,
    'invoice_number', v_inv.invoice_number,
    'transaction_id', v_inv.transaction_id,
    'public_token', v_inv.public_token,
    'grand_total', v_inv.grand_total,
    'amount_paid', v_inv.amount_paid,
    'balance_due', v_inv.balance_due,
    'payment_status', v_inv.payment_status,
    'due_at', v_inv.due_at,
    'settled_at', v_inv.settled_at,
    'collected_amount', v_pay_sum,
    'payment_history', v_history
  );
END;
$$;

REVOKE ALL ON FUNCTION public.collect_invoice_balance(uuid, uuid, uuid, uuid, text, jsonb, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.collect_invoice_balance(uuid, uuid, uuid, uuid, text, jsonb, text, timestamptz) TO service_role;

-- ----------------------------------------------------------------------------
-- 7. Upgrade public.process_item_return_v2: protect against over-refunding partial bills
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.process_item_return_v2(
  p_shop_id uuid,
  p_invoice_id uuid,
  p_invoice_item_id uuid,
  p_refund_method text DEFAULT 'cash',
  p_qr_tag_condition text DEFAULT 'lost_or_torn',
  p_lookup_method text DEFAULT 'transaction_id',
  p_reason text DEFAULT NULL,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := COALESCE(auth.uid(), p_actor_id);
  v_ii public.invoice_items%ROWTYPE;
  v_inv public.invoices%ROWTYPE;
  v_item public.dress_items%ROWTYPE;
  v_variant public.design_variants%ROWTYPE;
  v_tag public.qr_tags%ROWTYPE;
  v_cust public.shop_customers%ROWTYPE;
  v_remaining_sold int;
  v_new_inv_status text;
  v_line_refund numeric(12,2);
  v_already_refunded numeric(12,2) := 0;
  v_max_cash_refundable numeric(12,2) := 0;
  v_balance_reduction numeric(12,2) := 0;
  v_new_balance_due numeric(12,2) := 0;
  v_refund_amt numeric(12,2);
  v_needs_new_qr boolean := false;
  v_short_tokens text[] := ARRAY[]::text[];
  v_group_ids uuid[] := ARRAY[]::uuid[];
  v_return_id uuid;
  v_new_balance numeric(12,2) := NULL;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'FORBIDDEN: service_role required';
  END IF;

  IF p_refund_method NOT IN ('cash', 'upi', 'store_credit') THEN
    RAISE EXCEPTION 'VALIDATION: Invalid refund_method';
  END IF;

  IF p_qr_tag_condition NOT IN ('intact_reattached', 'already_unclipped', 'lost_or_torn') THEN
    RAISE EXCEPTION 'VALIDATION: Invalid qr_tag_condition';
  END IF;

  SELECT * INTO v_ii FROM public.invoice_items WHERE id = p_invoice_item_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Invoice line item not found';
  END IF;

  SELECT * INTO v_inv
  FROM public.invoices
  WHERE id = COALESCE(p_invoice_id, v_ii.invoice_id)
    AND id = v_ii.invoice_id
    AND shop_id = p_shop_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Invoice not found in this shop';
  END IF;

  IF v_ii.line_status <> 'sold' OR v_ii.returned_at IS NOT NULL THEN
    RAISE EXCEPTION 'CONFLICT: ALREADY_RETURNED — Line item has already been returned';
  END IF;

  -- Protect against over-refunding partial/unpaid bills: reduce balance_due first,
  -- then cap actual refund at (amount_paid - already_refunded).
  v_line_refund := ROUND(COALESCE(v_ii.net_paid_amount, v_ii.line_total, 0), 2);
  SELECT COALESCE(SUM(refund_amount), 0) INTO v_already_refunded
  FROM public.invoice_returns
  WHERE invoice_id = v_inv.id;

  v_max_cash_refundable := GREATEST(0, ROUND(COALESCE(v_inv.amount_paid, v_inv.grand_total) - v_already_refunded, 2));
  v_balance_reduction := LEAST(GREATEST(0, COALESCE(v_inv.balance_due, 0)), v_line_refund);
  v_refund_amt := LEAST(v_max_cash_refundable, ROUND(v_line_refund - v_balance_reduction, 2));
  v_new_balance_due := ROUND(GREATEST(0, COALESCE(v_inv.balance_due, 0) - v_balance_reduction), 2);

  IF p_refund_method = 'store_credit' AND v_refund_amt > 0 THEN
    IF v_inv.customer_id IS NOT NULL THEN
      SELECT * INTO v_cust FROM public.shop_customers WHERE id = v_inv.customer_id AND shop_id = p_shop_id FOR UPDATE;
    ELSIF v_inv.customer_phone IS NOT NULL THEN
      SELECT * INTO v_cust FROM public.shop_customers WHERE shop_id = p_shop_id AND phone = v_inv.customer_phone FOR UPDATE;
    END IF;
    IF v_cust.id IS NULL THEN
      RAISE EXCEPTION 'VALIDATION: Customer phone is required to issue Store Credit';
    END IF;
  END IF;

  UPDATE public.invoice_items
  SET line_status = 'returned', returned_at = now()
  WHERE id = v_ii.id;

  SELECT COUNT(*) INTO v_remaining_sold
  FROM public.invoice_items
  WHERE invoice_id = v_inv.id AND line_status = 'sold';

  v_new_inv_status := CASE WHEN v_remaining_sold = 0 THEN 'returned' ELSE 'partially_returned' END;
  UPDATE public.invoices
  SET status = v_new_inv_status,
      balance_due = CASE WHEN v_new_balance_due <= 0.01 THEN 0 ELSE v_new_balance_due END,
      payment_status = CASE
        WHEN v_inv.status = 'voided' THEN 'voided'
        WHEN v_new_balance_due <= 0.01 THEN 'paid'
        ELSE v_inv.payment_status
      END,
      settled_at = CASE
        WHEN v_new_balance_due <= 0.01 THEN COALESCE(v_inv.settled_at, now())
        ELSE v_inv.settled_at
      END
  WHERE id = v_inv.id;

  INSERT INTO public.invoice_returns (
    shop_id, branch_id, invoice_id, invoice_item_id, dress_item_id,
    return_lookup_method, qr_tag_condition, refund_amount, refund_method, reason, processed_by
  )
  VALUES (
    p_shop_id, COALESCE(v_inv.branch_id, p_shop_id), v_inv.id, v_ii.id, v_ii.dress_item_id,
    COALESCE(p_lookup_method, 'transaction_id'), p_qr_tag_condition,
    v_refund_amt, p_refund_method, NULLIF(btrim(p_reason), ''), v_actor
  )
  RETURNING id INTO v_return_id;

  IF p_refund_method = 'store_credit' AND v_refund_amt > 0 AND v_cust.id IS NOT NULL THEN
    v_new_balance := ROUND(COALESCE(v_cust.store_credit_balance, 0) + v_refund_amt, 2);
    UPDATE public.shop_customers
    SET store_credit_balance = v_new_balance
    WHERE id = v_cust.id;

    INSERT INTO public.customer_store_credit_ledger (
      shop_id, customer_id, invoice_id, return_id, entry_type, amount, balance_after, note, created_by
    )
    VALUES (
      p_shop_id, v_cust.id, v_inv.id, v_return_id, 'credit_issued',
      v_refund_amt, v_new_balance,
      'Return credit from ' || COALESCE(v_inv.transaction_id, v_inv.invoice_number),
      v_actor
    );
  END IF;

  IF v_ii.dress_item_id IS NOT NULL THEN
    SELECT * INTO v_item
    FROM public.dress_items
    WHERE id = v_ii.dress_item_id AND shop_id = p_shop_id
    FOR UPDATE;

    IF FOUND THEN
      SELECT * INTO v_variant FROM public.design_variants WHERE id = v_item.variant_id;
      v_group_ids := array_append(v_group_ids, v_variant.group_id);

      IF v_item.active_qr_tag_id IS NOT NULL THEN
        SELECT * INTO v_tag FROM public.qr_tags WHERE id = v_item.active_qr_tag_id FOR UPDATE;
        IF FOUND THEN
          v_short_tokens := array_append(v_short_tokens, v_tag.short_token);
        END IF;
      END IF;

      IF p_qr_tag_condition = 'lost_or_torn' THEN
        IF v_item.active_qr_tag_id IS NOT NULL THEN
          UPDATE public.qr_tags SET status = 'damaged', updated_at = now()
          WHERE id = v_item.active_qr_tag_id;
        END IF;
        UPDATE public.dress_items
        SET status = 'available', sold_at = NULL, active_qr_tag_id = NULL
        WHERE id = v_item.id;
        v_needs_new_qr := true;
      ELSIF p_qr_tag_condition = 'already_unclipped' THEN
        UPDATE public.dress_items
        SET status = 'available', sold_at = NULL, active_qr_tag_id = NULL
        WHERE id = v_item.id;
        v_needs_new_qr := true;
      ELSE
        UPDATE public.dress_items
        SET status = 'available', sold_at = NULL
        WHERE id = v_item.id;
        v_needs_new_qr := (v_item.active_qr_tag_id IS NULL);
      END IF;

      INSERT INTO public.qr_tag_events (
        shop_id, qr_tag_id, dress_item_id, variant_id, to_group_id, event_type, note, actor_id
      )
      VALUES (
        p_shop_id, v_item.active_qr_tag_id, v_item.id, v_item.variant_id, v_variant.group_id,
        'returned',
        'Returned (' || p_qr_tag_condition || ') from ' || COALESCE(v_inv.transaction_id, v_inv.invoice_number),
        v_actor
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'return_id', v_return_id,
    'invoice_id', v_inv.id,
    'transaction_id', v_inv.transaction_id,
    'refund_amount', v_refund_amt,
    'balance_due_reduced', v_balance_reduction,
    'remaining_balance_due', CASE WHEN v_new_balance_due <= 0.01 THEN 0 ELSE v_new_balance_due END,
    'refund_method', p_refund_method,
    'needs_new_qr', v_needs_new_qr,
    'customer_id', v_cust.id,
    'customer_phone', COALESCE(v_cust.phone, v_inv.customer_phone),
    'customer_name', COALESCE(v_cust.name, v_inv.customer_name),
    'new_store_credit_balance', v_new_balance,
    'variant_id', v_variant.id,
    'short_tokens', v_short_tokens,
    'group_ids', v_group_ids
  );
END;
$$;

REVOKE ALL ON FUNCTION public.process_item_return_v2(uuid, uuid, uuid, text, text, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_item_return_v2(uuid, uuid, uuid, text, text, text, text, uuid) TO service_role;
