-- Guarded rollback for HIC Phases 18–22 (Migrations #33–#36).
-- Run ONLY as a BYPASSRLS / superuser owner on a disposable DB (or after explicit backup).
-- NOTE: This script intentionally does NOT delete `_prisma_migrations` rows for
-- 20270105000000–20270108000000. On real databases, restore from a verified snapshot;
-- on disposable CI round-trip drills, delete those 4 ledger rows explicitly before re-deploying.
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

  FOREACH v_tbl IN ARRAY ARRAY[
    'MentalHealthNote',
    'MentalHealthAccessGrant',
    'WellnessAssessment',
    'CarePlanReview',
    'CarePlanItem',
    'CarePlan',
    'DietaryAssessment',
    'PhysioYogaAssessment',
    'GroupSessionAttendee',
    'GroupSession',
    'CareConsent',
    'CareReferral',
    'PractitionerCredential'
  ] LOOP
    IF to_regclass('public.' || quote_ident(v_tbl)) IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM public.%I', v_tbl) INTO v_t;
      v_cnt := v_cnt + v_t;
    END IF;
  END LOOP;

  IF v_cnt > 0 AND COALESCE(current_setting('hims.allow_hic_rollback', true), '') <> 'on' THEN
    RAISE EXCEPTION 'ABORT: % clinical/consent HIC rows exist. Set hims.allow_hic_rollback = on only after verified backup.', v_cnt;
  END IF;
END $$;

DROP TABLE IF EXISTS public."CarePlanReview";
DROP TABLE IF EXISTS public."WellnessAssessment";
DROP TABLE IF EXISTS public."MentalHealthNote";
DROP TABLE IF EXISTS public."MentalHealthAccessGrant";
DROP TABLE IF EXISTS public."GroupSessionAttendee";
DROP TABLE IF EXISTS public."GroupSession";
DROP TABLE IF EXISTS public."PhysioYogaAssessment";
DROP TABLE IF EXISTS public."CarePlanItem";
DROP TABLE IF EXISTS public."CarePlan";
DROP TABLE IF EXISTS public."DietaryAssessment";
DROP TABLE IF EXISTS public."CareConsent";
DROP TABLE IF EXISTS public."CareReferral";
DROP TABLE IF EXISTS public."CareService";
DROP TABLE IF EXISTS public."PractitionerCredential";

ALTER TABLE public."Doctor"
  DROP COLUMN IF EXISTS "legacyGrandfatheredApprovedById",
  DROP COLUMN IF EXISTS "legacyGrandfatheredUntil",
  DROP COLUMN IF EXISTS "legacyGrandfatheredAt",
  DROP COLUMN IF EXISTS "legacyGrandfathered",
  DROP COLUMN IF EXISTS "practitionerType";

DROP TYPE IF EXISTS "CarePlanReviewDecision";
DROP TYPE IF EXISTS "GroupSessionStatus";
DROP TYPE IF EXISTS "CarePlanReviewStatus";
DROP TYPE IF EXISTS "CareReferralStatus";
DROP TYPE IF EXISTS "RequiredReviewKind";
DROP TYPE IF EXISTS "ReferralMode";
DROP TYPE IF EXISTS "CareServiceCategory";
DROP TYPE IF EXISTS "CredentialVerificationStatus";
DROP TYPE IF EXISTS "CredentialType";
DROP TYPE IF EXISTS "PractitionerType";
