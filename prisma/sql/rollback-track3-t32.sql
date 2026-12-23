-- Rollback for Track 3 / T3.2 migration (20270102000000_track3_password_reset)
-- Safely drops only Track 3 T3.2 PasswordResetToken table and RPCs.
-- Preserves all User credentials, MFA factors, recovery codes, audit logs, and tenant tables.
BEGIN;

DROP FUNCTION IF EXISTS public.confirm_password_reset_token(text,text);
DROP FUNCTION IF EXISTS public.request_password_reset_token(text,text,text,text,timestamp);
DROP TABLE IF EXISTS public."PasswordResetToken";

COMMIT;
