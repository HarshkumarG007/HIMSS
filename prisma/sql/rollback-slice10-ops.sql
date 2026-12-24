-- Guarded rollback for Slice 10 (20270115000000_slice10_hospital_ops).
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
  FOREACH v_tbl IN ARRAY ARRAY['AmbulanceDispatch', 'AmbulanceUnit', 'BloodUnit', 'OtBooking'] LOOP
    IF to_regclass('public.' || quote_ident(v_tbl)) IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM public.%I', v_tbl) INTO v_t;
      v_cnt := v_cnt + v_t;
    END IF;
  END LOOP;
  IF v_cnt > 0 AND COALESCE(current_setting('hims.allow_slice10_rollback', true), '') <> 'on' THEN
    RAISE EXCEPTION 'ABORT: % Slice 10 ops rows exist. Set hims.allow_slice10_rollback = on only after verified backup.', v_cnt;
  END IF;
END $$;
DROP TABLE IF EXISTS public."AmbulanceDispatch";
DROP TABLE IF EXISTS public."AmbulanceUnit";
DROP TABLE IF EXISTS public."BloodUnit";
DROP TABLE IF EXISTS public."OtBooking";
DROP TYPE IF EXISTS "DispatchStatus";
DROP TYPE IF EXISTS "AmbulanceStatus";
DROP TYPE IF EXISTS "BloodUnitStatus";
DROP TYPE IF EXISTS "BloodComponent";
DROP TYPE IF EXISTS "BloodGroup";
DROP TYPE IF EXISTS "OtBookingStatus";
