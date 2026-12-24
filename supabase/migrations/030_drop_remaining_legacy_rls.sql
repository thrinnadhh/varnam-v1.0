-- ============================================================================
-- Migration 030: Drop Remaining Legacy RLS Write Policies & Revoke Direct DML
-- ============================================================================
-- Verified zero client-side browser components perform direct INSERT/UPDATE/
-- DELETE against these tables; all mutations flow through Next.js server
-- routes using service_role. Preserves all tenant-scoped SELECT policies and
-- column-level revocations (staff_pin_hash, cost_price, compensation_note).
-- ============================================================================

-- shops: drop direct update policies
DROP POLICY IF EXISTS "shops_admin_update" ON public.shops;
DROP POLICY IF EXISTS "shops_owner_admin_update" ON public.shops;
DROP POLICY IF EXISTS "shops_update_admin" ON public.shops;
DROP POLICY IF EXISTS "shops_select_member" ON public.shops;

-- dress_groups: drop direct write policies
DROP POLICY IF EXISTS "groups_staff_update" ON public.dress_groups;
DROP POLICY IF EXISTS "groups_admin_delete" ON public.dress_groups;

-- shop_departments & department_staff: drop direct authenticated write policies
DROP POLICY IF EXISTS "shop_departments_write_owner" ON public.shop_departments;
DROP POLICY IF EXISTS "department_staff_write_owner" ON public.department_staff;

-- Defense-in-depth: revoke direct PostgREST DML from PUBLIC, anon, authenticated
-- across all 9 server-managed tables
REVOKE INSERT, UPDATE, DELETE ON TABLE public.shops FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.dress_groups FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.invoices FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.invoice_items FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.invoice_payments FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.qr_tags FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.qr_tag_events FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.shop_departments FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.department_staff FROM PUBLIC, anon, authenticated;

-- Also drop any dynamically-named legacy INSERT/UPDATE/DELETE/ALL policies on these tables
-- that might exist on remote from pre-migration manual setup.
DO $$
DECLARE
  pol record;
BEGIN
  FOR pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN (
        'shops',
        'dress_groups',
        'invoices',
        'invoice_items',
        'invoice_payments',
        'qr_tags',
        'qr_tag_events',
        'shop_departments',
        'department_staff'
      )
      AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', pol.policyname, pol.schemaname, pol.tablename);
  END LOOP;
END;
$$;
