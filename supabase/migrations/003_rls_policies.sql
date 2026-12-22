-- Varnam Boutique QR Inventory, Assisted Selling & Counter Billing
-- 003_rls_policies.sql
-- Strict role-scoped staff RLS. Zero anon reads on tables holding cost_price, shelf_note, or phones.

ALTER TABLE public.shops ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shop_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qr_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dress_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.design_variants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dress_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qr_tag_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.variant_daily_scans ENABLE ROW LEVEL SECURITY;

-- Shops
DROP POLICY IF EXISTS "shops_member_select" ON public.shops;
CREATE POLICY "shops_member_select" ON public.shops
  FOR SELECT TO authenticated
  USING (public.is_shop_member(id));

DROP POLICY IF EXISTS "shops_admin_update" ON public.shops;
CREATE POLICY "shops_admin_update" ON public.shops
  FOR UPDATE TO authenticated
  USING (public.has_shop_role(id, ARRAY['owner', 'admin']))
  WITH CHECK (public.has_shop_role(id, ARRAY['owner', 'admin']));

-- Shop Members
DROP POLICY IF EXISTS "members_self_or_shop_select" ON public.shop_members;
CREATE POLICY "members_self_or_shop_select" ON public.shop_members
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_shop_member(shop_id));

DROP POLICY IF EXISTS "members_admin_write" ON public.shop_members;
CREATE POLICY "members_admin_write" ON public.shop_members
  FOR ALL TO authenticated
  USING (public.has_shop_role(shop_id, ARRAY['owner', 'admin']))
  WITH CHECK (public.has_shop_role(shop_id, ARRAY['owner', 'admin']));

-- QR Tags (batch creation & status transitions go through RPCs)
DROP POLICY IF EXISTS "qr_tags_member_select" ON public.qr_tags;
CREATE POLICY "qr_tags_member_select" ON public.qr_tags
  FOR SELECT TO authenticated
  USING (public.is_shop_member(shop_id));

-- Dress Groups
DROP POLICY IF EXISTS "groups_member_select" ON public.dress_groups;
CREATE POLICY "groups_member_select" ON public.dress_groups
  FOR SELECT TO authenticated
  USING (public.is_shop_member(shop_id));

DROP POLICY IF EXISTS "groups_staff_update" ON public.dress_groups;
CREATE POLICY "groups_staff_update" ON public.dress_groups
  FOR UPDATE TO authenticated
  USING (public.has_shop_role(shop_id, ARRAY['owner', 'admin', 'salesperson']))
  WITH CHECK (public.has_shop_role(shop_id, ARRAY['owner', 'admin', 'salesperson']));

DROP POLICY IF EXISTS "groups_admin_delete" ON public.dress_groups;
CREATE POLICY "groups_admin_delete" ON public.dress_groups
  FOR DELETE TO authenticated
  USING (public.has_shop_role(shop_id, ARRAY['owner', 'admin']));

-- Design Variants
DROP POLICY IF EXISTS "variants_member_select" ON public.design_variants;
CREATE POLICY "variants_member_select" ON public.design_variants
  FOR SELECT TO authenticated
  USING (public.is_shop_member(shop_id));

DROP POLICY IF EXISTS "variants_staff_insert" ON public.design_variants;
CREATE POLICY "variants_staff_insert" ON public.design_variants
  FOR INSERT TO authenticated
  WITH CHECK (public.has_shop_role(shop_id, ARRAY['owner', 'admin', 'salesperson']));

DROP POLICY IF EXISTS "variants_admin_update" ON public.design_variants;
CREATE POLICY "variants_admin_update" ON public.design_variants
  FOR UPDATE TO authenticated
  USING (public.has_shop_role(shop_id, ARRAY['owner', 'admin']))
  WITH CHECK (public.has_shop_role(shop_id, ARRAY['owner', 'admin']));

DROP POLICY IF EXISTS "variants_admin_delete" ON public.design_variants;
CREATE POLICY "variants_admin_delete" ON public.design_variants
  FOR DELETE TO authenticated
  USING (public.has_shop_role(shop_id, ARRAY['owner', 'admin']));

-- Dress Items
DROP POLICY IF EXISTS "items_member_select" ON public.dress_items;
CREATE POLICY "items_member_select" ON public.dress_items
  FOR SELECT TO authenticated
  USING (public.is_shop_member(shop_id));

DROP POLICY IF EXISTS "items_staff_update_shelf" ON public.dress_items;
CREATE POLICY "items_staff_update_shelf" ON public.dress_items
  FOR UPDATE TO authenticated
  USING (public.has_shop_role(shop_id, ARRAY['owner', 'admin', 'salesperson']))
  WITH CHECK (public.has_shop_role(shop_id, ARRAY['owner', 'admin', 'salesperson']));

-- Invoices (read-only directly; writes strictly via checkout/return RPCs)
DROP POLICY IF EXISTS "invoices_member_select" ON public.invoices;
CREATE POLICY "invoices_member_select" ON public.invoices
  FOR SELECT TO authenticated
  USING (public.is_shop_member(shop_id));

DROP POLICY IF EXISTS "invoice_items_member_select" ON public.invoice_items;
CREATE POLICY "invoice_items_member_select" ON public.invoice_items
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.invoices inv
      WHERE inv.id = invoice_items.invoice_id
        AND public.is_shop_member(inv.shop_id)
    )
  );

DROP POLICY IF EXISTS "invoice_payments_member_select" ON public.invoice_payments;
CREATE POLICY "invoice_payments_member_select" ON public.invoice_payments
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.invoices inv
      WHERE inv.id = invoice_payments.invoice_id
        AND public.is_shop_member(inv.shop_id)
    )
  );

-- Audit Events & Scan Rollups (append-only via RPCs)
DROP POLICY IF EXISTS "events_member_select" ON public.qr_tag_events;
CREATE POLICY "events_member_select" ON public.qr_tag_events
  FOR SELECT TO authenticated
  USING (public.is_shop_member(shop_id));

DROP POLICY IF EXISTS "scans_admin_select" ON public.variant_daily_scans;
CREATE POLICY "scans_admin_select" ON public.variant_daily_scans
  FOR SELECT TO authenticated
  USING (public.has_shop_role(shop_id, ARRAY['owner', 'admin']));
