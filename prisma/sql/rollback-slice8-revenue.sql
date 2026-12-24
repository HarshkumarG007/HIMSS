-- Guarded rollback for Slice 8 (20270113000000_slice8_revenue_masters).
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
  FOREACH v_tbl IN ARRAY ARRAY['CashDrawerShift', 'InsuranceClaim', 'TariffItem'] LOOP
    IF to_regclass('public.' || quote_ident(v_tbl)) IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM public.%I', v_tbl) INTO v_t;
      v_cnt := v_cnt + v_t;
    END IF;
  END LOOP;
  IF v_cnt > 0 AND COALESCE(current_setting('hims.allow_slice8_rollback', true), '') <> 'on' THEN
    RAISE EXCEPTION 'ABORT: % Slice 8 billing master rows exist. Set hims.allow_slice8_rollback = on only after verified backup.', v_cnt;
  END IF;
END $$;
DROP TABLE IF EXISTS public."CashDrawerShift";
DROP TABLE IF EXISTS public."InsuranceClaim";
DROP TABLE IF EXISTS public."TariffItem";
DROP TYPE IF EXISTS "CashShiftStatus";
DROP TYPE IF EXISTS "InsuranceClaimStatus";
