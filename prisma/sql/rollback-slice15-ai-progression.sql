-- Guarded rollback for Slice 15 (20270117000000_slice15_ai_assist_and_progression).
DO $$
DECLARE
  v_can_bypass boolean;
  v_cnt bigint := 0;
  v_t bigint;
  v_tbl text;
BEGIN
  SELECT (rolbypassrls OR rolsuper) INTO v_can_bypass FROM pg_roles WHERE rolname = current_user;
  IF NOT COALESCE(v_can_bypass, false) THEN
    RAISE EXCEPTION 'ABORT: Rollback guard requires BYPASSRLS/superuser role.';
  END IF;

  FOREACH v_tbl IN ARRAY ARRAY[
    'AbdmConsentRecord',
    'FollowUpReminder',
    'AiDraftReview'
  ] LOOP
    IF to_regclass('public.' || quote_ident(v_tbl)) IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM public.%I', v_tbl) INTO v_t;
      v_cnt := v_cnt + v_t;
    END IF;
  END LOOP;

  IF v_cnt > 0 AND COALESCE(current_setting('hims.allow_slice15_rollback', true), '') <> 'on' THEN
    RAISE EXCEPTION 'ABORT: % Slice 15 rows exist. Set hims.allow_slice15_rollback = on only after verified backup.', v_cnt;
  END IF;
END $$;

DROP TABLE IF EXISTS public."AbdmConsentRecord";
DROP TABLE IF EXISTS public."FollowUpReminder";
DROP TABLE IF EXISTS public."AiDraftReview";
DROP TYPE IF EXISTS "AbdmConsentStatus";
DROP TYPE IF EXISTS "FollowUpStatus";
DROP TYPE IF EXISTS "FollowUpCategory";
DROP TYPE IF EXISTS "AiDraftReviewStatus";
DROP TYPE IF EXISTS "AiProviderMode";
DROP TYPE IF EXISTS "AiEngineKind";
