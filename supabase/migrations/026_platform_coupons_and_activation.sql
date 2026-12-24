-- ============================================================================
-- Migration 026: Platform Coupons, Payment Orders & Shop Activation Flow
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.platform_coupons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (char_length(btrim(code)) BETWEEN 2 AND 40),
  description text NULL,
  discount_type text NOT NULL CHECK (discount_type IN ('percent', 'flat', 'free_trial')),
  discount_value numeric(12,2) NOT NULL DEFAULT 0 CHECK (discount_value >= 0),
  trial_days int NOT NULL DEFAULT 14 CHECK (trial_days >= 1 AND trial_days <= 365),
  max_uses int NULL CHECK (max_uses IS NULL OR max_uses >= 1),
  usage_count int NOT NULL DEFAULT 0 CHECK (usage_count >= 0),
  applicable_plans text[] NULL,
  expires_at timestamptz NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.platform_payment_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cf_order_id text NOT NULL UNIQUE,
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  plan_code text NOT NULL,
  billing_cycle text NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('monthly', 'yearly')),
  base_amount numeric(12,2) NOT NULL CHECK (base_amount >= 0),
  discount_amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  final_amount numeric(12,2) NOT NULL CHECK (final_amount >= 0),
  coupon_code text NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed')),
  cf_payment_id text NULL,
  paid_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_platform_payment_orders_shop
  ON public.platform_payment_orders (shop_id, created_at DESC);

ALTER TABLE public.platform_coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_payment_orders ENABLE ROW LEVEL SECURITY;

-- Strict isolation: platform coupons & payment orders are accessible ONLY via service_role
REVOKE ALL ON TABLE public.platform_coupons FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.platform_payment_orders FROM PUBLIC, anon, authenticated;

-- Seed ready-to-test platform coupons
INSERT INTO public.platform_coupons (code, description, discount_type, discount_value, trial_days, is_active)
VALUES
  ('FREE14', '14-day free trial activation', 'free_trial', 0, 14, true),
  ('LAUNCH50', '50% off first billing cycle', 'percent', 50, 30, true),
  ('VARNAM100', '100% off founder beta (30 days)', 'percent', 100, 30, true)
ON CONFLICT (code) DO NOTHING;

-- Atomic activation helper callable ONLY by service_role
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
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'FORBIDDEN: service_role required';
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

  IF p_coupon_code IS NOT NULL THEN
    UPDATE public.platform_coupons
    SET usage_count = usage_count + 1,
        updated_at = now()
    WHERE UPPER(code) = UPPER(btrim(p_coupon_code));
  END IF;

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
