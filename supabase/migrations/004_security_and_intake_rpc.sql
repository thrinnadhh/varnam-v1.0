-- Varnam Boutique QR Inventory, Assisted Selling & Counter Billing
-- 004_security_and_intake_rpc.sql
-- 1. Tightens shop_members RLS (Owner vs Admin governance + last-owner guard)
-- 2. Adds atomic pair_intake_batch RPC (prevents partial Clone x N failures)

-- ============================================================================
-- 1. Tighten shop_members RLS
-- ============================================================================

DROP POLICY IF EXISTS "members_admin_write" ON public.shop_members;

-- Owner: full management over any membership in their shop
CREATE POLICY "members_owner_write" ON public.shop_members
  FOR ALL TO authenticated
  USING (public.has_shop_role(shop_id, ARRAY['owner']))
  WITH CHECK (public.has_shop_role(shop_id, ARRAY['owner']));

-- Admin: can INSERT only salesperson / cashier
CREATE POLICY "members_admin_insert_floor" ON public.shop_members
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_shop_role(shop_id, ARRAY['admin'])
    AND role IN ('salesperson', 'cashier')
  );

-- Admin: can UPDATE only salesperson / cashier rows (and cannot promote to admin/owner)
CREATE POLICY "members_admin_update_floor" ON public.shop_members
  FOR UPDATE TO authenticated
  USING (
    public.has_shop_role(shop_id, ARRAY['admin'])
    AND role IN ('salesperson', 'cashier')
  )
  WITH CHECK (
    public.has_shop_role(shop_id, ARRAY['admin'])
    AND role IN ('salesperson', 'cashier')
  );

-- Admin: can DELETE only salesperson / cashier rows
CREATE POLICY "members_admin_delete_floor" ON public.shop_members
  FOR DELETE TO authenticated
  USING (
    public.has_shop_role(shop_id, ARRAY['admin'])
    AND role IN ('salesperson', 'cashier')
  );

-- Guard: prevent deactivating, demoting, or deleting the last active owner in a shop
CREATE OR REPLACE FUNCTION public.protect_last_active_owner()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_other_owners int;
BEGIN
  IF OLD.role = 'owner' AND OLD.is_active = true THEN
    IF TG_OP = 'DELETE' OR NEW.role <> 'owner' OR NEW.is_active = false THEN
      SELECT COUNT(*) INTO v_other_owners
      FROM public.shop_members
      WHERE shop_id = OLD.shop_id
        AND id <> OLD.id
        AND role = 'owner'
        AND is_active = true;

      IF v_other_owners = 0 THEN
        RAISE EXCEPTION 'CONFLICT: Cannot remove, deactivate, or demote the last active owner of a shop';
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_last_owner ON public.shop_members;
CREATE TRIGGER trg_protect_last_owner
  BEFORE UPDATE OR DELETE ON public.shop_members
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_last_active_owner();

