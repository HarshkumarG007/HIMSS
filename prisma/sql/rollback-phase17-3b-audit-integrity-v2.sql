-- Rollback reference for Phase 17.3-B (20261227000000_phase17_3b_audit_integrity_v2)
-- DEV-DRILL ONLY: Check that zero AuditLog / AuditExport rows have hashVersion = 2 before dropping
-- version columns in any environment retaining v2 records!

DROP TRIGGER IF EXISTS trg_queue_event_immutable ON "QueueEvent";
DROP TRIGGER IF EXISTS trg_discharge_immutable ON "Discharge";
DROP TRIGGER IF EXISTS trg_payment_immutable ON "Payment";
DROP TRIGGER IF EXISTS trg_patient_merge_log_immutable ON "PatientMergeLog";
DROP TRIGGER IF EXISTS trg_patient_vital_immutable ON "PatientVital";
DROP TRIGGER IF EXISTS trg_consultation_amendment_immutable ON "ConsultationAmendment";
DROP TRIGGER IF EXISTS trg_prescription_item_immutable ON "PrescriptionItem";
DROP TRIGGER IF EXISTS trg_consultation_immutable ON "Consultation";
DROP TRIGGER IF EXISTS trg_audit_export_immutable ON "AuditExport";
DROP TRIGGER IF EXISTS trg_audit_chain_state_guard ON "AuditChainState";

DROP FUNCTION IF EXISTS public.prevent_append_only_mutation();
DROP FUNCTION IF EXISTS public.guard_audit_chain_state();

-- Restore pre-17.3-B v1 audit_log_seal_chain() and audit_log_purge_sync()
CREATE OR REPLACE FUNCTION public.audit_log_seal_chain()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_prev_seq bigint;
  v_prev_hash text;
  v_max_existing bigint;
  v_next_seq bigint;
  v_seq_name text;
  v_seq_last bigint;
  v_seq_called boolean;
  v_payload text;
  v_preimage text;
  v_hash text;
BEGIN
  NEW."createdAt" := COALESCE(NEW."createdAt", (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'))::timestamp(3);

  SELECT "lastSeq", "lastHash"
    INTO v_prev_seq, v_prev_hash
  FROM public."AuditChainState"
  WHERE "id" = 1
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public."AuditChainState" ("id", "lastSeq", "lastHash")
    VALUES (1, 0, repeat('0', 64))
    ON CONFLICT ("id") DO NOTHING;

    SELECT "lastSeq", "lastHash"
      INTO v_prev_seq, v_prev_hash
    FROM public."AuditChainState"
    WHERE "id" = 1
    FOR UPDATE;
  END IF;

  SELECT COALESCE(MAX("seq"), 0)
    INTO v_max_existing
  FROM public."AuditLog";

  v_next_seq := GREATEST(v_prev_seq, v_max_existing) + 1;
  NEW."seq" := v_next_seq;

  v_seq_name := pg_catalog.pg_get_serial_sequence('public."AuditLog"', 'seq');
  IF v_seq_name IS NOT NULL THEN
    EXECUTE format('SELECT last_value, is_called FROM %s', v_seq_name)
      INTO v_seq_last, v_seq_called;
    IF NOT v_seq_called OR v_seq_last < v_next_seq THEN
      PERFORM pg_catalog.setval(v_seq_name, v_next_seq, true);
    END IF;
  END IF;

  v_payload := public.canonicalize_jsonb(
    jsonb_build_object(
      'action', NEW."action",
      'actorUserId', NEW."actorUserId",
      'createdAt', to_char(NEW."createdAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'details', COALESCE(NEW."details", 'null'::jsonb),
      'entityId', NEW."entityId",
      'entityType', NEW."entityType",
      'id', NEW."id"
    )
  );
  v_preimage := format('HIMSS-AUDIT-RECORD-v1|%s|%s|%s', NEW."seq", v_payload, v_prev_hash);
  v_hash := encode(pg_catalog.sha256(convert_to(v_preimage, 'UTF8')), 'hex');

  NEW."prevHash" := v_prev_hash;
  NEW."recordHash" := v_hash;

  UPDATE public."AuditChainState"
  SET "lastSeq" = NEW."seq",
      "lastHash" = v_hash,
      "updatedAt" = CURRENT_TIMESTAMP
  WHERE "id" = 1;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.audit_log_purge_sync()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tail_seq bigint;
  v_tail_hash text;
BEGIN
  SELECT "seq", "recordHash"
    INTO v_tail_seq, v_tail_hash
  FROM public."AuditLog"
  ORDER BY "seq" DESC
  LIMIT 1;

  UPDATE public."AuditChainState"
  SET "lastSeq" = COALESCE(v_tail_seq, 0),
      "lastHash" = COALESCE(v_tail_hash, repeat('0', 64)),
      "updatedAt" = CURRENT_TIMESTAMP
  WHERE "id" = 1;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_log_purge_sync ON "AuditLog";
CREATE TRIGGER trg_audit_log_purge_sync
  AFTER DELETE ON "AuditLog"
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.audit_log_purge_sync();

REVOKE ALL ON FUNCTION public.audit_log_seal_chain() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.audit_log_purge_sync() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.audit_log_seal_chain() FROM "hims_app"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.audit_log_purge_sync() FROM "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.audit_log_seal_chain() FROM "hims_audit_reader"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.audit_log_purge_sync() FROM "hims_audit_reader"';
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public."AuditLog" WHERE "hashVersion" = 2)
     OR EXISTS (SELECT 1 FROM public."AuditExport" WHERE "hashVersion" = 2) THEN
    RAISE EXCEPTION 'Refusing rollback: v2 rows exist in AuditLog or AuditExport';
  END IF;
END $$;

ALTER TABLE "AuditChainState" DROP CONSTRAINT IF EXISTS "AuditChainState_hwm_ge_last";
ALTER TABLE "AuditExport" DROP CONSTRAINT IF EXISTS "AuditExport_hash_version_valid";
ALTER TABLE "AuditLog" DROP CONSTRAINT IF EXISTS "AuditLog_hash_version_valid";

ALTER TABLE "AuditChainState" DROP COLUMN IF EXISTS "highWaterSeq";
ALTER TABLE "AuditExport" DROP COLUMN IF EXISTS "hashVersion";
ALTER TABLE "AuditLog" DROP COLUMN IF EXISTS "hashVersion";
