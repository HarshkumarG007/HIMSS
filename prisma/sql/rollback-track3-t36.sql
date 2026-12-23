-- Rollback note for Track 3.6 Auth/MFA Hardening (20270104000000_track3_6_auth_mfa_hardening)
-- This migration is forward-only / additive:
--   - Widens MfaFactor_secret_v1 CHECK constraint from ^v1: to ^v[12]: (preserves all v1 rows).
--   - Hardens SECURITY DEFINER RPC bodies and lock ordering (no tables/columns dropped).
--   - Adds reserve_mfa_challenge_attempt(text,text) and invalidate_user_auth_artifacts(text,boolean,boolean,boolean).
--   - Extends load_session_user_context(text,text,text) RETURNS TABLE with mfa_enabled and mfa_grace_started_at.
-- WARNING: Do NOT narrow MfaFactor_secret_v1 back to ^v1: if any v2: rows have been written.
SELECT '20270104000000_track3_6_auth_mfa_hardening is additive / forward-only (zero data loss)' AS notice;
