-- Guarded rollback for Slice 6 (20270111000000_slice6_pharmacy_inventory).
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

  FOREACH v_tbl IN ARRAY ARRAY['PharmacyDispense', 'GoodsReceipt', 'PurchaseOrder', 'PharmacyBatch', 'MedicationCatalog'] LOOP
    IF to_regclass('public.' || quote_ident(v_tbl)) IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM public.%I', v_tbl) INTO v_t;
      v_cnt := v_cnt + v_t;
    END IF;
  END LOOP;

  IF v_cnt > 0 AND COALESCE(current_setting('hims.allow_slice6_rollback', true), '') <> 'on' THEN
    RAISE EXCEPTION 'ABORT: % Slice 6 pharmacy rows exist. Set hims.allow_slice6_rollback = on only after verified backup.', v_cnt;
  END IF;
END $$;

DROP TABLE IF EXISTS public."PharmacyDispense";
DROP TABLE IF EXISTS public."GoodsReceipt";
DROP TABLE IF EXISTS public."PurchaseOrder";
DROP TABLE IF EXISTS public."PharmacyBatch";
DROP TABLE IF EXISTS public."MedicationCatalog";
DROP TYPE IF EXISTS "PurchaseOrderStatus";
DROP TYPE IF EXISTS "DrugSchedule";
