-- Guarded rollback for Slice 17 (20270122000000_slice17_rural_incidents_sharing_thota).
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
    'OrganReferralLog',
    'VoluntaryBloodDonor',
    'SharedHealthRecordGrant',
    'ClinicalIncident',
    'RuralClinicReferral'
  ] LOOP
    IF to_regclass('public.' || quote_ident(v_tbl)) IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM public.%I', v_tbl) INTO v_t;
      v_cnt := v_cnt + v_t;
    END IF;
  END LOOP;

  IF v_cnt > 0 AND COALESCE(current_setting('hims.allow_slice17_rollback', true), '') <> 'on' THEN
    RAISE EXCEPTION 'ABORT: % Slice 17 rows exist. Set hims.allow_slice17_rollback = on only after verified backup.', v_cnt;
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_organreferrallog_lifecycle ON public."OrganReferralLog";
DROP TRIGGER IF EXISTS trg_sharedrecordgrant_lifecycle ON public."SharedHealthRecordGrant";
DROP TRIGGER IF EXISTS trg_clinicalincident_immutable ON public."ClinicalIncident";
DROP FUNCTION IF EXISTS public.enforce_organ_referral_lifecycle();
DROP FUNCTION IF EXISTS public.enforce_share_grant_lifecycle();

DROP TABLE IF EXISTS public."OrganReferralLog";
DROP TABLE IF EXISTS public."VoluntaryBloodDonor";
DROP TABLE IF EXISTS public."SharedHealthRecordGrant";
DROP TABLE IF EXISTS public."ClinicalIncident";
DROP TABLE IF EXISTS public."RuralClinicReferral";
DROP TYPE IF EXISTS "OrganReferralStatus";
DROP TYPE IF EXISTS "OrganAuthorityBody";
DROP TYPE IF EXISTS "RecordShareStatus";
DROP TYPE IF EXISTS "RecordShareRecipientKind";
DROP TYPE IF EXISTS "ClinicalIncidentSeverity";
DROP TYPE IF EXISTS "ClinicalIncidentCategory";
DROP TYPE IF EXISTS "RuralReferralStatus";
DROP TYPE IF EXISTS "RuralReferralUrgency";
