-- Varnam Boutique QR Inventory, Assisted Selling & Counter Billing
-- 008_readable_qr_tag_ids_and_storage_presets.sql
-- Adds sequential human-readable QR Tag IDs (seq_number, display_code, needs_print),
-- shop_qr_sequences, allocate_qr_tag_batch, storage_location_presets,
-- and atomic bind_qr_tag_to_item RPC with strict collision guards.

-- ============================================================================
-- 1. Readable QR Tag ID Columns & Deterministic Backfill
-- ============================================================================
ALTER TABLE public.qr_tags
  ADD COLUMN IF NOT EXISTS seq_number integer,
  ADD COLUMN IF NOT EXISTS display_code text,
  ADD COLUMN IF NOT EXISTS needs_print boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

-- Backfill seq_number from existing tag_code suffix (e.g. VRN-0001 -> 1) or row order
WITH numbered AS (
  SELECT
    id,
    shop_id,
    tag_code,
    CASE
      WHEN tag_code ~ '-[0-9]+$' THEN (regexp_replace(tag_code, '^.*-', ''))::int
      ELSE ROW_NUMBER() OVER (PARTITION BY shop_id ORDER BY created_at, id)::int
    END AS derived_seq
  FROM public.qr_tags
)
UPDATE public.qr_tags t
SET seq_number = COALESCE(t.seq_number, n.derived_seq),
    display_code = COALESCE(t.display_code, t.tag_code)
FROM numbered n
WHERE t.id = n.id
  AND (t.seq_number IS NULL OR t.display_code IS NULL);

-- Ensure NOT NULL & unique constraints
ALTER TABLE public.qr_tags
  ALTER COLUMN seq_number SET NOT NULL,
  ALTER COLUMN display_code SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'uq_qr_tags_shop_seq'
  ) THEN
    ALTER TABLE public.qr_tags
      ADD CONSTRAINT uq_qr_tags_shop_seq UNIQUE (shop_id, seq_number);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'uq_qr_tags_shop_display_code'
  ) THEN
    ALTER TABLE public.qr_tags
      ADD CONSTRAINT uq_qr_tags_shop_display_code UNIQUE (shop_id, display_code);
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_qr_tags_shop_status_seq
  ON public.qr_tags (shop_id, status, seq_number);

