-- Rollback for Track 3 / T3.1 migration (20270101000000_track3_mfa)
-- Safely drops only Track 3 T3.1 MFA tables, RPCs, and nullable User.mfaGraceStartedAt.
-- Preserves all Phase 17 / E3 tables, audit logs, users, and memberships intact.

DROP FUNCTION IF EXISTS public.disable_user_mfa(text,text,bigint,text);
DROP FUNCTION IF EXISTS public.get_user_mfa_secret_for_disable(text);
DROP FUNCTION IF EXISTS public.complete_mfa_challenge_recovery(text,text);
DROP FUNCTION IF EXISTS public.complete_mfa_challenge_totp(text,bigint);
DROP FUNCTION IF EXISTS public.record_mfa_challenge_failure(text);
DROP FUNCTION IF EXISTS public.read_mfa_challenge_material(text);
DROP FUNCTION IF EXISTS public.activate_mfa_enrollment(text,text,bigint,text[],text[],text);
DROP FUNCTION IF EXISTS public.get_pending_mfa_secret(text,text);
DROP FUNCTION IF EXISTS public.begin_mfa_enrollment(text,text,text,integer,text);
DROP FUNCTION IF EXISTS public.create_mfa_challenge(text,text,text,text,"UserRole",text,text,timestamp);
DROP FUNCTION IF EXISTS public.read_enroll_mfa_challenge(text);
DROP FUNCTION IF EXISTS public.get_user_mfa_status(text);

DROP TABLE IF EXISTS "MfaChallenge";
DROP TABLE IF EXISTS "UserMfaRecoveryCode";
DROP TABLE IF EXISTS "UserMfaFactor";

ALTER TABLE "User" DROP COLUMN IF EXISTS "mfaGraceStartedAt";
