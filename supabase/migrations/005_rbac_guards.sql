-- Varnam Boutique QR Inventory, Assisted Selling & Counter Billing
-- 005_rbac_guards.sql
-- Strict End-to-End RBAC: owner, admin, billing_manager, salesperson
-- Idempotent & safe to run against existing Shop #1 (VRN) data.

-- ============================================================================
-- 1. Role Schema, Branch Column, Active Flag & Void/Discount Metadata
-- ============================================================================

ALTER TABLE public.shop_members
  ADD COLUMN IF NOT EXISTS branch_id uuid NULL,
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

-- Backfill branch_id to shop_id for existing single-branch rows
UPDATE public.shop_members
SET branch_id = shop_id
WHERE branch_id IS NULL;

-- Migrate any legacy role labels cleanly
UPDATE public.shop_members
SET role = 'billing_manager'
WHERE role = 'cashier';

UPDATE public.shop_members
SET role = 'salesperson'
WHERE role = 'staff';

-- Enforce exact 4-role CHECK constraint
ALTER TABLE public.shop_members
  DROP CONSTRAINT IF EXISTS shop_members_role_check;

ALTER TABLE public.shop_members
  ADD CONSTRAINT shop_members_role_check
  CHECK (role IN ('owner', 'admin', 'billing_manager', 'salesperson'));

-- Shop-level discount override cap for billing_manager
ALTER TABLE public.shops
  ADD COLUMN IF NOT EXISTS max_discount_pct numeric(5,2) NOT NULL DEFAULT 10.00;

-- Invoice void audit metadata
ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS voided_by uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS voided_at timestamptz,
  ADD COLUMN IF NOT EXISTS void_reason text;

-- Support 'invoice_voided' in qr_tag_events audit log
ALTER TABLE public.qr_tag_events
  DROP CONSTRAINT IF EXISTS qr_tag_events_event_type_check;

ALTER TABLE public.qr_tag_events
  ADD CONSTRAINT qr_tag_events_event_type_check
  CHECK (event_type IN (
    'batch_created', 'assigned', 'replaced', 'unclipped_freed',
    'marked_lost', 'marked_damaged', 'marked_retired',
    'sold', 'returned', 'moved_group', 'invoice_voided'
  ));

-- ============================================================================
-- 2. SECURITY DEFINER Membership & Role Helpers (No RLS Recursion)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_active_membership(
  p_shop_id uuid,
  p_user_id uuid DEFAULT auth.uid()
)
RETURNS TABLE (
  member_id uuid,
  shop_id uuid,
  branch_id uuid,
  user_id uuid,
  role text,
  is_active boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    sm.id,
    sm.shop_id,
    COALESCE(sm.branch_id, sm.shop_id),
    sm.user_id,
    sm.role,
    sm.is_active
  FROM public.shop_members sm
  WHERE sm.shop_id = p_shop_id
    AND sm.user_id = p_user_id
    AND sm.is_active = true
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.has_shop_role(p_shop_id uuid, p_roles text[])
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.shop_members sm
    WHERE sm.shop_id = p_shop_id
      AND sm.user_id = auth.uid()
      AND sm.is_active = true
      AND sm.role = ANY (p_roles)
  );
$$;

CREATE OR REPLACE FUNCTION public.is_shop_member(p_shop_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT public.has_shop_role(
    p_shop_id,
    ARRAY['owner', 'admin', 'billing_manager', 'salesperson']
  );
$$;

CREATE OR REPLACE FUNCTION public.assert_shop_role(p_shop_id uuid, p_roles text[])
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF COALESCE(auth.role(), '') = 'service_role' THEN
    RETURN;
  END IF;

  IF NOT public.has_shop_role(p_shop_id, p_roles) THEN
    RAISE EXCEPTION 'FORBIDDEN: Insufficient permissions for this shop';
  END IF;
END;
$$;

-- ============================================================================
-- 3. Strict RLS Policies for shop_members & Operational Tables
-- ============================================================================

-- Replace legacy floor-role policies that referenced 'cashier'
DROP POLICY IF EXISTS "members_admin_insert_floor" ON public.shop_members;
DROP POLICY IF EXISTS "members_admin_update_floor" ON public.shop_members;
DROP POLICY IF EXISTS "members_admin_delete_floor" ON public.shop_members;
DROP POLICY IF EXISTS "members_owner_write" ON public.shop_members;
DROP POLICY IF EXISTS "members_admin_write" ON public.shop_members;

-- Owner: full management over any membership in their shop
CREATE POLICY "members_owner_write" ON public.shop_members
  FOR ALL TO authenticated
  USING (public.has_shop_role(shop_id, ARRAY['owner']))
  WITH CHECK (public.has_shop_role(shop_id, ARRAY['owner']));

-- Admin: can INSERT only billing_manager / salesperson inside their shop/branch
CREATE POLICY "members_admin_insert_floor" ON public.shop_members
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_shop_role(shop_id, ARRAY['admin'])
    AND role IN ('billing_manager', 'salesperson')
  );

