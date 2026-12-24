-- ============================================================================
-- Migration 029: Drop Legacy {public} RLS Policies on Inventory Tables
-- ============================================================================
-- Discovered during Agent 5 live verification (Suite G4):
-- Remote DB retained legacy {public}-scoped permissive policies on
-- design_variants and dress_items that bypassed 028_mantis_closure.sql drops.
-- ============================================================================

DROP POLICY IF EXISTS "design_variants_delete_admin" ON public.design_variants;
DROP POLICY IF EXISTS "design_variants_insert_member" ON public.design_variants;
DROP POLICY IF EXISTS "design_variants_select_member" ON public.design_variants;
DROP POLICY IF EXISTS "design_variants_update_member" ON public.design_variants;

DROP POLICY IF EXISTS "dress_items_member_all" ON public.dress_items;

-- Defense-in-depth: revoke direct PostgREST DML on server-managed inventory tables
REVOKE INSERT, UPDATE, DELETE ON TABLE public.design_variants FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.dress_items FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.variant_photos FROM PUBLIC, anon, authenticated;
