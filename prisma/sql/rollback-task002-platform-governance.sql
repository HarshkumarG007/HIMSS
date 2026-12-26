-- Guarded Rollback for TASK 002 / 002.1 (20270124000000_task002_platform_owner_governance).
-- Refuses to execute as restricted roles or when tables hold operational rows unless opted in.

DO $$
DECLARE
  v_allow text := current_setting('app.allow_task002_rollback', true);
  v_cnt bigint := 0;
  v_tbl text;
  v_guarded_tables text[] := ARRAY[
    'PlatformOwner',
    'PlatformSession',
    'PlatformMfaChallenge',
    'PlatformApprovalRequest',
    'PlatformAuditEvent'
  ];
BEGIN
  IF current_user IN ('hims_app', 'hims_audit_reader', 'hims_platform') THEN
    RAISE EXCEPTION 'Rollback forbidden under restricted runtime role %', current_user;
  END IF;

  FOREACH v_tbl IN ARRAY v_guarded_tables LOOP
    IF to_regclass(format('public.%I', v_tbl)) IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM public.%I', v_tbl) INTO v_cnt;
      IF v_cnt > 0 AND v_allow IS DISTINCT FROM 'true' THEN
        RAISE EXCEPTION 'ABORT: % has % row(s); set app.allow_task002_rollback=true on disposable DB only', v_tbl, v_cnt;
      END IF;
    END IF;
  END LOOP;

  IF to_regclass('public."PlatformGlobalLockdown"') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public."PlatformGlobalLockdown" WHERE "active" = true' INTO v_cnt;
    IF v_cnt > 0 AND v_allow IS DISTINCT FROM 'true' THEN
      RAISE EXCEPTION 'ABORT: PlatformGlobalLockdown is active; set app.allow_task002_rollback=true on disposable DB only';
    END IF;
  END IF;

  IF to_regclass('public."PlatformFeaturePolicy"') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public."PlatformFeaturePolicy" WHERE "devEnabled" OR "demoEnabled" OR "pilotEnabled" OR "prodEnabled" OR "killSwitchActive"' INTO v_cnt;
    IF v_cnt > 0 AND v_allow IS DISTINCT FROM 'true' THEN
      RAISE EXCEPTION 'ABORT: PlatformFeaturePolicy has active/customized flags; set app.allow_task002_rollback=true on disposable DB only';
    END IF;
  END IF;

  IF to_regclass('public."PlatformAuditEvent"') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS "trg_platform_audit_event_immutable" ON "PlatformAuditEvent"';
    EXECUTE 'DROP TRIGGER IF EXISTS "trg_platform_audit_event_seal_chain" ON "PlatformAuditEvent"';
  END IF;
  IF to_regclass('public."PlatformAuditChainState"') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS "trg_platform_audit_chain_state_guard" ON "PlatformAuditChainState"';
  END IF;
  IF to_regclass('public."PlatformApprovalRequest"') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS "trg_platform_approval_lifecycle" ON "PlatformApprovalRequest"';
  END IF;
END $$;

DROP TABLE IF EXISTS "PlatformAuditEvent";
DROP TABLE IF EXISTS "PlatformAuditChainState";
DROP TABLE IF EXISTS "PlatformApprovalRequest";
DROP TABLE IF EXISTS "PlatformGlobalLockdown";
DROP TABLE IF EXISTS "PlatformFeaturePolicy";
DROP TABLE IF EXISTS "PlatformSession";
DROP TABLE IF EXISTS "PlatformMfaChallenge";
DROP TABLE IF EXISTS "PlatformOwner";

DROP FUNCTION IF EXISTS public.platform_owner_verify_step_up_totp(text, text, bigint);
DROP FUNCTION IF EXISTS public.consume_platform_passkey_login(text, text, integer);
DROP FUNCTION IF EXISTS public.reserve_platform_passkey_challenge(text);
DROP FUNCTION IF EXISTS public.consume_platform_mfa_challenge_recovery(text, text);
DROP FUNCTION IF EXISTS public.consume_platform_mfa_challenge_totp(text, bigint);
DROP FUNCTION IF EXISTS public.reserve_platform_mfa_challenge_attempt(text);
DROP FUNCTION IF EXISTS public.create_platform_mfa_challenge(text, text, text, text, timestamp);
DROP FUNCTION IF EXISTS public.record_platform_owner_auth_failure(text, integer, integer);
DROP FUNCTION IF EXISTS public.record_platform_anonymous_audit(text, text, text, text, "PlatformAuditOutcome", text, jsonb);
DROP FUNCTION IF EXISTS public.evaluate_platform_feature_gate(text);
DROP FUNCTION IF EXISTS public.read_platform_session_by_hash(text);
DROP FUNCTION IF EXISTS public.lookup_platform_owner_by_email(text);
DROP FUNCTION IF EXISTS public.is_platform_owner(text);
DROP FUNCTION IF EXISTS public.is_active_platform_principal(text);
DROP FUNCTION IF EXISTS public.enforce_platform_approval_lifecycle();
DROP FUNCTION IF EXISTS public.platform_audit_seal_chain();
DROP FUNCTION IF EXISTS public.guard_platform_audit_chain_state();

DROP TYPE IF EXISTS "PlatformAuditOutcome";
DROP TYPE IF EXISTS "PlatformApprovalStatus";
DROP TYPE IF EXISTS "PlatformPrincipalStatus";
DROP TYPE IF EXISTS "PlatformRole";
