-- Varnam Boutique QR Inventory, Assisted Selling & Counter Billing
-- 002_rpc_functions.sql
-- Deterministic ORDER BY id FOR UPDATE locks, explicit role checks,
-- zero TEMP TABLE usage (PgBouncer safe), and cache-invalidation return payloads.

-- ============================================================================
-- Role & Token Helpers
-- ============================================================================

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
    ARRAY['owner', 'admin', 'salesperson', 'cashier']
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

-- Unambiguous 31-char alphabet (excludes 0, O, 1, I, L) with rejection sampling
CREATE OR REPLACE FUNCTION public.generate_short_token(p_len int DEFAULT 6)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_alphabet CONSTANT text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  v_alpha_len CONSTANT int := 31;
  v_max_byte CONSTANT int := 248; -- 31 * 8 (eliminates modulo bias)
  v_result text := '';
  v_bytes bytea;
  v_byte int;
  v_idx int;
BEGIN
  IF p_len < 4 OR p_len > 12 THEN
    RAISE EXCEPTION 'VALIDATION: Token length must be between 4 and 12';
  END IF;

  WHILE char_length(v_result) < p_len LOOP
    v_bytes := gen_random_bytes(p_len * 2);
    FOR v_idx IN 0..(octet_length(v_bytes) - 1) LOOP
      v_byte := get_byte(v_bytes, v_idx);
      IF v_byte < v_max_byte THEN
        v_result := v_result || substr(v_alphabet, (v_byte % v_alpha_len) + 1, 1);
        EXIT WHEN char_length(v_result) = p_len;
      END IF;
    END LOOP;
  END LOOP;

  RETURN v_result;
END;
$$;

-- ============================================================================
-- 1. Create Dress Group (Atomic group_code allocation)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.create_dress_group(
  p_shop_id uuid,
  p_title text,
  p_category text DEFAULT NULL,
  p_fabric_note text DEFAULT NULL,
  p_base_price numeric(10,2) DEFAULT 0
)
RETURNS public.dress_groups
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_seq int;
  v_group_code text;
  v_row public.dress_groups;
BEGIN
  PERFORM public.assert_shop_role(p_shop_id, ARRAY['owner', 'admin', 'salesperson']);

  IF NULLIF(btrim(p_title), '') IS NULL THEN
    RAISE EXCEPTION 'VALIDATION: Group title is required';
  END IF;
  IF p_base_price < 0 THEN
    RAISE EXCEPTION 'VALIDATION: Base price cannot be negative';
  END IF;

  UPDATE public.shops
  SET next_group_seq = next_group_seq + 1
  WHERE id = p_shop_id
  RETURNING next_group_seq - 1 INTO v_seq;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Shop not found';
  END IF;

  v_group_code := 'GRP-' || lpad(v_seq::text, GREATEST(3, char_length(v_seq::text)), '0');

  INSERT INTO public.dress_groups (shop_id, group_code, title, category, fabric_note, base_price)
  VALUES (p_shop_id, v_group_code, btrim(p_title), NULLIF(btrim(p_category), ''), NULLIF(btrim(p_fabric_note), ''), ROUND(p_base_price, 2))
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

