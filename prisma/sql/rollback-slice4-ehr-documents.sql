-- Guarded rollback for Slice 4 (20270110000000_slice4_ehr_documents_lifecycle).
-- Run ONLY as a BYPASSRLS / superuser owner on a disposable DB (or after explicit backup).
-- NOTE: Does NOT delete `_prisma_migrations` row for 20270110000000_slice4_ehr_documents_lifecycle.
-- On real databases, restore from a verified pre-migration snapshot.
DO $$
DECLARE
  v_can_bypass boolean;
  v_cnt bigint := 0;
  v_t bigint;
  v_tbl text;
BEGIN
  SELECT (rolbypassrls OR rolsuper)
    INTO v_can_bypass
    FROM pg_roles
   WHERE rolname = current_user;

  IF NOT COALESCE(v_can_bypass, false) THEN
    RAISE EXCEPTION 'ABORT: Rollback guard requires BYPASSRLS/superuser role so FORCE RLS cannot mask existing rows.';
  END IF;

  FOREACH v_tbl IN ARRAY ARRAY['PatientDocument', 'ActiveMedication', 'PatientCondition'] LOOP
    IF to_regclass('public.' || quote_ident(v_tbl)) IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM public.%I', v_tbl) INTO v_t;
      v_cnt := v_cnt + v_t;
    END IF;
  END LOOP;

  IF v_cnt > 0 AND COALESCE(current_setting('hims.allow_slice4_rollback', true), '') <> 'on' THEN
    RAISE EXCEPTION 'ABORT: % Slice 4 EHR/document rows exist. Set hims.allow_slice4_rollback = on only after verified backup.', v_cnt;
  END IF;
END $$;

DROP TABLE IF EXISTS public."PatientDocument";
DROP TABLE IF EXISTS public."ActiveMedication";
DROP TABLE IF EXISTS public."PatientCondition";

DROP TYPE IF EXISTS "DocumentStorageDriver";
DROP TYPE IF EXISTS "PatientDocumentCategory";
DROP TYPE IF EXISTS "MedicationStatus";
DROP TYPE IF EXISTS "MedicationSource";
DROP TYPE IF EXISTS "ConditionStatus";
DROP TYPE IF EXISTS "ConditionCodeSystem";
