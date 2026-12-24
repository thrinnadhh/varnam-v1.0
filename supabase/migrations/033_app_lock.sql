-- 033_app_lock.sql
-- Per-user PhonePe-style App Lock preferences & salted fallback PIN hash.
-- Strictly separate from shops.staff_pin_hash (Owner discount/cash-out override PIN).
-- Zero direct PostgREST access: all reads/writes go through authenticated Next.js API routes using service_role.

CREATE TABLE IF NOT EXISTS public.user_app_locks (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  lock_enabled boolean NOT NULL DEFAULT false,
  lock_method text NOT NULL DEFAULT 'biometric_or_pin'
    CHECK (lock_method IN ('biometric', 'pin', 'biometric_or_pin')),
  idle_timeout_seconds integer NOT NULL DEFAULT 180
    CHECK (idle_timeout_seconds IN (60, 180, 300, 600, 900)),
  lock_on_background boolean NOT NULL DEFAULT true,
  pin_hash text,
  failed_attempts integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_app_locks ENABLE ROW LEVEL SECURITY;

-- Strict privilege lockdown: no anon or authenticated PostgREST access
REVOKE ALL ON TABLE public.user_app_locks FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.user_app_locks TO service_role;

-- Keep updated_at current
CREATE OR REPLACE FUNCTION public.touch_user_app_locks_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.touch_user_app_locks_updated_at() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_user_app_locks_updated_at ON public.user_app_locks;
CREATE TRIGGER trg_user_app_locks_updated_at
  BEFORE UPDATE ON public.user_app_locks
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_user_app_locks_updated_at();