-- Admin: can UPDATE only billing_manager / salesperson (no self-promotion or owner/admin edits)
CREATE POLICY "members_admin_update_floor" ON public.shop_members
  FOR UPDATE TO authenticated
  USING (
    public.has_shop_role(shop_id, ARRAY['admin'])
    AND role IN ('billing_manager', 'salesperson')
  )
  WITH CHECK (
    public.has_shop_role(shop_id, ARRAY['admin'])
    AND role IN ('billing_manager', 'salesperson')
  );

-- Admin: can DELETE only billing_manager / salesperson
CREATE POLICY "members_admin_delete_floor" ON public.shop_members
  FOR DELETE TO authenticated
  USING (
    public.has_shop_role(shop_id, ARRAY['admin'])
    AND role IN ('billing_manager', 'salesperson')
  );

-- Tighten invoice read access: billing roles + owner/admin only (salesperson denied)
DROP POLICY IF EXISTS "invoices_member_select" ON public.invoices;
CREATE POLICY "invoices_member_select" ON public.invoices
  FOR SELECT TO authenticated
  USING (public.has_shop_role(shop_id, ARRAY['owner', 'admin', 'billing_manager']));

DROP POLICY IF EXISTS "invoice_items_member_select" ON public.invoice_items;
CREATE POLICY "invoice_items_member_select" ON public.invoice_items
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.invoices inv
      WHERE inv.id = invoice_items.invoice_id
        AND public.has_shop_role(inv.shop_id, ARRAY['owner', 'admin', 'billing_manager'])
    )
  );

DROP POLICY IF EXISTS "invoice_payments_member_select" ON public.invoice_payments;
CREATE POLICY "invoice_payments_member_select" ON public.invoice_payments
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.invoices inv
      WHERE inv.id = invoice_payments.invoice_id
        AND public.has_shop_role(inv.shop_id, ARRAY['owner', 'admin', 'billing_manager'])
    )
  );

-- Ensure last active owner guard stays active
DROP TRIGGER IF EXISTS trg_protect_last_owner ON public.shop_members;
CREATE TRIGGER trg_protect_last_owner
  BEFORE UPDATE OR DELETE ON public.shop_members
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_last_active_owner();

-- ============================================================================
-- 4. Atomic RPC Role Guard Updates (Preserves FOR UPDATE locks & snapshots)
-- ============================================================================

DO $$
DECLARE
  v_def text;
