-- Guarded rollback for Slice 9 (20270114000000_slice9_telemedicine).
DO $$
DECLARE
  v_can_bypass boolean;
  v_cnt bigint := 0;
BEGIN
  SELECT (rolbypassrls OR rolsuper) INTO v_can_bypass FROM pg_roles WHERE rolname = current_user;
  IF NOT COALESCE(v_can_bypass, false) THEN
    RAISE EXCEPTION 'ABORT: Rollback guard requires BYPASSRLS/superuser role.';
  END IF;
  IF to_regclass('public."TeleconsultSession"') IS NOT NULL THEN
    SELECT count(*) INTO v_cnt FROM public."TeleconsultSession";
  END IF;
  IF v_cnt > 0 AND COALESCE(current_setting('hims.allow_slice9_rollback', true), '') <> 'on' THEN
    RAISE EXCEPTION 'ABORT: % Slice 9 teleconsult rows exist. Set hims.allow_slice9_rollback = on only after verified backup.', v_cnt;
  END IF;
END $$;
DROP TABLE IF EXISTS public."TeleconsultSession";
DROP TYPE IF EXISTS "TeleconsultStatus";
