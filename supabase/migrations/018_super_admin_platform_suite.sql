-- 018_super_admin_platform_suite.sql
-- Complete Super Admin (Platform Owner) Suite:
-- Extends subscription_plans & shops/shop_subscriptions for city, payment_status,
-- account_status (active/grace_period/on_hold/frozen/unpaid/expired), grace_until,
-- max_images quotas, and R2 usage; adds platform_feedback_tickets, owner_notices,
-- reminder_automation_rules, platform_deployment_events, and immutable platform_audit_logs.

-- ============================================================================
-- 1. Extend existing subscription_plans
-- ============================================================================
ALTER TABLE public.subscription_plans
  ADD COLUMN IF NOT EXISTS description TEXT,
  ADD COLUMN IF NOT EXISTS annual_price_inr NUMERIC(10,2),
  ADD COLUMN IF NOT EXISTS max_images INTEGER NOT NULL DEFAULT 2400;

UPDATE public.subscription_plans
SET
  max_images = CASE code
    WHEN 'starter' THEN 1800
    WHEN 'growth' THEN 4000
    WHEN 'pro' THEN 12500
    ELSE max_active_dresses * max_photos_per_dress
  END,
  annual_price_inr = COALESCE(annual_price_inr, price_inr_monthly * 10)
WHERE annual_price_inr IS NULL OR max_images = 2400;

-- ============================================================================
-- 2. Extend shops with city/state, account/payment lifecycle & R2 usage
-- ============================================================================
ALTER TABLE public.shops
  ADD COLUMN IF NOT EXISTS city TEXT,
  ADD COLUMN IF NOT EXISTS state TEXT,
  ADD COLUMN IF NOT EXISTS account_status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'paid',
  ADD COLUMN IF NOT EXISTS plan_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS grace_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS status_reason TEXT,
  ADD COLUMN IF NOT EXISTS custom_max_images INTEGER,
  ADD COLUMN IF NOT EXISTS r2_bytes_used BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS r2_object_count INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shops_account_status_check') THEN
    ALTER TABLE public.shops
      ADD CONSTRAINT shops_account_status_check
      CHECK (account_status IN ('active', 'grace_period', 'on_hold', 'frozen', 'unpaid', 'expired'));
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'shops_payment_status_check') THEN
    ALTER TABLE public.shops
      ADD CONSTRAINT shops_payment_status_check
      CHECK (payment_status IN ('paid', 'unpaid', 'overdue', 'trial'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_shops_city ON public.shops (city);
CREATE INDEX IF NOT EXISTS idx_shops_account_status ON public.shops (account_status);
CREATE INDEX IF NOT EXISTS idx_shops_payment_status ON public.shops (payment_status);
CREATE INDEX IF NOT EXISTS idx_shops_plan_expires_at ON public.shops (plan_expires_at);

-- Extend shop_subscriptions with custom_max_images & status options
ALTER TABLE public.shop_subscriptions
  ADD COLUMN IF NOT EXISTS custom_max_images INTEGER,
  ADD COLUMN IF NOT EXISTS grace_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'paid';

-- Sync initial plan_expires_at from shop_subscriptions where missing
UPDATE public.shops s
SET
  plan_expires_at = COALESCE(s.plan_expires_at, ss.expires_at),
  grace_until = COALESCE(s.grace_until, ss.grace_until)
FROM public.shop_subscriptions ss
WHERE ss.shop_id = s.id AND s.plan_expires_at IS NULL;

-- ============================================================================
-- 3. Feature Suggestions & Support Tickets (`platform_feedback_tickets`)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.platform_feedback_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  submitted_by UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  submitted_by_role TEXT NOT NULL CHECK (submitted_by_role IN ('owner', 'admin', 'billing_manager', 'salesperson')),
  category TEXT NOT NULL CHECK (category IN ('feature_request', 'support', 'bug_report', 'billing_help')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'under_review', 'planned', 'in_progress', 'resolved', 'closed')),
  super_admin_note TEXT,
  resolved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_feedback_shop_created ON public.platform_feedback_tickets (shop_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_feedback_status ON public.platform_feedback_tickets (status, created_at DESC);

ALTER TABLE public.platform_feedback_tickets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "feedback_shop_insert" ON public.platform_feedback_tickets;
CREATE POLICY "feedback_shop_insert" ON public.platform_feedback_tickets
  FOR INSERT TO authenticated
  WITH CHECK (public.is_shop_member(shop_id) AND submitted_by = auth.uid());

DROP POLICY IF EXISTS "feedback_shop_select" ON public.platform_feedback_tickets;
CREATE POLICY "feedback_shop_select" ON public.platform_feedback_tickets
  FOR SELECT TO authenticated
  USING (public.is_shop_member(shop_id));

-- ============================================================================
-- 4. Owner Notices (Popups + Emails) & Automated Reminder Rules
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.owner_notices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'urgent')),
  channel TEXT NOT NULL DEFAULT 'popup' CHECK (channel IN ('popup', 'email', 'both')),
  show_as_popup BOOLEAN NOT NULL DEFAULT true,
  is_dismissible BOOLEAN NOT NULL DEFAULT true,
  email_status TEXT NOT NULL DEFAULT 'not_sent' CHECK (email_status IN ('not_sent', 'sent', 'failed')),
  acknowledged_at TIMESTAMPTZ,
  acknowledged_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ,
  sent_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  rule_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_owner_notices_rule_dedupe
  ON public.owner_notices (shop_id, rule_key)
  WHERE rule_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_owner_notices_active
  ON public.owner_notices (shop_id, show_as_popup, acknowledged_at);