BEGIN
  -- 4a. create_checkout_invoice: owner, admin, billing_manager ONLY
  SELECT pg_get_functiondef(p.oid) INTO v_def
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'create_checkout_invoice'
  LIMIT 1;

  IF v_def IS NOT NULL THEN
    v_def := replace(
      v_def,
      $old$ARRAY['owner', 'admin', 'salesperson', 'cashier']$old$,
      $new$ARRAY['owner', 'admin', 'billing_manager']$new$
    );
    v_def := replace(
      v_def,
      $old$ARRAY['owner', 'admin', 'cashier']$old$,
      $new$ARRAY['owner', 'admin', 'billing_manager']$new$
    );
    EXECUTE v_def;
  END IF;

  -- 4b. unclip_and_free_tags: owner, admin, billing_manager ONLY
  SELECT pg_get_functiondef(p.oid) INTO v_def
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'unclip_and_free_tags'
  LIMIT 1;

  IF v_def IS NOT NULL THEN
    v_def := replace(
      v_def,
      $old$ARRAY['owner', 'admin', 'salesperson', 'cashier']$old$,
      $new$ARRAY['owner', 'admin', 'billing_manager']$new$
    );
    v_def := replace(
      v_def,
      $old$ARRAY['owner', 'admin', 'cashier']$old$,
      $new$ARRAY['owner', 'admin', 'billing_manager']$new$
    );
    EXECUTE v_def;
  END IF;

  -- 4c. process_item_return: owner, admin, billing_manager ONLY
  SELECT pg_get_functiondef(p.oid) INTO v_def
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'process_item_return'
  LIMIT 1;

  IF v_def IS NOT NULL THEN
    v_def := replace(
      v_def,
      $old$ARRAY['owner', 'admin', 'cashier']$old$,
      $new$ARRAY['owner', 'admin', 'billing_manager']$new$
    );
    EXECUTE v_def;
  END IF;

  -- 4d. replace_item_qr_tag: owner, admin, billing_manager, salesperson
  SELECT pg_get_functiondef(p.oid) INTO v_def
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'replace_item_qr_tag'
  LIMIT 1;

  IF v_def IS NOT NULL AND position('billing_manager' IN v_def) = 0 THEN
    v_def := replace(
      v_def,
      $old$ARRAY['owner', 'admin', 'salesperson']$old$,
      $new$ARRAY['owner', 'admin', 'billing_manager', 'salesperson']$new$
    );
    EXECUTE v_def;
  END IF;
END;
$$;

