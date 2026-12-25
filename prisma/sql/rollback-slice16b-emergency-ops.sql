-- Guarded rollback for Slice 16B-3/4 (20270121000000_slice16b_emergency_ops).
DO $$
DECLARE
  v_can_bypass boolean;
  v_cnt bigint := 0;
BEGIN
  SELECT (rolbypassrls OR rolsuper) INTO v_can_bypass FROM pg_roles WHERE rolname = current_user;
  IF NOT COALESCE(v_can_bypass, false) THEN
    RAISE EXCEPTION 'ABORT: Rollback guard requires BYPASSRLS/superuser role.';
  END IF;

  IF to_regclass('public."EmergencyTransfer"') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM public."EmergencyTransfer"' INTO v_cnt;
  END IF;

  IF v_cnt > 0 AND COALESCE(current_setting('hims.allow_slice16b2_rollback', true), '') <> 'on' THEN
    RAISE EXCEPTION 'ABORT: % EmergencyTransfer rows exist. Set hims.allow_slice16b2_rollback = on only after verified backup.', v_cnt;
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_emergencytransfer_lifecycle ON public."EmergencyTransfer";
DROP FUNCTION IF EXISTS public.enforce_emergency_transfer_lifecycle();
DROP TABLE IF EXISTS public."EmergencyTransfer";
DROP TYPE IF EXISTS "EmergencyTransferStatus";

ALTER TABLE public."Bed"
  DROP CONSTRAINT IF EXISTS "Bed_turnaround_nonneg",
  DROP COLUMN IF EXISTS "lastTurnaroundMinutes",
  DROP COLUMN IF EXISTS "lastCleanedAt",
  DROP COLUMN IF EXISTS "cleaningStartedAt",
  DROP COLUMN IF EXISTS "lastDirtyAt";
