-- ============================================================================
-- Migration 025: Fix generate_qr_batch seq_number & Auto-number Duplicate Shop Codes
-- ============================================================================
-- 1. Fixes `public.generate_qr_batch` (called by `provision_new_shop`) to
--    populate `seq_number`, `display_code`, and `needs_print` and sync
--    `public.shop_qr_sequences` so starter QR tag creation never fails with
--    NOT NULL violation on `qr_tags.seq_number`.
-- 2. Updates `public.provision_new_shop` to automatically append a numeric
--    suffix (2, 3, ..., fitting within 3-5 uppercase alphanumeric chars) if
--    the requested `shop_code` already exists in `public.shops`.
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
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    PERFORM public.assert_shop_role(p_shop_id, ARRAY['owner', 'admin']);
  END IF;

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

  -- Ensure shop_qr_sequences row exists and take the higher sequence cursor
  INSERT INTO public.shop_qr_sequences (shop_id, last_seq)
  VALUES (p_shop_id, 0)
  ON CONFLICT (shop_id) DO NOTHING;

  SELECT GREATEST(
    COALESCE(v_shop.next_tag_seq, 1),
    COALESCE((SELECT last_seq + 1 FROM public.shop_qr_sequences WHERE shop_id = p_shop_id), 1),
    COALESCE((SELECT MAX(seq_number) + 1 FROM public.qr_tags WHERE shop_id = p_shop_id), 1)
  ) INTO v_start_seq;

  v_batch_no := COALESCE(v_shop.next_batch_no, 1);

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
        INSERT INTO public.qr_tags (
          shop_id, tag_code, display_code, seq_number, short_token, batch_no, status, needs_print
        )
        VALUES (
          p_shop_id, v_tag_code, v_tag_code, v_seq, v_short_token, v_batch_no, 'available', true
        )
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
        'display_code', v_tag.display_code,
        'seq_number', v_tag.seq_number,
        'short_token', v_tag.short_token,
        'batch_no', v_tag.batch_no,
        'status', v_tag.status
      )
    );
  END LOOP;

  UPDATE public.shop_qr_sequences
  SET last_seq = v_start_seq + p_count - 1,
      updated_at = now()
  WHERE shop_id = p_shop_id;

  RETURN jsonb_build_object(
    'batch_no', v_batch_no,
    'count', p_count,
    'first_code', v_first_code,
    'last_code', v_last_code,
    'tags', v_tags
  );
END;
$$;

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
  v_base text := upper(regexp_replace(btrim(COALESCE(p_shop_code, '')), '[^A-Za-z0-9]', '', 'g'));
  v_code text;
  v_suffix int := 1;
  v_shop public.shops%ROWTYPE;
  v_batch jsonb := NULL;
BEGIN
  IF char_length(v_base) < 3 THEN
    RAISE EXCEPTION 'VALIDATION: shop_code must be at least 3 alphanumeric characters';
  END IF;
  v_base := left(v_base, 5);
  v_code := v_base;

  -- Automatically append a numeric suffix if this shop_code is already taken
  WHILE EXISTS (SELECT 1 FROM public.shops WHERE shop_code = v_code) LOOP
    v_suffix := v_suffix + 1;
    IF v_suffix > 999 THEN
      RAISE EXCEPTION 'CONFLICT: Could not allocate a unique shop code for %', v_base;
    END IF;
    v_code := left(v_base, GREATEST(1, 5 - char_length(v_suffix::text))) || v_suffix::text;
  END LOOP;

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
