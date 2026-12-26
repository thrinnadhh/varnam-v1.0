-- ============================================================================
-- Migration 036: Enable RLS & Lock Down public.shop_txn_sequences
-- ============================================================================
-- Audit finding: public.shop_txn_sequences (created in 011) was the sole table
-- out of 50 public tables without ENABLE ROW LEVEL SECURITY.
-- Sequence allocation runs exclusively inside SECURITY DEFINER RPCs (service_role).

ALTER TABLE public.shop_txn_sequences ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.shop_txn_sequences FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.shop_txn_sequences TO service_role;
