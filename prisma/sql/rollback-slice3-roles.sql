-- Guarded rollback check for Slice 3 (20270109000000_slice3_granular_user_roles).
-- PostgreSQL does NOT support ALTER TYPE ... DROP VALUE in place.
-- On real databases, restore from a verified pre-migration snapshot if reverting enum values.
-- This check refuses if any User, FacilityMembership, or MfaChallenge row references the 5 new roles.
DO $$
DECLARE
  v_cnt bigint := 0;
  v_t bigint := 0;
  v_new_roles text[] := ARRAY['NURSE', 'PHARMACIST', 'LAB_TECH', 'BILLING_CLERK', 'PRIVACY_OFFICER'];
BEGIN
  SELECT count(*) INTO v_t FROM public."User" WHERE "role"::text = ANY(v_new_roles);
  v_cnt := v_cnt + v_t;
  SELECT count(*) INTO v_t FROM public."FacilityMembership" WHERE "role"::text = ANY(v_new_roles);
  v_cnt := v_cnt + v_t;
  IF to_regclass('public."MfaChallenge"') IS NOT NULL THEN
    SELECT count(*) INTO v_t FROM public."MfaChallenge" WHERE "role"::text = ANY(v_new_roles);
    v_cnt := v_cnt + v_t;
  END IF;
  IF v_cnt > 0 THEN
    RAISE EXCEPTION 'ABORT: % row(s) reference Slice 3 UserRole values. Reassign or restore from verified snapshot.', v_cnt;
  END IF;
END $$;

SELECT '20270109000000_slice3_granular_user_roles has 0 rows referencing new enum values (restore snapshot to remove enum labels)' AS notice;