-- ============================================================================
-- 2. Atomic Per-Shop Sequence Table & Batch Allocator
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.shop_qr_sequences (
  shop_id uuid PRIMARY KEY REFERENCES public.shops(id) ON DELETE CASCADE,
  last_seq integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.shop_qr_sequences (shop_id, last_seq)
SELECT
  s.id,
  GREATEST(
    COALESCE((SELECT MAX(t.seq_number) FROM public.qr_tags t WHERE t.shop_id = s.id), 0),
    COALESCE(s.next_tag_seq - 1, 0)
  )
FROM public.shops s
ON CONFLICT (shop_id) DO UPDATE
  SET last_seq = GREATEST(public.shop_qr_sequences.last_seq, EXCLUDED.last_seq);

ALTER TABLE public.shop_qr_sequences ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.allocate_qr_tag_batch(
  p_shop_id uuid,
  p_branch_id uuid DEFAULT NULL,
  p_count int DEFAULT 1,
  p_needs_print boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_shop public.shops%ROWTYPE;
  v_last_seq int;
  v_seq int;
  v_code text;
  v_token text;
  v_batch_no int;
  v_tag public.qr_tags%ROWTYPE;
  v_tags jsonb := '[]'::jsonb;
  v_i int;
BEGIN
  IF p_count < 1 OR p_count > 500 THEN
    RAISE EXCEPTION 'VALIDATION: Count must be between 1 and 500';
  END IF;

  SELECT * INTO v_shop FROM public.shops WHERE id = p_shop_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Shop not found';
  END IF;

  INSERT INTO public.shop_qr_sequences (shop_id, last_seq)
  VALUES (p_shop_id, 0)
  ON CONFLICT (shop_id) DO NOTHING;

  SELECT last_seq INTO v_last_seq
  FROM public.shop_qr_sequences
  WHERE shop_id = p_shop_id
  FOR UPDATE;

  v_batch_no := COALESCE(v_shop.next_batch_no, 1);

  FOR v_i IN 1..p_count LOOP
    v_seq := v_last_seq + v_i;
    v_code := v_shop.shop_code || '-' || lpad(v_seq::text, GREATEST(4, char_length(v_seq::text)), '0');

    LOOP
      v_token := public.generate_short_token(6);
      BEGIN
        INSERT INTO public.qr_tags (
          shop_id, tag_code, display_code, seq_number, short_token, batch_no, status, needs_print
        )
        VALUES (
          p_shop_id, v_code, v_code, v_seq, v_token, v_batch_no, 'available', p_needs_print
        )
        RETURNING * INTO v_tag;
        EXIT;
      EXCEPTION WHEN unique_violation THEN
        -- Retry on rare short_token collision
        NULL;
      END;
    END LOOP;

    v_tags := v_tags || jsonb_build_array(
      jsonb_build_object(
        'id', v_tag.id,
        'tag_code', v_tag.tag_code,
        'display_code', v_tag.display_code,
        'seq_number', v_tag.seq_number,
        'short_token', v_tag.short_token,
        'needs_print', v_tag.needs_print,
        'status', v_tag.status
      )
    );
  END LOOP;

  UPDATE public.shop_qr_sequences
  SET last_seq = v_last_seq + p_count, updated_at = now()
  WHERE shop_id = p_shop_id;

  UPDATE public.shops
  SET next_tag_seq = GREATEST(next_tag_seq, v_last_seq + p_count + 1),
      next_batch_no = CASE WHEN p_needs_print THEN next_batch_no ELSE next_batch_no + 1 END
  WHERE id = p_shop_id;

  RETURN jsonb_build_object(
    'batch_no', v_batch_no,
    'count', p_count,
    'tags', v_tags
  );
END;
$$;

-- ============================================================================
-- 3. Storage / Shelf Location Presets on `shops`
-- ============================================================================
ALTER TABLE public.shops
  ADD COLUMN IF NOT EXISTS storage_location_presets jsonb NOT NULL
  DEFAULT '["Rack A1","Rack A2","Bridal Section","Window Display","Trial Room","Godown - Shelf 1"]'::jsonb;

-- ============================================================================
-- 4. Atomic `bind_qr_tag_to_item` RPC with Strict Collision Guards
-- ============================================================================
CREATE OR REPLACE FUNCTION public.bind_qr_tag_to_item(
  p_shop_id uuid,
  p_branch_id uuid,
  p_item_id uuid,
  p_mode text,                          -- 'scan' | 'manual_id' | 'auto_assign'
  p_identifier text DEFAULT NULL,
  p_replace_old_status text DEFAULT 'available',
  p_actor_user_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, pg_temp
AS $$
DECLARE
  v_actor uuid := COALESCE(auth.uid(), p_actor_user_id);
  v_actor_role text;
  v_item public.dress_items%ROWTYPE;
  v_old_tag public.qr_tags%ROWTYPE;
  v_new_tag public.qr_tags%ROWTYPE;
  v_owner_item public.dress_items%ROWTYPE;
  v_owner_variant public.design_variants%ROWTYPE;
  v_old_status text := CASE
    WHEN p_replace_old_status IN ('free', 'available') THEN 'available'
    WHEN p_replace_old_status IN ('damaged', 'lost', 'retired') THEN p_replace_old_status
    ELSE 'available'
  END;
  v_alloc jsonb;
  v_alloc_id uuid;
BEGIN
  -- Role & active check
  IF COALESCE(auth.role(), '') = 'service_role' THEN
    v_actor_role := 'service_role';
  ELSE
    SELECT role INTO v_actor_role
    FROM public.shop_members
    WHERE shop_id = p_shop_id
      AND user_id = v_actor
      AND is_active = true
      AND role IN ('owner', 'admin', 'salesperson', 'billing_manager');

    IF v_actor_role IS NULL THEN
      RAISE EXCEPTION 'FORBIDDEN: Insufficient role to bind QR tag';
    END IF;
  END IF;

  -- Lock target dress item
  SELECT * INTO v_item
  FROM public.dress_items
  WHERE id = p_item_id AND shop_id = p_shop_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Dress item not found in this shop';
  END IF;

  IF v_item.status IN ('sold', 'damaged') THEN
    RAISE EXCEPTION 'ITEM_NOT_BINDABLE: Cannot bind or replace a tag on a % item (use Billing unclip for sold pieces)', v_item.status;
  END IF;

  -- Resolve target QR tag by mode
  IF p_mode = 'scan' THEN
    SELECT * INTO v_new_tag
    FROM public.qr_tags
    WHERE shop_id = p_shop_id AND upper(short_token) = upper(btrim(COALESCE(p_identifier, '')))
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'TAG_NOT_FOUND: No QR tag found for scanned token';
    END IF;
  ELSIF p_mode = 'manual_id' THEN
    SELECT * INTO v_new_tag
    FROM public.qr_tags
    WHERE shop_id = p_shop_id AND upper(display_code) = upper(btrim(COALESCE(p_identifier, '')))
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'TAG_NOT_FOUND: No QR tag found matching %', p_identifier;
    END IF;
  ELSIF p_mode = 'auto_assign' THEN
    SELECT * INTO v_new_tag
    FROM public.qr_tags
    WHERE shop_id = p_shop_id AND status = 'available'
    ORDER BY seq_number ASC
    LIMIT 1
    FOR UPDATE SKIP LOCKED;

    IF NOT FOUND THEN
      v_alloc := public.allocate_qr_tag_batch(p_shop_id, p_branch_id, 1, true);
      v_alloc_id := ((v_alloc->'tags'->0)->>'id')::uuid;
      SELECT * INTO v_new_tag FROM public.qr_tags WHERE id = v_alloc_id FOR UPDATE;
    END IF;
  ELSE
    RAISE EXCEPTION 'VALIDATION: Unknown bind mode %', p_mode;
  END IF;

  -- Collision checks (when not already bound to THIS exact item)
  IF v_new_tag.id IS DISTINCT FROM v_item.active_qr_tag_id THEN
    IF v_new_tag.status IN ('lost', 'damaged', 'retired') THEN
      RAISE EXCEPTION 'TAG_RETIRED: Tag % is marked % and cannot be reused', v_new_tag.display_code, v_new_tag.status;
    END IF;

    IF v_new_tag.status = 'assigned' THEN
      SELECT * INTO v_owner_item
      FROM public.dress_items
      WHERE active_qr_tag_id = v_new_tag.id
      LIMIT 1;

      IF FOUND THEN
        IF v_owner_item.status = 'sold' THEN
          RAISE EXCEPTION 'TAG_PENDING_UNCLIP: Tag % is attached to a sold piece waiting for unclip at Billing', v_new_tag.display_code;
        ELSE
          SELECT * INTO v_owner_variant FROM public.design_variants WHERE id = v_owner_item.variant_id;
          RAISE EXCEPTION 'TAG_ALREADY_ACTIVE: Tag % is already paired to % (%)',
            v_new_tag.display_code,
            COALESCE(v_owner_variant.color_label, 'another dress'),
            v_owner_item.size_code;
        END IF;
      END IF;
    END IF;
  END IF;

  -- Release old tag if replacing on this unsold item
  IF v_item.active_qr_tag_id IS NOT NULL AND v_item.active_qr_tag_id <> v_new_tag.id THEN
    SELECT * INTO v_old_tag FROM public.qr_tags WHERE id = v_item.active_qr_tag_id FOR UPDATE;
    UPDATE public.qr_tags
    SET status = v_old_status, updated_at = now()
    WHERE id = v_old_tag.id;
  END IF;

  -- Bind new tag atomically
  UPDATE public.qr_tags
  SET status = 'assigned', updated_at = now()
  WHERE id = v_new_tag.id;

  UPDATE public.dress_items
  SET active_qr_tag_id = v_new_tag.id
  WHERE id = v_item.id;

  INSERT INTO public.audit_logs (
    shop_id, branch_id, actor_user_id, actor_role, action, entity_type, entity_id,
    before_json, after_json
  )
  VALUES (
    p_shop_id, COALESCE(p_branch_id, p_shop_id), v_actor, v_actor_role,
    CASE WHEN v_old_tag.id IS NOT NULL THEN 'tag.replaced' ELSE 'tag.bound' END,
    'dress_item', v_item.id::text,
    CASE WHEN v_old_tag.id IS NOT NULL
         THEN jsonb_build_object('tag_id', v_old_tag.id, 'display_code', v_old_tag.display_code, 'released_to', v_old_status)
         ELSE NULL END,
    jsonb_build_object('tag_id', v_new_tag.id, 'display_code', v_new_tag.display_code, 'mode', p_mode)
  );

  RETURN jsonb_build_object(
    'item_id', v_item.id,
    'new_tag_id', v_new_tag.id,
    'new_display_code', v_new_tag.display_code,
    'new_short_token', v_new_tag.short_token,
    'needs_print', v_new_tag.needs_print,
    'old_short_token', v_old_tag.short_token,
    'old_display_code', v_old_tag.display_code
  );
END;
$$;

REVOKE ALL ON FUNCTION public.bind_qr_tag_to_item(uuid, uuid, uuid, text, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bind_qr_tag_to_item(uuid, uuid, uuid, text, text, text, uuid) TO authenticated, service_role;
