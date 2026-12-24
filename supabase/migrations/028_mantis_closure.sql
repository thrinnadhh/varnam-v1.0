-- ============================================================================
-- Migration 028: Mantis Security Audit Closure
-- ============================================================================
-- Preserves all v1.0.1 and 024_security_hardening.sql protections.
-- A. Revoke EXECUTE on service_role-only SECURITY DEFINER RPCs from PUBLIC,
--    anon, and authenticated (grant strictly to service_role).
-- B. Column-level SELECT REVOKE/GRANT on public.shops (hide staff_pin_hash)
--    and public.design_variants (hide cost_price).
-- C. Drop direct authenticated PostgREST write policies on design_variants,
--    dress_items, variant_photos, audit_logs; lock shop_qr_sequences to
--    service_role only; close active dress quota bypass on non-return UPDATEs.
-- D. Make platform coupon validation & redemption strictly atomic inside
--    public.activate_shop_subscription via SELECT ... FOR UPDATE.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- A. Lock down SECURITY DEFINER RPCs to service_role only
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.get_shop_subscription_status(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_shop_subscription_status(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.get_owner_kpi_summary(uuid, uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_owner_kpi_summary(uuid, uuid, timestamptz, timestamptz) TO service_role;

REVOKE ALL ON FUNCTION public.get_qr_pool_health(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_qr_pool_health(uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.get_scan_to_sale_analytics(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_scan_to_sale_analytics(uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.get_store_credit_liability(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_store_credit_liability(uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.get_staff_accountability(uuid, uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_staff_accountability(uuid, uuid, timestamptz, timestamptz) TO service_role;

REVOKE ALL ON FUNCTION public.get_shop_salesperson_leaderboard(uuid, timestamptz, timestamptz, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_shop_salesperson_leaderboard(uuid, timestamptz, timestamptz, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.get_salesperson_profile_stats(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_salesperson_profile_stats(uuid, uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.allocate_qr_tag_batch(uuid, uuid, int, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.allocate_qr_tag_batch(uuid, uuid, int, boolean) TO service_role;

REVOKE ALL ON FUNCTION public.next_shop_transaction_id(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_shop_transaction_id(uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.bind_qr_tag_to_item(uuid, uuid, uuid, text, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bind_qr_tag_to_item(uuid, uuid, uuid, text, text, text, uuid) TO service_role;

-- ----------------------------------------------------------------------------
-- B. Column-level SELECT lockdown (hide staff_pin_hash and cost_price)
-- ----------------------------------------------------------------------------
REVOKE SELECT ON TABLE public.shops FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id,
  shop_code,
  name,
  phone,
  address,
  billing_mode,
  gstin,
  show_public_prices,
  next_tag_seq,
  next_batch_no,
  next_invoice_seq,
  created_at,
  next_group_seq,
  is_tax_inclusive,
  max_discount_pct,
  is_suspended,
  feature_flags,
  storage_location_presets,
  theme_palette_id,
  theme_colors,
  theme_typography,
  logo_url,
  upi_id,
  discount_pin_required,
  auto_unclip_on_checkout,
  receipt_footer,
  whatsapp_template,
  low_qr_threshold,
  require_price_approval,
  default_qr_layout,
  auto_lock_minutes,
  alert_prefs,
  city,
  state,
  account_status,
  payment_status,
  plan_expires_at,
  grace_until,
  status_reason,
  custom_max_images,
  r2_bytes_used,
  r2_object_count,
  require_salesperson_on_bill
) ON TABLE public.shops TO authenticated;

REVOKE SELECT ON TABLE public.design_variants FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id,
  shop_id,
  group_id,
  origin_group_id,
  color_label,
  image_urls,
  retail_price,
  fabric_override,
  hsn_code,
  tax_rate,
  created_at,
  is_archived,
  approval_status,
  approved_by,
  approved_at,
  approval_note,
  submitted_price,
  submitted_by,
  updated_at
) ON TABLE public.design_variants TO authenticated;

-- ----------------------------------------------------------------------------
-- C. Close direct PostgREST write bypasses & enforce quota on non-return updates
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "variants_staff_insert" ON public.design_variants;
DROP POLICY IF EXISTS "variants_admin_update" ON public.design_variants;
DROP POLICY IF EXISTS "variants_admin_delete" ON public.design_variants;

DROP POLICY IF EXISTS "items_staff_update_shelf" ON public.dress_items;

DROP POLICY IF EXISTS "variant_photos_insert_staff" ON public.variant_photos;

DROP POLICY IF EXISTS "audit_logs_insert_staff" ON public.audit_logs;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.audit_logs FROM PUBLIC, anon, authenticated;

ALTER TABLE public.shop_qr_sequences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.shop_qr_sequences FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.shop_qr_sequences TO service_role;

-- Enforce active dress quota on INSERT and on non-return UPDATEs from sold/damaged -> active
CREATE OR REPLACE FUNCTION public.enforce_dress_quota_trigger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_status jsonb;
  v_active int;
  v_max int;
  v_is_legit_restock boolean := false;
BEGIN
  IF NEW.status IN ('sold', 'damaged') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    -- Only check when re-activating an inactive item (sold/damaged -> available/reserved)
    IF OLD.status NOT IN ('sold', 'damaged') THEN
      RETURN NEW;
    END IF;

    -- Allow legitimate customer returns & invoice voids in the current transaction
    SELECT (
      EXISTS (
        SELECT 1 FROM public.invoice_returns ir
        WHERE ir.shop_id = NEW.shop_id
          AND ir.dress_item_id = NEW.id
          AND ir.created_at >= transaction_timestamp()
      )
      OR EXISTS (
        SELECT 1 FROM public.invoice_items ii
        JOIN public.invoices inv ON inv.id = ii.invoice_id
        WHERE inv.shop_id = NEW.shop_id
          AND ii.dress_item_id = NEW.id
          AND inv.status = 'voided'
          AND inv.voided_at >= transaction_timestamp()
      )
    ) INTO v_is_legit_restock;

    IF v_is_legit_restock THEN
      RETURN NEW;
    END IF;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('quota:' || NEW.shop_id::text));
  v_status := public.get_shop_subscription_status(NEW.shop_id);

  IF (v_status->>'found')::boolean THEN
    IF (v_status->>'status') = 'locked' THEN
      RAISE EXCEPTION 'SUBSCRIPTION_LOCKED: %', COALESCE(v_status->>'lock_reason', 'Shop subscription is locked');
    END IF;
    IF (v_status->>'status') = 'expired' THEN
      RAISE EXCEPTION 'SUBSCRIPTION_EXPIRED: Subscription expired; please renew to add inventory';
    END IF;

    v_active := COALESCE((v_status->>'active_dresses_count')::int, 0);
    v_max := COALESCE((v_status->>'max_active_dresses')::int, 999999);
    IF v_active + 1 > v_max THEN
      RAISE EXCEPTION 'QUOTA_DRESS_LIMIT_EXCEEDED: Active dress limit reached (% / %)', v_active, v_max;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_dress_quota ON public.dress_items;
CREATE TRIGGER trg_enforce_dress_quota
  BEFORE INSERT OR UPDATE OF status ON public.dress_items
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_dress_quota_trigger();

-- ----------------------------------------------------------------------------
-- D. Atomic platform coupon validation & redemption inside activate_shop_subscription
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.activate_shop_subscription(
  p_shop_id uuid,
  p_actor_user_id uuid,
  p_plan_code text,
  p_status text,
  p_days int,
  p_coupon_code text DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_expires timestamptz := now() + make_interval(days => GREATEST(1, p_days));
  v_coupon public.platform_coupons%ROWTYPE;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'FORBIDDEN: service_role required';
  END IF;

  IF p_coupon_code IS NOT NULL AND btrim(p_coupon_code) <> '' THEN
    SELECT * INTO v_coupon
    FROM public.platform_coupons
    WHERE UPPER(code) = UPPER(btrim(p_coupon_code))
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'COUPON_INVALID: Coupon % was not found', btrim(p_coupon_code);
    END IF;

    IF NOT v_coupon.is_active THEN
      RAISE EXCEPTION 'COUPON_INVALID: Coupon % is no longer active', v_coupon.code;
    END IF;

    IF v_coupon.expires_at IS NOT NULL AND now() > v_coupon.expires_at THEN
      RAISE EXCEPTION 'COUPON_EXPIRED: Coupon % has expired', v_coupon.code;
    END IF;

    IF v_coupon.max_uses IS NOT NULL AND v_coupon.usage_count >= v_coupon.max_uses THEN
      RAISE EXCEPTION 'COUPON_EXHAUSTED: Coupon % has reached its maximum redemption limit', v_coupon.code;
    END IF;

    UPDATE public.platform_coupons
    SET usage_count = usage_count + 1,
        updated_at = now()
    WHERE id = v_coupon.id;
  END IF;

  INSERT INTO public.shop_subscriptions (shop_id, plan_code, status, starts_at, expires_at, grace_days, lock_reason)
  VALUES (p_shop_id, p_plan_code, p_status, now(), v_expires, 3, NULL)
  ON CONFLICT (shop_id) DO UPDATE SET
    plan_code = EXCLUDED.plan_code,
    status = EXCLUDED.status,
    starts_at = now(),
    expires_at = v_expires,
    grace_days = 3,
    lock_reason = NULL,
    updated_at = now();

  UPDATE public.shops
  SET account_status = 'active',
      plan_expires_at = v_expires,
      status_reason = NULL,
      payment_status = CASE WHEN p_status = 'active' THEN 'paid' ELSE 'trial' END
  WHERE id = p_shop_id;

  INSERT INTO public.subscription_events (shop_id, actor_user_id, event_type, to_plan, new_expires_at, notes)
  VALUES (
    p_shop_id,
    p_actor_user_id,
    CASE WHEN p_status = 'active' THEN 'renewed' ELSE 'plan_assigned' END,
    p_plan_code,
    v_expires,
    COALESCE(p_notes, 'Activated via onboarding')
  );

  RETURN jsonb_build_object(
    'ok', true,
    'shop_id', p_shop_id,
    'plan_code', p_plan_code,
    'status', p_status,
    'expires_at', v_expires
  );
END;
$$;

REVOKE ALL ON FUNCTION public.activate_shop_subscription(uuid, uuid, text, text, int, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activate_shop_subscription(uuid, uuid, text, text, int, text, text) TO service_role;
