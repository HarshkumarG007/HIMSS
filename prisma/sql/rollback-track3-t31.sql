-- Rollback for Track 3 / T3.1 migration (20270101000000_track3_mfa)
-- WARNING: Permanently drops all enrolled staff TOTP secrets, recovery codes, and MFA challenges.
-- Refuses to run when enrolled MFA rows exist unless the operator sets:
--   SET LOCAL hims.allow_mfa_rollback = 'on';
BEGIN;

DO $$
DECLARE
  v_count bigint := 0;
BEGIN
  IF to_regclass('public."UserMfaFactor"') IS NOT NULL THEN
    SELECT count(*) INTO v_count FROM public."UserMfaFactor" WHERE "enabled" = true;
    IF v_count > 0 AND COALESCE(current_setting('hims.allow_mfa_rollback', true), '') <> 'on' THEN
      RAISE EXCEPTION 'Refusing destructive MFA rollback: % enabled MFA factor(s) exist. Set hims.allow_mfa_rollback = ''on'' only during an approved recovery.', v_count;
    END IF;
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.reserve_mfa_challenge_attempt(text,text);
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

DROP TABLE IF EXISTS public."MfaChallenge";
DROP TABLE IF EXISTS public."UserMfaRecoveryCode";
DROP TABLE IF EXISTS public."UserMfaFactor";

ALTER TABLE public."User" DROP COLUMN IF EXISTS "mfaGraceStartedAt";

-- Note: This script does NOT delete rows from `_prisma_migrations`, does NOT drop
-- `invalidate_user_auth_artifacts` (touches PasswordResetToken from #30), and does NOT
-- downgrade `load_session_user_context` (extended in #32). On real data, restore from
-- a verified pre-migration snapshot rather than executing partial SQL rollbacks.

COMMIT;
