-- ============================================================================
-- Migration 034: Cashfree SaaS Subscription Orders & Atomic Plan Activation
-- ============================================================================

-- 1. Ensure shops has clean subscription state columns (idempotent)
ALTER TABLE public.shops
  ADD COLUMN IF NOT EXISTS plan_code text NULL,
  ADD COLUMN IF NOT EXISTS subscription_status text NULL
    CHECK (subscription_status IS NULL OR subscription_status IN ('trial', 'active', 'past_due', 'expired')),
  ADD COLUMN IF NOT EXISTS plan_billing_cycle text NULL
    CHECK (plan_billing_cycle IS NULL OR plan_billing_cycle IN ('monthly', 'annual')),
  ADD COLUMN IF NOT EXISTS plan_started_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS plan_expires_at timestamptz NULL;

-- 2. SaaS Payment Orders (Cashfree PG)
CREATE TABLE IF NOT EXISTS public.saas_payment_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  initiated_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  cf_order_id text NOT NULL UNIQUE,
  cf_payment_id text NULL,
  payment_session_id text NULL,
  plan_code text NOT NULL,
  billing_cycle text NOT NULL CHECK (billing_cycle IN ('monthly', 'annual')),
  amount_inr numeric(10,2) NOT NULL CHECK (amount_inr >= 0),
  currency text NOT NULL DEFAULT 'INR',
  status text NOT NULL DEFAULT 'created'
    CHECK (status IN ('created', 'paid', 'failed', 'user_dropped', 'expired')),
  webhook_event_hash text NULL UNIQUE,
  period_start timestamptz NULL,
  period_end timestamptz NULL,
  paid_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_payment_orders_shop_created
  ON public.saas_payment_orders (shop_id, created_at DESC);

ALTER TABLE public.saas_payment_orders ENABLE ROW LEVEL SECURITY;

-- Strict RLS: only active shop owners can SELECT their own shop's payment orders.
-- Direct INSERT / UPDATE / DELETE are strictly forbidden for anon & authenticated.
REVOKE ALL ON TABLE public.saas_payment_orders FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.saas_payment_orders TO authenticated;
GRANT ALL ON TABLE public.saas_payment_orders TO service_role;

DROP POLICY IF EXISTS "saas_payment_orders_owner_select" ON public.saas_payment_orders;
CREATE POLICY "saas_payment_orders_owner_select"
  ON public.saas_payment_orders
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.shop_members sm
      WHERE sm.shop_id = saas_payment_orders.shop_id
        AND sm.user_id = auth.uid()
        AND sm.role = 'owner'
        AND sm.is_active = true
    )
  );

-- 3. Atomic, Idempotent Plan Activation RPC (service_role only)
-- Concurrent webhook + /verify calls lock the row FOR UPDATE; only the first
-- caller transitions status != 'paid' -> 'paid' and extends plan_expires_at.
CREATE OR REPLACE FUNCTION public.activate_shop_plan_from_order(
  p_cf_order_id text,
  p_cf_payment_id text DEFAULT NULL,
  p_webhook_event_hash text DEFAULT NULL,
  p_duration_days integer DEFAULT 30
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_order public.saas_payment_orders%ROWTYPE;
  v_current_expiry timestamptz;
  v_period_start timestamptz;
  v_period_end timestamptz;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'FORBIDDEN: service_role required';
  END IF;

  SELECT *
  INTO v_order
  FROM public.saas_payment_orders
  WHERE cf_order_id = p_cf_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND');
  END IF;

  -- Idempotency guard: already paid -> return existing period without extending again
  IF v_order.status = 'paid' THEN
    RETURN jsonb_build_object(
      'ok', true,
      'already_processed', true,
      'shop_id', v_order.shop_id,
      'plan_code', v_order.plan_code,
      'billing_cycle', v_order.billing_cycle,
      'period_start', v_order.period_start,
      'period_end', v_order.period_end,
      'cf_order_id', v_order.cf_order_id
    );
  END IF;

  SELECT GREATEST(
    COALESCE((SELECT expires_at FROM public.shop_subscriptions WHERE shop_id = v_order.shop_id), now()),
    COALESCE((SELECT plan_expires_at FROM public.shops WHERE id = v_order.shop_id), now()),
    now()
  )
  INTO v_current_expiry;

  v_period_start := v_current_expiry;
  v_period_end := v_current_expiry + make_interval(days => GREATEST(1, p_duration_days));

  UPDATE public.saas_payment_orders
  SET status = 'paid',
      cf_payment_id = COALESCE(NULLIF(p_cf_payment_id, ''), cf_payment_id),
      webhook_event_hash = COALESCE(NULLIF(p_webhook_event_hash, ''), webhook_event_hash),
      period_start = v_period_start,
      period_end = v_period_end,
      paid_at = now(),
      updated_at = now()
  WHERE id = v_order.id;

  UPDATE public.shops
  SET plan_code = v_order.plan_code,
      subscription_status = 'active',
      plan_billing_cycle = v_order.billing_cycle,
      plan_started_at = COALESCE(plan_started_at, now()),
      plan_expires_at = v_period_end,
      account_status = 'active',
      status_reason = NULL,
      payment_status = 'paid'
  WHERE id = v_order.shop_id;

  INSERT INTO public.shop_subscriptions (
    shop_id, plan_code, status, starts_at, expires_at, grace_days, lock_reason
  )
  VALUES (
    v_order.shop_id, v_order.plan_code, 'active', now(), v_period_end, 3, NULL
  )
  ON CONFLICT (shop_id) DO UPDATE SET
    plan_code = EXCLUDED.plan_code,
    status = 'active',
    expires_at = v_period_end,
    grace_days = 3,
    lock_reason = NULL,
    updated_at = now();

  INSERT INTO public.subscription_events (
    shop_id, actor_user_id, event_type, to_plan, new_expires_at, notes
  )
  VALUES (
    v_order.shop_id,
    v_order.initiated_by,
    'renewed',
    v_order.plan_code,
    v_period_end,
    format('Cashfree order %s (%s) verified', v_order.cf_order_id, v_order.billing_cycle)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'already_processed', false,
    'shop_id', v_order.shop_id,
    'plan_code', v_order.plan_code,
    'billing_cycle', v_order.billing_cycle,
    'period_start', v_period_start,
    'period_end', v_period_end,
    'cf_order_id', v_order.cf_order_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.activate_shop_plan_from_order(text, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activate_shop_plan_from_order(text, text, text, integer) TO service_role;
