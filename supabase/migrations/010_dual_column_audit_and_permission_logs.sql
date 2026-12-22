-- Varnam Boutique QR Inventory, Assisted Selling & Counter Billing
-- 010_dual_column_audit_and_permission_logs.sql
-- Idempotent upgrade for Two-Column Audit Logs (Salesperson | Admin & Owner)
-- and Owner-Only Permission Assignment Logs.

-- ============================================================================
-- 1. Harden public.audit_logs
-- ============================================================================
ALTER TABLE public.audit_logs
  ADD COLUMN IF NOT EXISTS branch_id uuid,
  ADD COLUMN IF NOT EXISTS display_code text,
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Backfill display_code from existing before_json / after_json where present
UPDATE public.audit_logs
SET display_code = COALESCE(
  NULLIF(after_json->>'display_code', ''),
  NULLIF(before_json->>'display_code', ''),
  NULLIF(after_json->>'tag_code', ''),
  NULLIF(before_json->>'tag_code', '')
)
WHERE display_code IS NULL
  AND (
    after_json ? 'display_code' OR before_json ? 'display_code'
    OR after_json ? 'tag_code' OR before_json ? 'tag_code'
  );

-- Normalize any legacy actor_role values before applying CHECK constraint
UPDATE public.audit_logs al
SET actor_role = sm.role
FROM public.shop_members sm
WHERE al.actor_user_id = sm.user_id
  AND al.shop_id = sm.shop_id
  AND (al.actor_role IS NULL OR al.actor_role NOT IN ('salesperson', 'billing_manager', 'admin', 'owner', 'system'));

UPDATE public.audit_logs
SET actor_role = 'system'
WHERE actor_role IS NULL
   OR actor_role NOT IN ('salesperson', 'billing_manager', 'admin', 'owner', 'system');

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'audit_logs_actor_role_check'
  ) THEN
    ALTER TABLE public.audit_logs
      ADD CONSTRAINT audit_logs_actor_role_check
      CHECK (actor_role IN ('salesperson', 'billing_manager', 'admin', 'owner', 'system'));
  END IF;
END;
$$;

-- Composite indexes for fast dual-column queries
CREATE INDEX IF NOT EXISTS idx_audit_logs_shop_role_created
  ON public.audit_logs (shop_id, actor_role, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_shop_action_created
  ON public.audit_logs (shop_id, action, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_shop_display_code
  ON public.audit_logs (shop_id, display_code);

CREATE INDEX IF NOT EXISTS idx_audit_logs_shop_actor_created
  ON public.audit_logs (shop_id, actor_user_id, created_at DESC);

-- Ensure append-only immutability trigger exists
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

-- Ensure strict RLS: SELECT only for active owner/admin (plus service_role)
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "audit_logs_select_admin" ON public.audit_logs;
CREATE POLICY "audit_logs_select_admin" ON public.audit_logs
  FOR SELECT TO authenticated
  USING (public.has_shop_role(shop_id, ARRAY['owner', 'admin']));

-- ============================================================================
-- 2. Harden public.permission_assignment_logs (Owner-Only SELECT)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.permission_assignment_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  target_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  target_staff_code text,
  permission_key text NOT NULL,
  old_value text,
  new_value text NOT NULL,
  changed_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  changed_by_role text NOT NULL,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.permission_assignment_logs
  ADD COLUMN IF NOT EXISTS target_staff_code text;

UPDATE public.permission_assignment_logs pl
SET target_staff_code = sm.staff_code
FROM public.shop_members sm
WHERE pl.target_user_id = sm.user_id
  AND pl.shop_id = sm.shop_id
  AND pl.target_staff_code IS NULL
  AND sm.staff_code IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_perm_logs_shop_created
  ON public.permission_assignment_logs (shop_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_perm_logs_shop_target_created
  ON public.permission_assignment_logs (shop_id, target_user_id, created_at DESC);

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

DROP POLICY IF EXISTS "perm_logs_select_owner_only" ON public.permission_assignment_logs;
CREATE POLICY "perm_logs_select_owner_only" ON public.permission_assignment_logs
  FOR SELECT TO authenticated
  USING (public.has_shop_role(shop_id, ARRAY['owner']));