-- ============================================================================
-- 2. Generate Bulk QR Sticker Batch
-- ============================================================================
CREATE OR REPLACE FUNCTION public.generate_qr_batch(
  p_shop_id uuid,
  p_count int,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_shop public.shops%ROWTYPE;
  v_actor uuid := COALESCE(auth.uid(), p_actor_id);
  v_batch_no int;
  v_start_seq int;
  v_seq int;
  v_tag_code text;
  v_short_token text;
  v_tag public.qr_tags%ROWTYPE;
  v_tags jsonb := '[]'::jsonb;
  v_first_code text;
  v_last_code text;
  v_i int;
BEGIN
  PERFORM public.assert_shop_role(p_shop_id, ARRAY['owner', 'admin']);

  IF p_count < 1 OR p_count > 500 THEN
    RAISE EXCEPTION 'VALIDATION: Batch count must be between 1 and 500';
  END IF;

  SELECT * INTO v_shop
  FROM public.shops
  WHERE id = p_shop_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Shop not found';
  END IF;

  v_batch_no := v_shop.next_batch_no;
  v_start_seq := v_shop.next_tag_seq;

  UPDATE public.shops
  SET next_tag_seq = v_start_seq + p_count,
      next_batch_no = v_batch_no + 1
  WHERE id = p_shop_id;

  FOR v_i IN 0..(p_count - 1) LOOP
    v_seq := v_start_seq + v_i;
    v_tag_code := v_shop.shop_code || '-' || lpad(v_seq::text, GREATEST(4, char_length(v_seq::text)), '0');

    LOOP
      v_short_token := public.generate_short_token(6);
      BEGIN
        INSERT INTO public.qr_tags (shop_id, tag_code, short_token, batch_no, status)
        VALUES (p_shop_id, v_tag_code, v_short_token, v_batch_no, 'available')
        RETURNING * INTO v_tag;
        EXIT;
      EXCEPTION WHEN unique_violation THEN
        NULL;
      END;
    END LOOP;

    IF v_i = 0 THEN v_first_code := v_tag_code; END IF;
    v_last_code := v_tag_code;

    INSERT INTO public.qr_tag_events (shop_id, qr_tag_id, event_type, note, actor_id)
    VALUES (p_shop_id, v_tag.id, 'batch_created', 'Batch #' || v_batch_no, v_actor);

    v_tags := v_tags || jsonb_build_array(
      jsonb_build_object(
        'id', v_tag.id,
        'tag_code', v_tag.tag_code,
        'short_token', v_tag.short_token,
        'batch_no', v_tag.batch_no,
        'status', v_tag.status
      )
    );
  END LOOP;

  RETURN jsonb_build_object(
    'batch_no', v_batch_no,
    'start_tag_code', v_first_code,
    'end_tag_code', v_last_code,
    'count', p_count,
    'tags', v_tags
  );
END;
$$;

-- ============================================================================
-- 3. Pair One Physical Dress Item With a Free QR Tag
-- ============================================================================
CREATE OR REPLACE FUNCTION public.pair_item_with_tag(
  p_shop_id uuid,
  p_variant_id uuid,
  p_size_code text,
  p_shelf_note text,
  p_qr_tag_id uuid,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := COALESCE(auth.uid(), p_actor_id);
  v_variant public.design_variants%ROWTYPE;
  v_tag public.qr_tags%ROWTYPE;
  v_item public.dress_items%ROWTYPE;
  v_size text := COALESCE(NULLIF(upper(btrim(p_size_code)), ''), 'FREE');
BEGIN
  PERFORM public.assert_shop_role(p_shop_id, ARRAY['owner', 'admin', 'salesperson']);

  SELECT * INTO v_variant
  FROM public.design_variants
  WHERE id = p_variant_id AND shop_id = p_shop_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Design variant not found in this shop';
  END IF;

  SELECT * INTO v_tag
  FROM public.qr_tags
  WHERE id = p_qr_tag_id AND shop_id = p_shop_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: QR tag not found in this shop';
  END IF;

  IF v_tag.status <> 'available' THEN
    RAISE EXCEPTION 'CONFLICT: QR tag % is currently %', v_tag.tag_code, v_tag.status;
  END IF;

  UPDATE public.qr_tags
  SET status = 'assigned', updated_at = now()
  WHERE id = v_tag.id;

  INSERT INTO public.dress_items (
    shop_id, variant_id, size_code, shelf_note, active_qr_tag_id, status
  )
  VALUES (
    p_shop_id, v_variant.id, v_size, NULLIF(btrim(p_shelf_note), ''), v_tag.id, 'available'
  )
  RETURNING * INTO v_item;

  INSERT INTO public.qr_tag_events (
    shop_id, qr_tag_id, dress_item_id, variant_id, to_group_id, event_type, actor_id
  )
  VALUES (
    p_shop_id, v_tag.id, v_item.id, v_variant.id, v_variant.group_id, 'assigned', v_actor
  );

  RETURN jsonb_build_object(
    'item_id', v_item.id,
    'variant_id', v_variant.id,
    'group_id', v_variant.group_id,
    'size_code', v_item.size_code,
    'tag_id', v_tag.id,
    'tag_code', v_tag.tag_code,
    'short_token', v_tag.short_token
  );
END;
$$;

-- ============================================================================
-- 4. Replace Lost / Damaged / Retired QR Tag (or detach if p_new_qr_tag_id NULL)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.replace_item_qr_tag(
  p_shop_id uuid,
  p_dress_item_id uuid,
  p_new_qr_tag_id uuid DEFAULT NULL,
  p_old_reason text DEFAULT 'lost',
  p_note text DEFAULT NULL,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := COALESCE(auth.uid(), p_actor_id);
  v_item public.dress_items%ROWTYPE;
  v_variant public.design_variants%ROWTYPE;
  v_old_tag public.qr_tags%ROWTYPE;
  v_new_tag public.qr_tags%ROWTYPE;
  v_old_event text;
  v_lock_ids uuid[];
  v_short_tokens text[] := ARRAY[]::text[];
BEGIN
  PERFORM public.assert_shop_role(p_shop_id, ARRAY['owner', 'admin', 'salesperson']);

  IF p_old_reason NOT IN ('lost', 'damaged', 'retired') THEN
    RAISE EXCEPTION 'VALIDATION: Invalid old tag reason: %', p_old_reason;
  END IF;

  SELECT * INTO v_item
  FROM public.dress_items
  WHERE id = p_dress_item_id AND shop_id = p_shop_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Dress item not found in this shop';
  END IF;

  IF v_item.active_qr_tag_id IS NOT NULL AND p_new_qr_tag_id IS NOT NULL
     AND v_item.active_qr_tag_id = p_new_qr_tag_id THEN
    RAISE EXCEPTION 'VALIDATION: New QR tag cannot be the same as the current tag';
  END IF;

  IF v_item.status = 'sold' AND p_new_qr_tag_id IS NOT NULL THEN
    RAISE EXCEPTION 'CONFLICT: Cannot bind a new tag to an already sold piece';
  END IF;

  SELECT * INTO v_variant FROM public.design_variants WHERE id = v_item.variant_id;

  v_lock_ids := array_remove(ARRAY[v_item.active_qr_tag_id, p_new_qr_tag_id], NULL);
  IF cardinality(v_lock_ids) > 0 THEN
    PERFORM 1
    FROM public.qr_tags
    WHERE id = ANY (v_lock_ids)
    ORDER BY id
    FOR UPDATE;
  END IF;

  IF v_item.active_qr_tag_id IS NOT NULL THEN
    SELECT * INTO v_old_tag FROM public.qr_tags WHERE id = v_item.active_qr_tag_id;
    UPDATE public.qr_tags
    SET status = p_old_reason, updated_at = now()
    WHERE id = v_old_tag.id;

    v_old_event := CASE p_old_reason
      WHEN 'lost' THEN 'marked_lost'
      WHEN 'damaged' THEN 'marked_damaged'
      ELSE 'marked_retired'
    END;

    INSERT INTO public.qr_tag_events (
      shop_id, qr_tag_id, dress_item_id, variant_id, from_group_id, event_type, note, actor_id
    )
    VALUES (
      p_shop_id, v_old_tag.id, v_item.id, v_variant.id, v_variant.group_id, v_old_event, p_note, v_actor
    );

    v_short_tokens := array_append(v_short_tokens, v_old_tag.short_token);
  END IF;

  IF p_new_qr_tag_id IS NOT NULL THEN
    SELECT * INTO v_new_tag
    FROM public.qr_tags
    WHERE id = p_new_qr_tag_id AND shop_id = p_shop_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: Replacement QR tag not found in this shop';
    END IF;

    IF v_new_tag.status <> 'available' THEN
      RAISE EXCEPTION 'CONFLICT: Replacement tag % is currently %', v_new_tag.tag_code, v_new_tag.status;
    END IF;

    UPDATE public.qr_tags
    SET status = 'assigned', updated_at = now()
    WHERE id = v_new_tag.id;

    UPDATE public.dress_items
    SET active_qr_tag_id = v_new_tag.id
    WHERE id = v_item.id;

    INSERT INTO public.qr_tag_events (
      shop_id, qr_tag_id, dress_item_id, variant_id, to_group_id, event_type, note, actor_id
    )
    VALUES (
      p_shop_id, v_new_tag.id, v_item.id, v_variant.id, v_variant.group_id, 'replaced',
      COALESCE(p_note, 'Replaced ' || COALESCE(v_old_tag.tag_code, 'untagged')), v_actor
    );

    v_short_tokens := array_append(v_short_tokens, v_new_tag.short_token);
  ELSE
    UPDATE public.dress_items
    SET active_qr_tag_id = NULL
    WHERE id = v_item.id;
  END IF;

  RETURN jsonb_build_object(
    'dress_item_id', v_item.id,
    'variant_id', v_variant.id,
    'group_id', v_variant.group_id,
    'old_tag_code', v_old_tag.tag_code,
    'new_tag_code', v_new_tag.tag_code,
    'short_tokens', v_short_tokens
  );
END;
$$;

-- ============================================================================
-- 5. Move Entire Design Variant or Split One Physical Piece Across Groups
-- ============================================================================
CREATE OR REPLACE FUNCTION public.move_variant_or_item_to_group(
  p_shop_id uuid,
  p_target_group_id uuid,
  p_variant_id uuid,
  p_dress_item_id uuid DEFAULT NULL,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := COALESCE(auth.uid(), p_actor_id);
  v_var public.design_variants%ROWTYPE;
  v_src public.dress_groups%ROWTYPE;
  v_dst public.dress_groups%ROWTYPE;
  v_item public.dress_items%ROWTYPE;
  v_src_group_id uuid;
  v_eff_fabric text;
  v_new_fabric_override text;
  v_item_count int;
  v_moved_variant_id uuid;
  v_short_tokens text[];
BEGIN
  PERFORM public.assert_shop_role(p_shop_id, ARRAY['owner', 'admin', 'salesperson']);

  SELECT group_id INTO v_src_group_id
  FROM public.design_variants
  WHERE id = p_variant_id AND shop_id = p_shop_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Variant not found in this shop';
  END IF;

  IF v_src_group_id = p_target_group_id THEN
    RAISE EXCEPTION 'VALIDATION: Variant is already in the target group';
  END IF;

  PERFORM 1
  FROM public.dress_groups
  WHERE id IN (v_src_group_id, p_target_group_id)
  ORDER BY id
  FOR UPDATE;

  SELECT * INTO v_src FROM public.dress_groups WHERE id = v_src_group_id AND shop_id = p_shop_id;
  SELECT * INTO v_dst FROM public.dress_groups WHERE id = p_target_group_id AND shop_id = p_shop_id;

  IF v_src.id IS NULL OR v_dst.id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: Source or target group not found in this shop';
  END IF;

  SELECT * INTO v_var FROM public.design_variants WHERE id = p_variant_id FOR UPDATE;

  IF v_var.group_id <> v_src.id THEN
    RAISE EXCEPTION 'CONFLICT: Variant moved concurrently; please retry';
  END IF;

  v_eff_fabric := COALESCE(NULLIF(btrim(v_var.fabric_override), ''), NULLIF(btrim(v_src.fabric_note), ''));
  v_new_fabric_override := CASE
    WHEN v_eff_fabric IS DISTINCT FROM NULLIF(btrim(v_dst.fabric_note), '') THEN v_eff_fabric
    ELSE NULL
  END;

  IF p_dress_item_id IS NOT NULL THEN
    SELECT * INTO v_item
    FROM public.dress_items
    WHERE id = p_dress_item_id AND shop_id = p_shop_id AND variant_id = v_var.id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'NOT_FOUND: Dress item not found in this variant';
    END IF;

    SELECT COUNT(*) INTO v_item_count
    FROM public.dress_items
    WHERE variant_id = v_var.id;

    IF v_item_count > 1 THEN
      INSERT INTO public.design_variants (
        shop_id, group_id, origin_group_id, color_label, image_urls,
        retail_price, cost_price, fabric_override, hsn_code, tax_rate
      )
      VALUES (
        v_var.shop_id, v_dst.id, COALESCE(v_var.origin_group_id, v_src.id),
        v_var.color_label, v_var.image_urls, v_var.retail_price, v_var.cost_price,
        v_new_fabric_override, v_var.hsn_code, v_var.tax_rate
      )
      RETURNING id INTO v_moved_variant_id;

      UPDATE public.dress_items
      SET variant_id = v_moved_variant_id
      WHERE id = v_item.id;
    ELSE
      UPDATE public.design_variants
      SET group_id = v_dst.id,
          origin_group_id = COALESCE(origin_group_id, v_src.id),
          fabric_override = v_new_fabric_override
      WHERE id = v_var.id;
      v_moved_variant_id := v_var.id;
    END IF;

    SELECT COALESCE(array_agg(t.short_token), ARRAY[]::text[]) INTO v_short_tokens
    FROM public.qr_tags t
    WHERE t.id = v_item.active_qr_tag_id;
  ELSE
    UPDATE public.design_variants
    SET group_id = v_dst.id,
        origin_group_id = COALESCE(origin_group_id, v_src.id),
        fabric_override = v_new_fabric_override
    WHERE id = v_var.id;
    v_moved_variant_id := v_var.id;

    SELECT COALESCE(array_agg(t.short_token), ARRAY[]::text[]) INTO v_short_tokens
    FROM public.dress_items di
    JOIN public.qr_tags t ON t.id = di.active_qr_tag_id
    WHERE di.variant_id = v_var.id;
  END IF;

  INSERT INTO public.qr_tag_events (
    shop_id, qr_tag_id, dress_item_id, variant_id,
    from_group_id, to_group_id, event_type, actor_id
  )
  VALUES (
    p_shop_id,
    CASE WHEN p_dress_item_id IS NOT NULL THEN v_item.active_qr_tag_id ELSE NULL END,
    p_dress_item_id,
    v_moved_variant_id,
    v_src.id,
    v_dst.id,
    'moved_group',
    v_actor
  );

  RETURN jsonb_build_object(
    'moved_variant_id', v_moved_variant_id,
    'source_variant_id', v_var.id,
    'source_group_id', v_src.id,
    'target_group_id', v_dst.id,
    'short_tokens', v_short_tokens
  );
END;
$$;

-- ============================================================================
-- 6. Atomic Counter Billing Checkout (GST-inclusive MRP aware)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.create_checkout_invoice(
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
  v_shop public.shops%ROWTYPE;
  v_item_ids uuid[];
  v_raw_item_count int;
  v_locked_count int;
  v_line jsonb;
  v_lines_prepared jsonb := '[]'::jsonb;
  v_line_count int;
  v_idx int := 0;
  v_dress_item public.dress_items%ROWTYPE;
  v_variant public.design_variants%ROWTYPE;
  v_tag public.qr_tags%ROWTYPE;
  v_dress_item_id uuid;
  v_qty int;
  v_unit_price numeric(10,2);
  v_line_disc numeric(10,2);
  v_gross numeric(10,2);
  v_net_before_bill numeric(10,2);
  v_tax_rate numeric(5,2);
  v_hsn text;
  v_desc text;
  v_size text;
  v_subtotal numeric(10,2) := 0;
  v_line_disc_total numeric(10,2) := 0;
  v_net_total numeric(10,2) := 0;
  v_bill_disc numeric(10,2) := COALESCE((p_payload->>'bill_discount_amount')::numeric, (p_payload->>'discount_amount')::numeric, 0);
  v_bill_disc_remaining numeric(10,2);
  v_bill_disc_share numeric(10,2);
  v_after_bill_disc numeric(10,2);
  v_line_tax numeric(10,2);
  v_line_total numeric(10,2);
  v_tax_total numeric(10,2) := 0;
  v_grand_total numeric(10,2) := 0;
  v_payment jsonb;
  v_pay_sum numeric(10,2) := 0;
  v_pay_method text;
  v_pay_amount numeric(10,2);
  v_inv_seq int;
  v_inv_no text;
  v_invoice public.invoices%ROWTYPE;
  v_pending_tags jsonb := '[]'::jsonb;
  v_short_tokens text[] := ARRAY[]::text[];
  v_variant_ids uuid[] := ARRAY[]::uuid[];
  v_group_ids uuid[] := ARRAY[]::uuid[];
BEGIN
  PERFORM public.assert_shop_role(p_shop_id, ARRAY['owner', 'admin', 'salesperson', 'cashier']);

  IF jsonb_typeof(p_payload->'items') <> 'array' OR jsonb_array_length(p_payload->'items') = 0 THEN
    RAISE EXCEPTION 'VALIDATION: Checkout must contain at least one line item';
  END IF;

  IF jsonb_typeof(p_payload->'payments') <> 'array' OR jsonb_array_length(p_payload->'payments') = 0 THEN
    RAISE EXCEPTION 'VALIDATION: At least one payment row is required';
  END IF;

  IF v_bill_disc < 0 THEN
    RAISE EXCEPTION 'VALIDATION: Bill discount cannot be negative';
  END IF;

  SELECT * INTO v_shop
  FROM public.shops
  WHERE id = p_shop_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Shop not found';
  END IF;

  SELECT
    COUNT(*),
    COALESCE(array_agg(DISTINCT (elem->>'dress_item_id')::uuid), ARRAY[]::uuid[])
  INTO v_raw_item_count, v_item_ids
  FROM jsonb_array_elements(p_payload->'items') AS elem
  WHERE NULLIF(elem->>'dress_item_id', '') IS NOT NULL;

  IF v_raw_item_count <> cardinality(v_item_ids) THEN
    RAISE EXCEPTION 'VALIDATION: Duplicate dress item found in checkout cart';
  END IF;

  IF cardinality(v_item_ids) > 0 THEN
    SELECT COUNT(*) INTO v_locked_count
    FROM (
      SELECT id
      FROM public.dress_items
      WHERE id = ANY (v_item_ids) AND shop_id = p_shop_id
      ORDER BY id
      FOR UPDATE
    ) locked;

    IF v_locked_count <> cardinality(v_item_ids) THEN
      RAISE EXCEPTION 'NOT_FOUND: One or more dress items do not belong to this shop';
    END IF;
  END IF;

  FOR v_line IN SELECT * FROM jsonb_array_elements(p_payload->'items') LOOP
    v_dress_item_id := NULLIF(v_line->>'dress_item_id', '')::uuid;
    v_line_disc := ROUND(COALESCE((v_line->>'discount_amount')::numeric, 0), 2);

    IF v_dress_item_id IS NOT NULL THEN
      SELECT * INTO v_dress_item FROM public.dress_items WHERE id = v_dress_item_id;
      IF v_dress_item.status <> 'available' THEN
        RAISE EXCEPTION 'CONFLICT: Dress item % is already %', v_dress_item.id, v_dress_item.status;
      END IF;

      SELECT * INTO v_variant FROM public.design_variants WHERE id = v_dress_item.variant_id;
      SELECT * INTO v_tag FROM public.qr_tags WHERE id = v_dress_item.active_qr_tag_id;

      v_qty := 1;
      v_unit_price := ROUND(v_variant.retail_price, 2);
      v_tax_rate := CASE WHEN v_shop.billing_mode = 'tax_invoice' THEN v_variant.tax_rate ELSE 0 END;
      v_hsn := v_variant.hsn_code;
      v_desc := COALESCE(NULLIF(btrim(v_line->>'description'), ''), v_variant.color_label);
      v_size := v_dress_item.size_code;

      v_variant_ids := array_append(v_variant_ids, v_variant.id);
      v_group_ids := array_append(v_group_ids, v_variant.group_id);
      IF v_tag.id IS NOT NULL THEN
        v_short_tokens := array_append(v_short_tokens, v_tag.short_token);
        v_pending_tags := v_pending_tags || jsonb_build_array(
          jsonb_build_object(
            'tag_id', v_tag.id,
            'qr_tag_id', v_tag.id,
            'tag_code', v_tag.tag_code,
            'short_token', v_tag.short_token,
            'dress_item_id', v_dress_item.id
          )
        );
      END IF;
    ELSE
      v_qty := COALESCE((v_line->>'qty')::int, 1);
      v_unit_price := ROUND(COALESCE((v_line->>'unit_price')::numeric, 0), 2);
      v_tax_rate := CASE WHEN v_shop.billing_mode = 'tax_invoice'
                         THEN COALESCE((v_line->>'tax_rate')::numeric, 0) ELSE 0 END;
      v_hsn := NULLIF(btrim(v_line->>'hsn_code'), '');
      v_desc := NULLIF(btrim(v_line->>'description'), '');
      v_size := NULL;
      v_variant := NULL;
      v_tag := NULL;

      IF v_desc IS NULL OR v_qty < 1 OR v_unit_price < 0 THEN
        RAISE EXCEPTION 'VALIDATION: Invalid custom add-on line item';
      END IF;
    END IF;

    v_gross := ROUND(v_unit_price * v_qty, 2);
    IF v_line_disc < 0 OR v_line_disc > v_gross THEN
      RAISE EXCEPTION 'VALIDATION: Line discount exceeds item total for %', v_desc;
    END IF;

    v_net_before_bill := v_gross - v_line_disc;
    v_subtotal := v_subtotal + v_gross;
    v_line_disc_total := v_line_disc_total + v_line_disc;
    v_net_total := v_net_total + v_net_before_bill;

    v_lines_prepared := v_lines_prepared || jsonb_build_array(
      jsonb_build_object(
        'dress_item_id', v_dress_item_id,
        'variant_id', CASE WHEN v_dress_item_id IS NOT NULL THEN v_variant.id ELSE NULL END,
        'tag_code_snapshot', CASE WHEN v_dress_item_id IS NOT NULL THEN v_tag.tag_code ELSE NULL END,
        'description', v_desc,
        'size_snapshot', v_size,
        'hsn_snapshot', v_hsn,
        'qty', v_qty,
        'unit_price', v_unit_price,
        'line_disc', v_line_disc,
        'net_before_bill', v_net_before_bill,
        'tax_rate', v_tax_rate
      )
    );
  END LOOP;

  IF v_bill_disc > v_net_total THEN
    RAISE EXCEPTION 'VALIDATION: Bill discount exceeds net subtotal';
  END IF;

  v_line_count := jsonb_array_length(v_lines_prepared);
  v_bill_disc_remaining := ROUND(v_bill_disc, 2);

  FOR v_idx IN 1..v_line_count LOOP
    v_line := v_lines_prepared->(v_idx - 1);
    v_net_before_bill := (v_line->>'net_before_bill')::numeric;
    v_tax_rate := (v_line->>'tax_rate')::numeric;

    IF v_net_total = 0 OR v_bill_disc = 0 THEN
      v_bill_disc_share := 0;
    ELSIF v_idx = v_line_count THEN
      v_bill_disc_share := v_bill_disc_remaining;
    ELSE
      v_bill_disc_share := LEAST(
        v_bill_disc_remaining,
        ROUND(v_bill_disc * (v_net_before_bill / v_net_total), 2)
      );
    END IF;
    v_bill_disc_remaining := v_bill_disc_remaining - v_bill_disc_share;

    v_after_bill_disc := v_net_before_bill - v_bill_disc_share;

    IF v_shop.billing_mode = 'tax_invoice' AND v_tax_rate > 0 THEN
      IF v_shop.is_tax_inclusive THEN
        v_line_tax := ROUND(v_after_bill_disc * v_tax_rate / (100 + v_tax_rate), 2);
        v_line_total := v_after_bill_disc;
      ELSE
        v_line_tax := ROUND(v_after_bill_disc * v_tax_rate / 100, 2);
        v_line_total := v_after_bill_disc + v_line_tax;
      END IF;
    ELSE
      v_line_tax := 0;
      v_line_total := v_after_bill_disc;
    END IF;

    v_tax_total := v_tax_total + v_line_tax;
    v_grand_total := v_grand_total + v_line_total;

    v_lines_prepared := jsonb_set(
      v_lines_prepared,
      ARRAY[(v_idx - 1)::text],
      v_line || jsonb_build_object(
        'total_disc', (v_line->>'line_disc')::numeric + v_bill_disc_share,
        'tax_amount', v_line_tax,
        'line_total', v_line_total
      )
    );
  END LOOP;

  FOR v_payment IN SELECT * FROM jsonb_array_elements(p_payload->'payments') LOOP
    v_pay_method := v_payment->>'method';
    v_pay_amount := ROUND(COALESCE((v_payment->>'amount')::numeric, 0), 2);

    IF v_pay_method NOT IN ('cash', 'upi', 'card', 'store_credit') OR v_pay_amount <= 0 THEN
      RAISE EXCEPTION 'VALIDATION: Invalid payment row (%)', v_pay_method;
    END IF;
    v_pay_sum := v_pay_sum + v_pay_amount;
  END LOOP;

  IF ABS(v_pay_sum - v_grand_total) > 0.01 THEN
    RAISE EXCEPTION 'VALIDATION: Payment total (%) does not match grand total (%)', v_pay_sum, v_grand_total;
  END IF;

  v_inv_seq := v_shop.next_invoice_seq;
  UPDATE public.shops SET next_invoice_seq = v_inv_seq + 1 WHERE id = p_shop_id;

  v_inv_no := (CASE WHEN v_shop.billing_mode = 'tax_invoice' THEN 'INV-' ELSE 'REC-' END)
    || v_shop.shop_code || '-'
    || lpad(v_inv_seq::text, GREATEST(5, char_length(v_inv_seq::text)), '0');

  INSERT INTO public.invoices (
    shop_id, invoice_number, invoice_type, customer_name, customer_phone,
    subtotal, discount_amount, tax_amount, grand_total, status, created_by
  )
  VALUES (
    p_shop_id, v_inv_no, v_shop.billing_mode,
    NULLIF(btrim(p_payload->>'customer_name'), ''),
    NULLIF(btrim(p_payload->>'customer_phone'), ''),
    v_subtotal, v_line_disc_total + ROUND(v_bill_disc, 2), v_tax_total, v_grand_total,
    'completed', v_actor
  )
  RETURNING * INTO v_invoice;

  FOR v_line IN SELECT * FROM jsonb_array_elements(v_lines_prepared) LOOP
    v_dress_item_id := NULLIF(v_line->>'dress_item_id', '')::uuid;

    INSERT INTO public.invoice_items (
      invoice_id, dress_item_id, variant_id, tag_code_snapshot,
      description_snapshot, size_snapshot, hsn_snapshot, qty,
      unit_price, discount_amount, tax_rate, tax_amount, line_total, line_status
    )
    VALUES (
      v_invoice.id,
      v_dress_item_id,
      NULLIF(v_line->>'variant_id', '')::uuid,
      v_line->>'tag_code_snapshot',
      v_line->>'description',
      v_line->>'size_snapshot',
      v_line->>'hsn_snapshot',
      (v_line->>'qty')::int,
      (v_line->>'unit_price')::numeric,
      (v_line->>'total_disc')::numeric,
      (v_line->>'tax_rate')::numeric,
      (v_line->>'tax_amount')::numeric,
      (v_line->>'line_total')::numeric,
      'sold'
    );

    IF v_dress_item_id IS NOT NULL THEN
      UPDATE public.dress_items
      SET status = 'sold', sold_at = now()
      WHERE id = v_dress_item_id;

      INSERT INTO public.qr_tag_events (
        shop_id, qr_tag_id, dress_item_id, variant_id, event_type, note, actor_id
      )
      SELECT
        p_shop_id, di.active_qr_tag_id, di.id, di.variant_id,
        'sold', 'Invoice ' || v_inv_no, v_actor
      FROM public.dress_items di
      WHERE di.id = v_dress_item_id;
    END IF;
  END LOOP;

  FOR v_payment IN SELECT * FROM jsonb_array_elements(p_payload->'payments') LOOP
    INSERT INTO public.invoice_payments (invoice_id, method, amount, reference_note)
    VALUES (
      v_invoice.id,
      v_payment->>'method',
      ROUND((v_payment->>'amount')::numeric, 2),
      NULLIF(btrim(v_payment->>'reference_note'), '')
    );
  END LOOP;

  RETURN jsonb_build_object(
    'invoice_id', v_invoice.id,
    'invoice_number', v_invoice.invoice_number,
    'public_token', v_invoice.public_token,
    'subtotal', v_invoice.subtotal,
    'discount_amount', v_invoice.discount_amount,
    'tax_amount', v_invoice.tax_amount,
    'grand_total', v_invoice.grand_total,
    'pending_unclip_tags', v_pending_tags,
    'short_tokens', (SELECT COALESCE(array_agg(DISTINCT x), ARRAY[]::text[]) FROM unnest(v_short_tokens) x),
    'variant_ids', (SELECT COALESCE(array_agg(DISTINCT x), ARRAY[]::uuid[]) FROM unnest(v_variant_ids) x),
    'group_ids', (SELECT COALESCE(array_agg(DISTINCT x), ARRAY[]::uuid[]) FROM unnest(v_group_ids) x)
  );
END;
$$;

-- ============================================================================
-- 7. Unclip & Free Reusable QR Tags Back to Available Pool
-- ============================================================================
CREATE OR REPLACE FUNCTION public.unclip_and_free_tags(
  p_shop_id uuid,
  p_qr_tag_ids uuid[],
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := COALESCE(auth.uid(), p_actor_id);
  v_unique_ids uuid[];
  v_tag public.qr_tags%ROWTYPE;
  v_item public.dress_items%ROWTYPE;
  v_group_id uuid;
  v_freed_ids uuid[] := ARRAY[]::uuid[];
  v_short_tokens text[] := ARRAY[]::text[];
  v_variant_ids uuid[] := ARRAY[]::uuid[];
  v_group_ids uuid[] := ARRAY[]::uuid[];
BEGIN
  PERFORM public.assert_shop_role(p_shop_id, ARRAY['owner', 'admin', 'salesperson', 'cashier']);

  SELECT COALESCE(array_agg(DISTINCT x), ARRAY[]::uuid[])
  INTO v_unique_ids
  FROM unnest(p_qr_tag_ids) x
  WHERE x IS NOT NULL;

  IF cardinality(v_unique_ids) = 0 THEN
    RAISE EXCEPTION 'VALIDATION: No QR tag IDs supplied';
  END IF;

  PERFORM 1
  FROM public.qr_tags
  WHERE id = ANY (v_unique_ids)
  ORDER BY id
  FOR UPDATE;

  PERFORM 1
  FROM public.dress_items
  WHERE active_qr_tag_id = ANY (v_unique_ids)
  ORDER BY id
  FOR UPDATE;

  FOR v_tag IN
    SELECT * FROM public.qr_tags
    WHERE id = ANY (v_unique_ids) AND shop_id = p_shop_id
    ORDER BY id
  LOOP
    IF v_tag.status <> 'assigned' THEN
      RAISE EXCEPTION 'CONFLICT: Tag % is %, not assigned', v_tag.tag_code, v_tag.status;
    END IF;

    SELECT * INTO v_item
    FROM public.dress_items
    WHERE active_qr_tag_id = v_tag.id;

    IF FOUND THEN
      IF v_item.status NOT IN ('sold', 'damaged') THEN
        RAISE EXCEPTION 'CONFLICT: Tag % is still linked to an % piece', v_tag.tag_code, v_item.status;
      END IF;

      SELECT group_id INTO v_group_id FROM public.design_variants WHERE id = v_item.variant_id;

      UPDATE public.dress_items
      SET active_qr_tag_id = NULL
      WHERE id = v_item.id;

      v_variant_ids := array_append(v_variant_ids, v_item.variant_id);
      v_group_ids := array_append(v_group_ids, v_group_id);
    END IF;

    UPDATE public.qr_tags
    SET status = 'available', updated_at = now()
    WHERE id = v_tag.id;

    INSERT INTO public.qr_tag_events (
      shop_id, qr_tag_id, dress_item_id, variant_id, from_group_id, event_type, actor_id
    )
    VALUES (
      p_shop_id, v_tag.id, v_item.id, v_item.variant_id, v_group_id, 'unclipped_freed', v_actor
    );

    v_freed_ids := array_append(v_freed_ids, v_tag.id);
    v_short_tokens := array_append(v_short_tokens, v_tag.short_token);
  END LOOP;

  RETURN jsonb_build_object(
    'freed_tag_ids', v_freed_ids,
    'short_tokens', v_short_tokens,
    'variant_ids', (SELECT COALESCE(array_agg(DISTINCT x), ARRAY[]::uuid[]) FROM unnest(v_variant_ids) x),
    'group_ids', (SELECT COALESCE(array_agg(DISTINCT x), ARRAY[]::uuid[]) FROM unnest(v_group_ids) x)
  );
END;
$$;

-- ============================================================================
-- 8. Process Invoice Item Return (Optional Re-tag & Group Relocation)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.process_item_return(
  p_shop_id uuid,
  p_invoice_item_id uuid,
  p_new_qr_tag_id uuid DEFAULT NULL,
  p_target_group_id uuid DEFAULT NULL,
  p_note text DEFAULT NULL,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor uuid := COALESCE(auth.uid(), p_actor_id);
  v_ii public.invoice_items%ROWTYPE;
  v_inv public.invoices%ROWTYPE;
  v_item public.dress_items%ROWTYPE;
  v_variant public.design_variants%ROWTYPE;
  v_tag public.qr_tags%ROWTYPE;
  v_remaining_sold int;
  v_new_inv_status text;
  v_short_tokens text[] := ARRAY[]::text[];
  v_group_ids uuid[] := ARRAY[]::uuid[];
  v_move_res jsonb;
BEGIN
  PERFORM public.assert_shop_role(p_shop_id, ARRAY['owner', 'admin', 'cashier']);

  SELECT * INTO v_ii FROM public.invoice_items WHERE id = p_invoice_item_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Invoice line item not found';
  END IF;

  SELECT * INTO v_inv FROM public.invoices WHERE id = v_ii.invoice_id AND shop_id = p_shop_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Invoice not found in this shop';
  END IF;

  IF v_ii.line_status <> 'sold' THEN
    RAISE EXCEPTION 'CONFLICT: Line item has already been returned';
  END IF;

  UPDATE public.invoice_items
  SET line_status = 'returned', returned_at = now()
  WHERE id = v_ii.id;

  SELECT COUNT(*) INTO v_remaining_sold
  FROM public.invoice_items
  WHERE invoice_id = v_inv.id AND line_status = 'sold';

  v_new_inv_status := CASE WHEN v_remaining_sold = 0 THEN 'returned' ELSE 'partially_returned' END;
  UPDATE public.invoices SET status = v_new_inv_status WHERE id = v_inv.id;

  IF v_ii.dress_item_id IS NOT NULL THEN
    SELECT * INTO v_item
    FROM public.dress_items
    WHERE id = v_ii.dress_item_id AND shop_id = p_shop_id
    FOR UPDATE;

    IF FOUND THEN
      SELECT * INTO v_variant FROM public.design_variants WHERE id = v_item.variant_id;
      v_group_ids := array_append(v_group_ids, v_variant.group_id);

      UPDATE public.dress_items
      SET status = 'available', sold_at = NULL
      WHERE id = v_item.id;

      IF v_item.active_qr_tag_id IS NULL AND p_new_qr_tag_id IS NOT NULL THEN
        SELECT * INTO v_tag
        FROM public.qr_tags
        WHERE id = p_new_qr_tag_id AND shop_id = p_shop_id
        FOR UPDATE;

        IF NOT FOUND OR v_tag.status <> 'available' THEN
          RAISE EXCEPTION 'CONFLICT: Selected return tag is not available';
        END IF;

        UPDATE public.qr_tags SET status = 'assigned', updated_at = now() WHERE id = v_tag.id;
        UPDATE public.dress_items SET active_qr_tag_id = v_tag.id WHERE id = v_item.id;
        v_short_tokens := array_append(v_short_tokens, v_tag.short_token);
      ELSIF v_item.active_qr_tag_id IS NOT NULL THEN
        SELECT * INTO v_tag FROM public.qr_tags WHERE id = v_item.active_qr_tag_id;
        IF FOUND THEN
          v_short_tokens := array_append(v_short_tokens, v_tag.short_token);
        END IF;
      END IF;

      INSERT INTO public.qr_tag_events (
        shop_id, qr_tag_id, dress_item_id, variant_id, to_group_id, event_type, note, actor_id
      )
      VALUES (
        p_shop_id, COALESCE(v_tag.id, v_item.active_qr_tag_id), v_item.id, v_variant.id,
        v_variant.group_id, 'returned',
        COALESCE(p_note, 'Return from ' || v_inv.invoice_number), v_actor
      );

      IF p_target_group_id IS NOT NULL AND p_target_group_id <> v_variant.group_id THEN
        v_move_res := public.move_variant_or_item_to_group(
          p_shop_id, p_target_group_id, v_variant.id, v_item.id, v_actor
        );
        v_group_ids := array_append(v_group_ids, p_target_group_id);
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'invoice_id', v_inv.id,
    'invoice_status', v_new_inv_status,
    'dress_item_id', v_ii.dress_item_id,
    'variant_id', v_item.variant_id,
    'short_tokens', v_short_tokens,
    'group_ids', (SELECT COALESCE(array_agg(DISTINCT x), ARRAY[]::uuid[]) FROM unnest(v_group_ids) x)
  );
END;
$$;

-- ============================================================================
-- 9. Cron-Only Redis Scan Counter Flush
-- ============================================================================
CREATE OR REPLACE FUNCTION public.flush_variant_daily_scans(p_rows jsonb)
RETURNS int
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row jsonb;
  v_count int := 0;
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'FORBIDDEN: service_role only';
  END IF;

  FOR v_row IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    INSERT INTO public.variant_daily_scans (shop_id, variant_id, scan_date, scan_count, updated_at)
    VALUES (
      (v_row->>'shop_id')::uuid,
      (v_row->>'variant_id')::uuid,
      (v_row->>'scan_date')::date,
      GREATEST((v_row->>'scan_count')::int, 0),
      now()
    )
    ON CONFLICT (shop_id, variant_id, scan_date)
    DO UPDATE SET
      scan_count = public.variant_daily_scans.scan_count + EXCLUDED.scan_count,
      updated_at = now();
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

-- Restrict RPC execution strictly to authenticated staff + service_role
REVOKE ALL ON FUNCTION public.generate_short_token(int) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.assert_shop_role(uuid, text[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_dress_group(uuid, text, text, text, numeric) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.generate_qr_batch(uuid, int, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.pair_item_with_tag(uuid, uuid, text, text, uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.replace_item_qr_tag(uuid, uuid, uuid, text, text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.move_variant_or_item_to_group(uuid, uuid, uuid, uuid, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_checkout_invoice(uuid, jsonb, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.unclip_and_free_tags(uuid, uuid[], uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.process_item_return(uuid, uuid, uuid, uuid, text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.flush_variant_daily_scans(jsonb) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_dress_group(uuid, text, text, text, numeric) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.generate_qr_batch(uuid, int, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.pair_item_with_tag(uuid, uuid, text, text, uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.replace_item_qr_tag(uuid, uuid, uuid, text, text, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.move_variant_or_item_to_group(uuid, uuid, uuid, uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_checkout_invoice(uuid, jsonb, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.unclip_and_free_tags(uuid, uuid[], uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.process_item_return(uuid, uuid, uuid, uuid, text, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.flush_variant_daily_scans(jsonb) TO service_role;
