-- Guarded rollback for Slice 16A Hardening (20270119000000_slice16a_hardening).
DO $$
DECLARE
  v_can_bypass boolean;
  v_cnt bigint := 0;
BEGIN
  SELECT (rolbypassrls OR rolsuper) INTO v_can_bypass FROM pg_roles WHERE rolname = current_user;
  IF NOT COALESCE(v_can_bypass, false) THEN
    RAISE EXCEPTION 'ABORT: Rollback guard requires BYPASSRLS/superuser role.';
  END IF;

  IF to_regclass('public."ClinicalAlertEvent"') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public."ClinicalAlertEvent"' INTO v_cnt;
  END IF;

  IF v_cnt > 0 AND COALESCE(current_setting('hims.allow_slice16a_hardening_rollback', true), '') <> 'on' THEN
    RAISE EXCEPTION 'ABORT: % ClinicalAlertEvent rows exist. Set hims.allow_slice16a_hardening_rollback = on only after verified backup.', v_cnt;
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_clinicalalertevent_immutable ON public."ClinicalAlertEvent";
DROP TRIGGER IF EXISTS trg_clinicalalert_lifecycle ON public."ClinicalAlert";
DROP TRIGGER IF EXISTS trg_medrec_signed_immutable ON public."MedicationReconciliation";
DROP FUNCTION IF EXISTS public.enforce_clinical_alert_lifecycle();
DROP FUNCTION IF EXISTS public.prevent_signed_medrec_mutation();

DROP TABLE IF EXISTS public."ClinicalAlertEvent";
DROP TYPE IF EXISTS "ClinicalAlertEventType";

ALTER TABLE public."MedicationReconciliation"
  DROP CONSTRAINT IF EXISTS "MedicationReconciliation_supersedesMedRecId_fkey",
  DROP CONSTRAINT IF EXISTS "MedRec_version_pos",
  DROP COLUMN IF EXISTS "supersedesMedRecId",
  DROP COLUMN IF EXISTS "version";

DROP INDEX IF EXISTS "ClinAlert_org_fac_idem_key";
ALTER TABLE public."ClinicalAlert"
  DROP CONSTRAINT IF EXISTS "ClinAlert_idem_len",
  DROP CONSTRAINT IF EXISTS "ClinAlert_version_pos",
  DROP COLUMN IF EXISTS "version",
  DROP COLUMN IF EXISTS "requestHash",
  DROP COLUMN IF EXISTS "idempotencyKey";
