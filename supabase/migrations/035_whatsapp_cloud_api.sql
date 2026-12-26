-- ============================================================================
-- Migration 035: Meta WhatsApp Business Cloud API Preferences & Delivery Logs
-- ============================================================================

-- 1. Add per-shop WhatsApp preferences (idempotent)
ALTER TABLE public.shops
  ADD COLUMN IF NOT EXISTS whatsapp_mode text NOT NULL DEFAULT 'wa_me'
    CHECK (whatsapp_mode IN ('wa_me', 'cloud_api')),
  ADD COLUMN IF NOT EXISTS whatsapp_auto_send_receipt boolean NOT NULL DEFAULT false;

-- 2. WhatsApp delivery logs with strict idempotency
CREATE TABLE IF NOT EXISTS public.whatsapp_message_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  idempotency_key text NOT NULL UNIQUE,
  event_type text NOT NULL CHECK (event_type IN ('receipt', 'alteration_ready', 'plan_activated', 'test')),
  template_name text NOT NULL,
  recipient_phone text NOT NULL,
  reference_id text NULL,
  provider_message_id text NULL,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'sent', 'delivered', 'read', 'failed', 'skipped_unconfigured')),
  error_code text NULL,
  error_message text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_message_logs_shop_created
  ON public.whatsapp_message_logs (shop_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_whatsapp_message_logs_wamid
  ON public.whatsapp_message_logs (provider_message_id)
  WHERE provider_message_id IS NOT NULL;

ALTER TABLE public.whatsapp_message_logs ENABLE ROW LEVEL SECURITY;

-- Strict RLS: only active shop owners can SELECT their own shop's logs.
-- Direct INSERT / UPDATE / DELETE are strictly forbidden for anon & authenticated.
REVOKE ALL ON TABLE public.whatsapp_message_logs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.whatsapp_message_logs TO authenticated;
GRANT ALL ON TABLE public.whatsapp_message_logs TO service_role;

DROP POLICY IF EXISTS "whatsapp_message_logs_owner_select" ON public.whatsapp_message_logs;
CREATE POLICY "whatsapp_message_logs_owner_select"
  ON public.whatsapp_message_logs
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.shop_members sm
      WHERE sm.shop_id = whatsapp_message_logs.shop_id
        AND sm.user_id = auth.uid()
        AND sm.role = 'owner'
        AND sm.is_active = true
    )
  );