-- ============================================================================
-- 5. Atomic void_invoice RPC (Owner & Admin ONLY)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.void_invoice(
  p_shop_id uuid,
  p_invoice_id uuid,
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
  v_inv public.invoices%ROWTYPE;
BEGIN
  PERFORM public.assert_shop_role(p_shop_id, ARRAY['owner', 'admin']);

  SELECT * INTO v_inv
  FROM public.invoices
  WHERE id = p_invoice_id AND shop_id = p_shop_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Invoice not found in this shop';
  END IF;

  IF v_inv.status = 'voided' THEN
    RAISE EXCEPTION 'CONFLICT: Invoice is already voided';
  END IF;

  UPDATE public.invoices
  SET status = 'voided',
      voided_by = v_actor,
      voided_at = now(),
      void_reason = NULLIF(btrim(p_reason), '')
  WHERE id = v_inv.id;

  INSERT INTO public.qr_tag_events (
    shop_id, event_type, note, actor_id
  )
  VALUES (
    p_shop_id,
    'invoice_voided',
    'Voided invoice ' || v_inv.invoice_number ||
      CASE WHEN NULLIF(btrim(p_reason), '') IS NOT NULL
           THEN ' (' || btrim(p_reason) || ')'
           ELSE '' END,
    v_actor
  );

  RETURN jsonb_build_object(
    'invoice_id', v_inv.id,
    'invoice_number', v_inv.invoice_number,
    'status', 'voided',
    'voided_by', v_actor,
    'voided_at', now()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.void_invoice(uuid, uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.void_invoice(uuid, uuid, text, uuid) TO authenticated, service_role;

-- ============================================================================
-- 6. Atomic manage_staff_member RPC (DB-level privilege-escalation protection)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.manage_staff_member(
  p_shop_id uuid,
  p_action text,               -- 'create' | 'update' | 'delete'
  p_target_user_id uuid DEFAULT NULL,
  p_member_id uuid DEFAULT NULL,
  p_role text DEFAULT NULL,
  p_branch_id uuid DEFAULT NULL,
  p_is_active boolean DEFAULT NULL,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := COALESCE(auth.uid(), p_actor_id);
  v_actor_role text;
  v_actor_branch uuid;
  v_existing public.shop_members%ROWTYPE;
  v_result public.shop_members%ROWTYPE;
  v_other_owners int;
  v_eff_branch uuid := COALESCE(p_branch_id, p_shop_id);
BEGIN
  IF COALESCE(auth.role(), '') = 'service_role' THEN
    v_actor_role := 'owner';
    v_actor_branch := p_shop_id;
  ELSE
    SELECT sm.role, COALESCE(sm.branch_id, sm.shop_id)
    INTO v_actor_role, v_actor_branch
    FROM public.shop_members sm
    WHERE sm.shop_id = p_shop_id
      AND sm.user_id = v_actor
      AND sm.is_active = true;

    IF v_actor_role IS NULL OR v_actor_role NOT IN ('owner', 'admin') THEN
      RAISE EXCEPTION 'FORBIDDEN: Only Owner or Admin can manage staff members';
    END IF;
  END IF;

  IF p_action = 'create' THEN
    IF p_target_user_id IS NULL OR p_role IS NULL THEN
      RAISE EXCEPTION 'VALIDATION: target_user_id and role are required';
    END IF;

    IF p_role NOT IN ('owner', 'admin', 'billing_manager', 'salesperson') THEN
      RAISE EXCEPTION 'VALIDATION: Invalid role %', p_role;
    END IF;

    IF v_actor_role = 'admin' THEN
      IF p_role NOT IN ('billing_manager', 'salesperson') THEN
        RAISE EXCEPTION 'FORBIDDEN: Admins can only create billing_manager or salesperson accounts';
      END IF;
      v_eff_branch := v_actor_branch;
    END IF;

    INSERT INTO public.shop_members (shop_id, branch_id, user_id, role, is_active)
    VALUES (p_shop_id, v_eff_branch, p_target_user_id, p_role, COALESCE(p_is_active, true))
    RETURNING * INTO v_result;

    RETURN to_jsonb(v_result);
  END IF;

  IF p_member_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION: member_id is required for %', p_action;
  END IF;

  SELECT * INTO v_existing
  FROM public.shop_members
  WHERE id = p_member_id AND shop_id = p_shop_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Staff member not found in this shop';
  END IF;

  -- Escalation protection for Admin
  IF v_actor_role = 'admin' THEN
    IF v_existing.role NOT IN ('billing_manager', 'salesperson') THEN
      RAISE EXCEPTION 'FORBIDDEN: Admins cannot modify Owner or Admin accounts';
    END IF;
    IF COALESCE(v_existing.branch_id, v_existing.shop_id) <> v_actor_branch THEN
      RAISE EXCEPTION 'FORBIDDEN: Admins can only manage staff within their assigned branch';
    END IF;
    IF p_role IS NOT NULL AND p_role NOT IN ('billing_manager', 'salesperson') THEN
      RAISE EXCEPTION 'FORBIDDEN: Admins cannot promote members to Owner or Admin';
    END IF;
  END IF;

  -- Last active owner protection
  IF v_existing.role = 'owner' AND v_existing.is_active = true THEN
    IF p_action = 'delete'
       OR (p_role IS NOT NULL AND p_role <> 'owner')
       OR (p_is_active IS NOT NULL AND p_is_active = false) THEN
      SELECT COUNT(*) INTO v_other_owners
      FROM public.shop_members
      WHERE shop_id = p_shop_id
        AND id <> v_existing.id
        AND role = 'owner'
        AND is_active = true;

      IF v_other_owners = 0 THEN
        RAISE EXCEPTION 'CONFLICT: Cannot remove, deactivate, or demote the last active owner';
      END IF;
    END IF;
  END IF;

  IF p_action = 'update' THEN
    IF p_role IS NOT NULL AND p_role NOT IN ('owner', 'admin', 'billing_manager', 'salesperson') THEN
      RAISE EXCEPTION 'VALIDATION: Invalid role %', p_role;
    END IF;

    UPDATE public.shop_members
    SET role = COALESCE(p_role, role),
        branch_id = CASE
          WHEN v_actor_role = 'owner' AND p_branch_id IS NOT NULL THEN p_branch_id
          ELSE branch_id
        END,
        is_active = COALESCE(p_is_active, is_active)
    WHERE id = v_existing.id
    RETURNING * INTO v_result;

    RETURN to_jsonb(v_result);
  ELSIF p_action = 'delete' THEN
    DELETE FROM public.shop_members WHERE id = v_existing.id;
    RETURN jsonb_build_object('deleted', true, 'id', v_existing.id, 'user_id', v_existing.user_id);
  ELSE
    RAISE EXCEPTION 'VALIDATION: Unknown action %', p_action;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.manage_staff_member(uuid, text, uuid, uuid, text, uuid, boolean, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.manage_staff_member(uuid, text, uuid, uuid, text, uuid, boolean, uuid) TO authenticated, service_role;
