-- Guarded rollback for Slices 11-14 (20270116000000_slice11_14_complete_prototype).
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
    'IntegrationOutboxEvent',
    'BreakGlassRequest',
    'DataPrincipalRequest',
    'FieldDraftSubmission',
    'NotifiableDiseaseCase',
    'ImmunizationRecord',
    'IcuFlowsheetEntry'
  ] LOOP
    IF to_regclass('public.' || quote_ident(v_tbl)) IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM public.%I', v_tbl) INTO v_t;
      v_cnt := v_cnt + v_t;
    END IF;
  END LOOP;

  IF v_cnt > 0 AND COALESCE(current_setting('hims.allow_slice11_14_rollback', true), '') <> 'on' THEN
    RAISE EXCEPTION 'ABORT: % Slice 11-14 rows exist. Set hims.allow_slice11_14_rollback = on only after verified backup.', v_cnt;
  END IF;
END $$;

DROP TABLE IF EXISTS public."IntegrationOutboxEvent";
DROP TABLE IF EXISTS public."BreakGlassRequest";
DROP TABLE IF EXISTS public."DataPrincipalRequest";
DROP TABLE IF EXISTS public."FieldDraftSubmission";
DROP TABLE IF EXISTS public."NotifiableDiseaseCase";
DROP TABLE IF EXISTS public."ImmunizationRecord";
DROP TABLE IF EXISTS public."IcuFlowsheetEntry";
DROP TYPE IF EXISTS "OutboxEventStatus";
DROP TYPE IF EXISTS "BreakGlassStatus";
DROP TYPE IF EXISTS "DpdpRequestStatus";
DROP TYPE IF EXISTS "DpdpRequestType";
DROP TYPE IF EXISTS "FieldDraftStatus";
DROP TYPE IF EXISTS "FieldDraftKind";
DROP TYPE IF EXISTS "SurveillanceStatus";
