-- Guarded rollback for Slice 7 (20270112000000_slice7_lab_lis).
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
  FOREACH v_tbl IN ARRAY ARRAY['LabResult', 'LabOrder', 'LabTestCatalog'] LOOP
    IF to_regclass('public.' || quote_ident(v_tbl)) IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM public.%I', v_tbl) INTO v_t;
      v_cnt := v_cnt + v_t;
    END IF;
  END LOOP;
  IF v_cnt > 0 AND COALESCE(current_setting('hims.allow_slice7_rollback', true), '') <> 'on' THEN
    RAISE EXCEPTION 'ABORT: % Slice 7 lab rows exist. Set hims.allow_slice7_rollback = on only after verified backup.', v_cnt;
  END IF;
END $$;

DROP TABLE IF EXISTS public."LabResult";
DROP TABLE IF EXISTS public."LabOrder";
DROP TABLE IF EXISTS public."LabTestCatalog";
DROP TYPE IF EXISTS "LabInterpretation";
DROP TYPE IF EXISTS "LabPriority";
DROP TYPE IF EXISTS "LabOrderStatus";