-- ============================================================================
-- 2. Atomic pair_intake_batch RPC (Prevents partial Clone x N failures)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.pair_intake_batch(
  p_shop_id uuid,
  p_payload jsonb,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := COALESCE(auth.uid(), p_actor_id);
  v_is_admin boolean;
  v_group_id uuid := NULLIF(p_payload->>'group_id', '')::uuid;
  v_existing_variant_id uuid := NULLIF(p_payload->>'existing_variant_id', '')::uuid;
  v_variant_id uuid;
  v_tag_ids uuid[];
  v_raw_tag_count int;
  v_locked_count int;
  v_piece jsonb;
  v_tag public.qr_tags%ROWTYPE;
  v_item public.dress_items%ROWTYPE;
  v_created_items jsonb := '[]'::jsonb;
  v_short_tokens text[] := ARRAY[]::text[];
  v_cost_price numeric(10,2);
  v_image_urls text[];
BEGIN
  PERFORM public.assert_shop_role(p_shop_id, ARRAY['owner', 'admin', 'salesperson']);

  v_is_admin := (
    COALESCE(auth.role(), '') = 'service_role'
    OR public.has_shop_role(p_shop_id, ARRAY['owner', 'admin'])
  );

  IF v_group_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.dress_groups WHERE id = v_group_id AND shop_id = p_shop_id
  ) THEN
    RAISE EXCEPTION 'NOT_FOUND: Dress group not found in this shop';
  END IF;

  IF jsonb_typeof(p_payload->'pieces') <> 'array' OR jsonb_array_length(p_payload->'pieces') = 0 THEN
    RAISE EXCEPTION 'VALIDATION: At least one piece with a QR tag is required';
  END IF;

  -- Extract & deduplicate all qr_tag_ids
  SELECT
    COUNT(*),
    COALESCE(array_agg(DISTINCT (elem->>'qr_tag_id')::uuid), ARRAY[]::uuid[])
  INTO v_raw_tag_count, v_tag_ids
  FROM jsonb_array_elements(p_payload->'pieces') AS elem;

  IF v_raw_tag_count <> cardinality(v_tag_ids) THEN
    RAISE EXCEPTION 'VALIDATION: Duplicate QR tag found in intake batch';
  END IF;

  -- Lock all referenced QR tags in deterministic sorted UUID order
  SELECT COUNT(*) INTO v_locked_count
  FROM (
    SELECT id
    FROM public.qr_tags
    WHERE id = ANY (v_tag_ids) AND shop_id = p_shop_id
    ORDER BY id
    FOR UPDATE
  ) locked;

  IF v_locked_count <> cardinality(v_tag_ids) THEN
    RAISE EXCEPTION 'NOT_FOUND: One or more QR tags do not belong to this shop';
  END IF;

  -- Verify every locked tag is strictly 'available'
  FOR v_tag IN
    SELECT * FROM public.qr_tags WHERE id = ANY (v_tag_ids) ORDER BY id
  LOOP
    IF v_tag.status <> 'available' THEN
      RAISE EXCEPTION 'CONFLICT: QR tag % is currently %', v_tag.tag_code, v_tag.status;
    END IF;
  END LOOP;

  -- Validate existing variant or insert a new one
  IF v_existing_variant_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.design_variants
      WHERE id = v_existing_variant_id AND shop_id = p_shop_id AND group_id = v_group_id
    ) THEN
      RAISE EXCEPTION 'NOT_FOUND: Existing variant not found in this group';
    END IF;
    v_variant_id := v_existing_variant_id;
  ELSE
    SELECT COALESCE(array_agg(x), ARRAY[]::text[]) INTO v_image_urls
    FROM jsonb_array_elements_text(COALESCE(p_payload->'image_urls', '[]'::jsonb)) x;

    IF cardinality(v_image_urls) = 0 THEN
      RAISE EXCEPTION 'VALIDATION: At least one image URL is required for a new design variant';
    END IF;

    -- Force cost_price = NULL if caller is salesperson
    v_cost_price := CASE
      WHEN v_is_admin AND NULLIF(p_payload->>'cost_price', '') IS NOT NULL
        THEN ROUND((p_payload->>'cost_price')::numeric, 2)
      ELSE NULL
    END;

    INSERT INTO public.design_variants (
      shop_id, group_id, origin_group_id, color_label, image_urls,
      retail_price, cost_price, fabric_override, hsn_code, tax_rate
    )
    VALUES (
      p_shop_id,
      v_group_id,
      v_group_id,
      COALESCE(NULLIF(btrim(p_payload->>'color_label'), ''), 'New Design'),
      v_image_urls,
      ROUND(COALESCE((p_payload->>'retail_price')::numeric, 0), 2),
      v_cost_price,
      NULLIF(btrim(p_payload->>'fabric_override'), ''),
      NULLIF(btrim(p_payload->>'hsn_code'), ''),
      COALESCE((p_payload->>'tax_rate')::numeric, 0)
    )
    RETURNING id INTO v_variant_id;
  END IF;

  -- Mark tags assigned, insert items, and log events atomically
  FOR v_piece IN SELECT * FROM jsonb_array_elements(p_payload->'pieces') LOOP
    SELECT * INTO v_tag FROM public.qr_tags WHERE id = (v_piece->>'qr_tag_id')::uuid;

    UPDATE public.qr_tags
    SET status = 'assigned', updated_at = now()
    WHERE id = v_tag.id;

    INSERT INTO public.dress_items (
      shop_id, variant_id, size_code, shelf_note, active_qr_tag_id, status
    )
    VALUES (
      p_shop_id,
      v_variant_id,
      COALESCE(NULLIF(upper(btrim(v_piece->>'size_code')), ''), 'FREE'),
      NULLIF(btrim(v_piece->>'shelf_note'), ''),
      v_tag.id,
      'available'
    )
    RETURNING * INTO v_item;

    INSERT INTO public.qr_tag_events (
      shop_id, qr_tag_id, dress_item_id, variant_id, to_group_id, event_type, note, actor_id
    )
    VALUES (
      p_shop_id, v_tag.id, v_item.id, v_variant_id, v_group_id, 'assigned',
      'Intake batch pair (' || v_item.size_code || ')', v_actor
    );

    v_short_tokens := array_append(v_short_tokens, v_tag.short_token);
    v_created_items := v_created_items || jsonb_build_array(
      jsonb_build_object(
        'item_id', v_item.id,
        'size_code', v_item.size_code,
        'tag_id', v_tag.id,
        'tag_code', v_tag.tag_code,
        'short_token', v_tag.short_token
      )
    );
  END LOOP;

  RETURN jsonb_build_object(
    'variant_id', v_variant_id,
    'group_id', v_group_id,
    'created_items', v_created_items,
    'short_tokens', v_short_tokens
  );
END;
$$;

REVOKE ALL ON FUNCTION public.pair_intake_batch(uuid, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pair_intake_batch(uuid, jsonb, uuid) TO authenticated, service_role;
