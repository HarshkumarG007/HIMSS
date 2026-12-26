-- Guarded Rollback for TASK 002 (20270124000000_task002_platform_owner_governance).
-- Refuses to execute as hims_app or when tables hold rows unless explicitly opted in.

DO $$
DECLARE
  v_allow text := current_setting('app.allow_task002_rollback', true);
  v_cnt bigint := 0;
BEGIN
  IF current_user IN ('hims_app', 'hims_audit_reader') THEN
    RAISE EXCEPTION 'Rollback forbidden under restricted runtime role %', current_user;
  END IF;

  IF to_regclass('public."PlatformOwner"') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public."PlatformOwner"' INTO v_cnt;
    IF v_cnt > 0 AND v_allow IS DISTINCT FROM 'true' THEN
      RAISE EXCEPTION 'ABORT: PlatformOwner has % row(s); set app.allow_task002_rollback=true on disposable DB only', v_cnt;
    END IF;
  END IF;

  IF to_regclass('public."PlatformAuditEvent"') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public."PlatformAuditEvent"' INTO v_cnt;
    IF v_cnt > 0 AND v_allow IS DISTINCT FROM 'true' THEN
      RAISE EXCEPTION 'ABORT: PlatformAuditEvent has % row(s); set app.allow_task002_rollback=true on disposable DB only', v_cnt;
    END IF;
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.record_platform_anonymous_audit(text, text, text, text, "PlatformAuditOutcome", text, jsonb);
DROP FUNCTION IF EXISTS public.evaluate_platform_feature_gate(text);
DROP FUNCTION IF EXISTS public.read_platform_session_by_hash(text);
DROP FUNCTION IF EXISTS public.lookup_platform_owner_by_email(text);

DROP TRIGGER IF EXISTS "trg_platform_audit_event_immutable" ON "PlatformAuditEvent";

DROP TABLE IF EXISTS "PlatformAuditEvent";
DROP TABLE IF EXISTS "PlatformApprovalRequest";
DROP TABLE IF EXISTS "PlatformGlobalLockdown";
DROP TABLE IF EXISTS "PlatformFeaturePolicy";
DROP TABLE IF EXISTS "PlatformSession";
DROP TABLE IF EXISTS "PlatformOwner";

DROP TYPE IF EXISTS "PlatformAuditOutcome";
DROP TYPE IF EXISTS "PlatformApprovalStatus";
DROP TYPE IF EXISTS "PlatformPrincipalStatus";
DROP TYPE IF EXISTS "PlatformRole";