ALTER TABLE public.owner_notices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "owner_notices_select_admin" ON public.owner_notices;
CREATE POLICY "owner_notices_select_admin" ON public.owner_notices
  FOR SELECT TO authenticated
  USING (public.has_shop_role(shop_id, ARRAY['owner', 'admin']));

CREATE TABLE IF NOT EXISTS public.reminder_automation_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_code TEXT UNIQUE NOT NULL,
  label TEXT NOT NULL,
  days_offset INTEGER NOT NULL,
  channel TEXT NOT NULL DEFAULT 'both' CHECK (channel IN ('popup', 'email', 'both')),
  title_template TEXT NOT NULL,
  message_template TEXT NOT NULL,
  is_enabled BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.reminder_automation_rules ENABLE ROW LEVEL SECURITY;

INSERT INTO public.reminder_automation_rules (rule_code, label, days_offset, channel, title_template, message_template, is_enabled)
VALUES
  ('expiry_7d', '7 Days Before Expiry', -7, 'both', 'Plan Renewal in 7 Days', 'Your {{shop_name}} subscription expires in 7 days ({{expiry_date}}). Please renew to avoid interruption.', true),
  ('expiry_3d', '3 Days Before Expiry', -3, 'both', 'Urgent: Plan Expires in 3 Days', 'Your {{shop_name}} plan expires on {{expiry_date}}. Renew now to keep billing and QR scanning active.', true),
  ('expiry_0d', 'Expiry Day Reminder', 0, 'both', 'Subscription Expires Today', 'Your {{shop_name}} plan expires today ({{expiry_date}}). Contact support or renew to continue without interruption.', true),
  ('grace_ending_1d', 'Grace Period Ending (1 Day Left)', -1, 'both', 'Grace Period Ends Tomorrow', 'Your grace period for {{shop_name}} ends tomorrow ({{grace_date}}). Please settle payment to avoid account pause.', true),
  ('unpaid_followup', 'Unpaid Invoice Follow-Up', 3, 'both', 'Payment Pending for Varnam', 'We noticed an unpaid balance on {{shop_name}}. Please complete payment to keep your account in good standing.', true)
ON CONFLICT (rule_code) DO NOTHING;

-- ============================================================================
-- 5. Platform Deployment Events & Immutable Platform Audit Log
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.platform_deployment_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id TEXT NOT NULL,
  environment TEXT NOT NULL DEFAULT 'production',
  status TEXT NOT NULL CHECK (status IN ('success', 'failed', 'rolled_back')),
  commit_sha TEXT,
  notes TEXT,
  deployed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.platform_deployment_events ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.platform_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  target_shop_id UUID REFERENCES public.shops(id) ON DELETE SET NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_platform_audit_created ON public.platform_audit_logs (created_at DESC);

CREATE OR REPLACE FUNCTION public.prevent_platform_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE: platform_audit_logs cannot be updated or deleted';
END;
$$;

DROP TRIGGER IF EXISTS trg_platform_audit_immutable ON public.platform_audit_logs;
CREATE TRIGGER trg_platform_audit_immutable
  BEFORE UPDATE OR DELETE ON public.platform_audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_platform_audit_mutation();

ALTER TABLE public.platform_audit_logs ENABLE ROW LEVEL SECURITY;
