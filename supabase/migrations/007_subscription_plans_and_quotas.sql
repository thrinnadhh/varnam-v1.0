-- Varnam Boutique QR Inventory, Assisted Selling & Counter Billing
-- 007_subscription_plans_and_quotas.sql
-- Data-driven SaaS Plans, Tenant Subscriptions, Immutable Events, R2 Storage Tracking,
-- and Transaction-Safe Atomic Quota Enforcement via pg_advisory_xact_lock.

-- ============================================================================
-- 1. Plan Catalog (`subscription_plans`)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.subscription_plans (
  code text PRIMARY KEY,
  name text NOT NULL,
  price_inr_monthly int NOT NULL CHECK (price_inr_monthly >= 0),
  max_active_dresses int NOT NULL CHECK (max_active_dresses > 0),
  max_photos_per_dress int NOT NULL CHECK (max_photos_per_dress > 0),
  max_branches int NOT NULL CHECK (max_branches > 0),
  max_staff int NOT NULL CHECK (max_staff > 0),
  is_active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.subscription_plans (
  code, name, price_inr_monthly, max_active_dresses, max_photos_per_dress, max_branches, max_staff, is_active
) VALUES
  ('starter', 'Starter', 399, 600, 3, 1, 5, true),
  ('growth',  'Growth',  499, 1000, 4, 1, 10, true),
  ('pro',     'Pro',     999, 2500, 5, 3, 25, true)
ON CONFLICT (code) DO NOTHING;

ALTER TABLE public.subscription_plans ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "plans_select_authenticated" ON public.subscription_plans;
CREATE POLICY "plans_select_authenticated" ON public.subscription_plans
  FOR SELECT TO authenticated
  USING (true);

-- ============================================================================
-- 2. Tenant Subscriptions (`shop_subscriptions`)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.shop_subscriptions (
  shop_id uuid PRIMARY KEY REFERENCES public.shops(id) ON DELETE CASCADE,
  plan_code text NOT NULL REFERENCES public.subscription_plans(code),
  status text NOT NULL DEFAULT 'trial'
    CHECK (status IN ('trial', 'active', 'grace_period', 'expired', 'locked')),
  starts_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '14 days'),
  grace_days int NOT NULL DEFAULT 3 CHECK (grace_days >= 0),
  custom_max_active_dresses int CHECK (custom_max_active_dresses IS NULL OR custom_max_active_dresses > 0),
  custom_max_photos_per_dress int CHECK (custom_max_photos_per_dress IS NULL OR custom_max_photos_per_dress > 0),
  custom_max_branches int CHECK (custom_max_branches IS NULL OR custom_max_branches > 0),
  custom_max_staff int CHECK (custom_max_staff IS NULL OR custom_max_staff > 0),
  lock_reason text,
  locked_at timestamptz,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.shop_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "shop_subs_select_member" ON public.shop_subscriptions;
CREATE POLICY "shop_subs_select_member" ON public.shop_subscriptions
  FOR SELECT TO authenticated
  USING (public.is_shop_member(shop_id));

-- Writes go strictly through service_role (Super Admin API)

-- Backfill existing shops (including Shop #1 VRN) to `pro`, active, 1-year expiry
INSERT INTO public.shop_subscriptions (shop_id, plan_code, status, starts_at, expires_at, grace_days)
SELECT id, 'pro', 'active', now(), now() + interval '1 year', 3
FROM public.shops
ON CONFLICT (shop_id) DO NOTHING;

-- ============================================================================
-- 3. Immutable Subscription Events (`subscription_events`)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.subscription_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  actor_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  event_type text NOT NULL CHECK (event_type IN (
    'plan_assigned', 'plan_upgraded', 'renewed', 'locked', 'unlocked', 'override_updated'
  )),
  from_plan text,
  to_plan text,
  previous_expires_at timestamptz,
  new_expires_at timestamptz,
  payment_reference text,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sub_events_shop_created
  ON public.subscription_events (shop_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.prevent_sub_event_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE: subscription_events rows cannot be updated or deleted';
END;
$$;

DROP TRIGGER IF EXISTS trg_sub_events_immutable ON public.subscription_events;
CREATE TRIGGER trg_sub_events_immutable
  BEFORE UPDATE OR DELETE ON public.subscription_events
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_sub_event_mutation();

ALTER TABLE public.subscription_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "sub_events_select_owner" ON public.subscription_events;
CREATE POLICY "sub_events_select_owner" ON public.subscription_events
  FOR SELECT TO authenticated
  USING (public.has_shop_role(shop_id, ARRAY['owner', 'admin']));

-- ============================================================================
-- 4. Variant Photos Storage Tracking (`variant_photos`)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.variant_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  variant_id uuid NOT NULL REFERENCES public.design_variants(id) ON DELETE CASCADE,
  r2_key text,
  url text NOT NULL,
  file_size_bytes bigint NOT NULL DEFAULT 0 CHECK (file_size_bytes >= 0),
  mime_type text NOT NULL DEFAULT 'image/webp',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_variant_photos_variant
  ON public.variant_photos (variant_id);
CREATE INDEX IF NOT EXISTS idx_variant_photos_shop
  ON public.variant_photos (shop_id);

ALTER TABLE public.variant_photos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "variant_photos_select_member" ON public.variant_photos;
CREATE POLICY "variant_photos_select_member" ON public.variant_photos
  FOR SELECT TO authenticated
  USING (public.is_shop_member(shop_id));

DROP POLICY IF EXISTS "variant_photos_insert_staff" ON public.variant_photos;
CREATE POLICY "variant_photos_insert_staff" ON public.variant_photos
  FOR INSERT TO authenticated
  WITH CHECK (public.has_shop_role(shop_id, ARRAY['owner', 'admin', 'salesperson']));

-- ============================================================================
-- 5. Live Subscription Status & Effective Quota Function
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_shop_subscription_status(p_shop_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sub public.shop_subscriptions%ROWTYPE;
  v_plan public.subscription_plans%ROWTYPE;
  v_max_dresses int;
  v_max_photos int;
  v_max_branches int;
  v_max_staff int;
  v_active_dresses int := 0;
  v_branches_count int := 1;
  v_staff_count int := 0;
  v_photos_count int := 0;
  v_storage_bytes bigint := 0;
  v_grace_ends_at timestamptz;
  v_effective_status text;
  v_days_remaining int := 0;
  v_is_writable boolean := true;
  v_is_locked boolean := false;
BEGIN
  SELECT * INTO v_sub FROM public.shop_subscriptions WHERE shop_id = p_shop_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'found', false,
      'status', 'active',
      'is_writable', true,
      'is_locked', false
    );
  END IF;

  SELECT * INTO v_plan FROM public.subscription_plans WHERE code = v_sub.plan_code;

  v_max_dresses := COALESCE(v_sub.custom_max_active_dresses, v_plan.max_active_dresses);
  v_max_photos := COALESCE(v_sub.custom_max_photos_per_dress, v_plan.max_photos_per_dress);
  v_max_branches := COALESCE(v_sub.custom_max_branches, v_plan.max_branches);
  v_max_staff := COALESCE(v_sub.custom_max_staff, v_plan.max_staff);

  v_grace_ends_at := v_sub.expires_at + make_interval(days => v_sub.grace_days);

  IF v_sub.status = 'locked' THEN
    v_effective_status := 'locked';
    v_is_writable := false;
    v_is_locked := true;
  ELSIF now() > v_grace_ends_at THEN
    v_effective_status := 'expired';
    v_is_writable := false;
  ELSIF now() > v_sub.expires_at THEN
    v_effective_status := 'grace_period';
    v_is_writable := true;
  ELSE
    v_effective_status := v_sub.status;
    v_is_writable := true;
  END IF;

  v_days_remaining := GREATEST(0, CEIL(EXTRACT(EPOCH FROM (v_sub.expires_at - now())) / 86400.0)::int);

  SELECT COUNT(*)::int INTO v_active_dresses
  FROM public.dress_items di
  JOIN public.design_variants dv ON dv.id = di.variant_id
  WHERE di.shop_id = p_shop_id
    AND di.status NOT IN ('sold', 'damaged')
    AND dv.is_archived = false;

  SELECT COUNT(*)::int INTO v_staff_count
  FROM public.shop_members
  WHERE shop_id = p_shop_id AND is_active = true;

  SELECT COUNT(*)::int, COALESCE(SUM(file_size_bytes), 0)::bigint
  INTO v_photos_count, v_storage_bytes
  FROM public.variant_photos
  WHERE shop_id = p_shop_id;

  SELECT GREATEST(1, COUNT(DISTINCT COALESCE(branch_id, shop_id)))::int
  INTO v_branches_count
  FROM public.shop_members
  WHERE shop_id = p_shop_id;

  RETURN jsonb_build_object(
    'found', true,
    'shop_id', p_shop_id,
    'plan_code', v_sub.plan_code,
    'plan_name', v_plan.name,
    'price_inr_monthly', v_plan.price_inr_monthly,
    'stored_status', v_sub.status,
    'status', v_effective_status,
    'starts_at', v_sub.starts_at,
    'expires_at', v_sub.expires_at,
    'grace_days', v_sub.grace_days,
    'grace_ends_at', v_grace_ends_at,
    'days_remaining', v_days_remaining,
    'is_writable', v_is_writable,
    'is_locked', v_is_locked,
    'lock_reason', v_sub.lock_reason,
    'locked_at', v_sub.locked_at,
    'max_active_dresses', v_max_dresses,
    'max_photos_per_dress', v_max_photos,
    'max_branches', v_max_branches,
    'max_staff', v_max_staff,
    'custom_max_active_dresses', v_sub.custom_max_active_dresses,
    'custom_max_photos_per_dress', v_sub.custom_max_photos_per_dress,
    'custom_max_branches', v_sub.custom_max_branches,
    'custom_max_staff', v_sub.custom_max_staff,
    'active_dresses_count', v_active_dresses,
    'branches_count', v_branches_count,
    'active_staff_count', v_staff_count,
    'total_photos_count', v_photos_count,
    'total_storage_bytes', v_storage_bytes
  );
END;
$$;

-- ============================================================================
-- 6. Atomic Advisory-Locked Quota Triggers (Zero Race Conditions!)
-- ============================================================================

-- 6a. Dress Item Quota Guard (blocks Clone x N atomically on overflow)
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
BEGIN
  IF NEW.status IN ('sold', 'damaged') THEN
    RETURN NEW;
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
  BEFORE INSERT ON public.dress_items
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_dress_quota_trigger();

-- 6b. Photo-Per-Dress Quota Guard
CREATE OR REPLACE FUNCTION public.enforce_photo_quota_trigger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_status jsonb;
  v_existing int;
  v_max int;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('quota:' || NEW.shop_id::text));
  v_status := public.get_shop_subscription_status(NEW.shop_id);

  IF (v_status->>'found')::boolean THEN
    IF (v_status->>'status') = 'locked' THEN
      RAISE EXCEPTION 'SUBSCRIPTION_LOCKED: %', COALESCE(v_status->>'lock_reason', 'Shop subscription is locked');
    END IF;
    IF (v_status->>'status') = 'expired' THEN
      RAISE EXCEPTION 'SUBSCRIPTION_EXPIRED: Subscription expired; please renew to upload photos';
    END IF;

    SELECT COUNT(*)::int INTO v_existing
    FROM public.variant_photos
    WHERE variant_id = NEW.variant_id;

    v_max := COALESCE((v_status->>'max_photos_per_dress')::int, 3);
    IF v_existing + 1 > v_max THEN
      RAISE EXCEPTION 'QUOTA_PHOTO_PER_DRESS_EXCEEDED: Photo limit reached (% / %)', v_existing, v_max;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_photo_quota ON public.variant_photos;
CREATE TRIGGER trg_enforce_photo_quota
  BEFORE INSERT ON public.variant_photos
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_photo_quota_trigger();

-- 6c. Active Staff Seat Quota Guard
CREATE OR REPLACE FUNCTION public.enforce_staff_quota_trigger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_status jsonb;
  v_active int;
  v_max int;
BEGIN
  IF NEW.is_active = false THEN
    RETURN NEW;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('quota:' || NEW.shop_id::text));
  v_status := public.get_shop_subscription_status(NEW.shop_id);

  IF (v_status->>'found')::boolean THEN
    v_active := COALESCE((v_status->>'active_staff_count')::int, 0);
    v_max := COALESCE((v_status->>'max_staff')::int, 5);
    IF v_active + 1 > v_max THEN
      RAISE EXCEPTION 'QUOTA_STAFF_LIMIT_EXCEEDED: Active staff seat limit reached (% / %)', v_active, v_max;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_staff_quota ON public.shop_members;
CREATE TRIGGER trg_enforce_staff_quota
  BEFORE INSERT ON public.shop_members
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_staff_quota_trigger();

-- ============================================================================
-- 7. Update `provision_new_shop` to Initialize Subscription Row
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

  INSERT INTO public.shop_subscriptions (shop_id, plan_code, status, starts_at, expires_at, grace_days)
  VALUES (v_shop.id, 'starter', 'trial', now(), now() + interval '14 days', 3)
  ON CONFLICT (shop_id) DO NOTHING;

  INSERT INTO public.shop_members (shop_id, branch_id, user_id, role, is_active)
  VALUES (v_shop.id, v_shop.id, p_owner_user_id, 'owner', true)
  ON CONFLICT (shop_id, user_id) DO UPDATE SET role = 'owner', is_active = true;

  INSERT INTO public.shop_policies (shop_id, invoice_prefix)
  VALUES (v_shop.id, v_code || '-')
  ON CONFLICT (shop_id) DO NOTHING;

  INSERT INTO public.subscription_events (shop_id, actor_user_id, event_type, to_plan, new_expires_at, notes)
  VALUES (v_shop.id, p_owner_user_id, 'plan_assigned', 'starter', now() + interval '14 days', 'Auto-assigned on provisioning');

  IF p_starter_tag_count > 0 AND p_starter_tag_count <= 200 THEN
    v_batch := public.generate_qr_batch(v_shop.id, p_starter_tag_count, p_owner_user_id);
  END IF;

  RETURN jsonb_build_object(
    'shop', to_jsonb(v_shop) - 'staff_pin_hash',
    'starter_batch', v_batch
  );
END;
$$;
