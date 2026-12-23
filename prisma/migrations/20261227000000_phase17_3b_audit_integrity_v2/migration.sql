-- Phase 17.3-B: Audit Integrity v2 (Additive, Preserves All Historical v1 Hashes & Exports)
-- 1. Explicitly versions AuditLog.hashVersion (default 1 for historical rows; trigger stamps 2 on new inserts)
--    and AuditExport.hashVersion (default 1 for historical checkpoints; new exports use 2).
-- 2. Adds monotonic AuditChainState.highWaterSeq + guard trigger so seq numbers are NEVER rewound or reused,
--    even after an owner-authorized tail purge.
-- 3. Binds organizationId and facilityId into HIMSS-AUDIT-RECORD-v2 canonical JSON preimage while linking
--    prevHash seamlessly from the prior v1 tip.
-- 4. Hardens audit_log_purge_sync(): locks AuditChainState FOR UPDATE, preserves highWaterSeq & AuditLog_seq_seq,
--    rejects deletion of rows covered by COMPLETE AuditExport checkpoints, and rejects non-tail (middle) deletions.
-- 5. Attaches BEFORE UPDATE OR DELETE append-only triggers on all 9 remaining clinical/financial/merge/export
--    ledgers (unconditionally blocking UPDATE even for owner; blocking DELETE unless owner + explicit purge GUC).

-- 1. Additive version columns (existing rows keep DEFAULT 1 untouched)
ALTER TABLE "AuditLog"
  ADD COLUMN IF NOT EXISTS "hashVersion" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "AuditExport"
  ADD COLUMN IF NOT EXISTS "hashVersion" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "AuditChainState"
  ADD COLUMN IF NOT EXISTS "highWaterSeq" BIGINT NOT NULL DEFAULT 0;

-- Initialize highWaterSeq monotonically from live state, table max, and sequence high-water mark
DO $$
DECLARE
  v_seq_name text := pg_catalog.pg_get_serial_sequence('public."AuditLog"', 'seq');
  v_seq_last bigint := 0;
  v_seq_called boolean := false;
  v_seq_effective bigint := 0;
  v_max_audit bigint := 0;
  v_state_last bigint := 0;
  v_hwm bigint := 0;
BEGIN
  IF v_seq_name IS NOT NULL THEN
    EXECUTE format('SELECT last_value, is_called FROM %s', v_seq_name)
      INTO v_seq_last, v_seq_called;
    v_seq_effective := CASE WHEN v_seq_called THEN v_seq_last ELSE GREATEST(v_seq_last - 1, 0) END;
  END IF;

  SELECT COALESCE(MAX("seq"), 0) INTO v_max_audit FROM public."AuditLog";
  SELECT COALESCE("lastSeq", 0) INTO v_state_last FROM public."AuditChainState" WHERE "id" = 1;
  v_hwm := GREATEST(v_state_last, v_max_audit, v_seq_effective);

  UPDATE public."AuditChainState"
  SET "highWaterSeq" = GREATEST("highWaterSeq", v_hwm),
      "updatedAt" = CURRENT_TIMESTAMP
  WHERE "id" = 1;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AuditLog_hash_version_valid') THEN
    ALTER TABLE "AuditLog"
      ADD CONSTRAINT "AuditLog_hash_version_valid" CHECK ("hashVersion" IN (1, 2));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AuditExport_hash_version_valid') THEN
    ALTER TABLE "AuditExport"
      ADD CONSTRAINT "AuditExport_hash_version_valid" CHECK ("hashVersion" IN (1, 2));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AuditChainState_hwm_ge_last') THEN
    ALTER TABLE "AuditChainState"
      ADD CONSTRAINT "AuditChainState_hwm_ge_last" CHECK ("highWaterSeq" >= "lastSeq" AND "highWaterSeq" >= 0);
  END IF;
END $$;

-- 2. Guard trigger on AuditChainState: forbid DELETE and forbid highWaterSeq rewind
CREATE OR REPLACE FUNCTION public.guard_audit_chain_state()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'AuditChainState cannot be deleted (role %)', current_user USING ERRCODE = '42501';
  END IF;
  IF NEW."id" <> OLD."id" THEN
    RAISE EXCEPTION 'AuditChainState.id is immutable' USING ERRCODE = '42501';
  END IF;
  IF NEW."highWaterSeq" < OLD."highWaterSeq" THEN
    RAISE EXCEPTION 'AuditChainState.highWaterSeq cannot rewind (% -> %)', OLD."highWaterSeq", NEW."highWaterSeq"
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_chain_state_guard ON "AuditChainState";
CREATE TRIGGER trg_audit_chain_state_guard
  BEFORE UPDATE OR DELETE ON "AuditChainState"
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_audit_chain_state();

-- 3. Upgrade audit_log_seal_chain() to v2 (tenant-bound organizationId + facilityId + monotonic highWaterSeq)
CREATE OR REPLACE FUNCTION public.audit_log_seal_chain()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_prev_seq bigint;
  v_high_water bigint;
  v_prev_hash text;
  v_max_existing bigint;
  v_seq_name text;
  v_seq_last bigint := 0;
  v_seq_called boolean := false;
  v_next_seq bigint;
  v_payload text;
  v_preimage text;
  v_hash text;
BEGIN
  NEW."createdAt" := COALESCE(NEW."createdAt", (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'))::timestamp(3);
  NEW."hashVersion" := 2;

  SELECT "lastSeq", "highWaterSeq", "lastHash"
    INTO v_prev_seq, v_high_water, v_prev_hash
  FROM public."AuditChainState"
  WHERE "id" = 1
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public."AuditChainState" ("id", "lastSeq", "highWaterSeq", "lastHash")
    VALUES (1, 0, 0, repeat('0', 64))
    ON CONFLICT ("id") DO NOTHING;

    SELECT "lastSeq", "highWaterSeq", "lastHash"
      INTO v_prev_seq, v_high_water, v_prev_hash
    FROM public."AuditChainState"
    WHERE "id" = 1
    FOR UPDATE;
  END IF;

  SELECT COALESCE(MAX("seq"), 0)
    INTO v_max_existing
  FROM public."AuditLog";

  v_seq_name := pg_catalog.pg_get_serial_sequence('public."AuditLog"', 'seq');
  v_next_seq := GREATEST(v_prev_seq, v_high_water, v_max_existing) + 1;
  NEW."seq" := v_next_seq;

  IF v_seq_name IS NOT NULL THEN
    EXECUTE format('SELECT last_value, is_called FROM %s', v_seq_name)
      INTO v_seq_last, v_seq_called;
    IF NOT v_seq_called OR v_seq_last < v_next_seq THEN
      PERFORM pg_catalog.setval(v_seq_name, v_next_seq, true);
    END IF;
  END IF;

  -- Tenant-bound canonical JSON payload (key order matches JS Object.keys().sort() via COLLATE "C")
  v_payload := public.canonicalize_jsonb(
    jsonb_build_object(
      'action', NEW."action",
      'actorUserId', NEW."actorUserId",
      'createdAt', to_char(NEW."createdAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'details', COALESCE(NEW."details", 'null'::jsonb),
      'entityId', NEW."entityId",
      'entityType', NEW."entityType",
      'facilityId', NEW."facilityId",
      'id', NEW."id",
      'organizationId', NEW."organizationId"
    )
  );
  v_preimage := format('HIMSS-AUDIT-RECORD-v2|%s|%s|%s', NEW."seq", v_payload, v_prev_hash);
  v_hash := encode(pg_catalog.sha256(convert_to(v_preimage, 'UTF8')), 'hex');

  NEW."prevHash" := v_prev_hash;
  NEW."recordHash" := v_hash;

  UPDATE public."AuditChainState"
  SET "lastSeq" = NEW."seq",
      "highWaterSeq" = GREATEST(v_high_water, NEW."seq"),
      "lastHash" = v_hash,
      "updatedAt" = CURRENT_TIMESTAMP
  WHERE "id" = 1;

  RETURN NEW;
END;
$$;

-- 4. Harden audit_log_purge_sync(): serialize on AuditChainState, preserve highWaterSeq & sequence,
--    block deletion of exported rows, and block non-tail deletions that break surviving hash links.
CREATE OR REPLACE FUNCTION public.audit_log_purge_sync()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_tail_seq bigint;
  v_tail_hash text;
  v_head_seq bigint;
  v_head_prev_hash text;
  v_high_water bigint;
  v_broken_seq bigint;
BEGIN
  SELECT "highWaterSeq"
    INTO v_high_water
  FROM public."AuditChainState"
  WHERE "id" = 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'AuditChainState singleton missing' USING ERRCODE = '55000';
  END IF;

  -- Never permit purging any deleted row covered by a COMPLETE AuditExport checkpoint (including head seq=1!)
  IF EXISTS (
    SELECT 1
    FROM deleted_rows d
    JOIN public."AuditExport" e
      ON e."status" = 'COMPLETE'
     AND e."lastSeq" IS NOT NULL
     AND d."seq" <= e."lastSeq"
  ) THEN
    RAISE EXCEPTION 'AuditLog purge rejected: cannot delete rows covered by a COMPLETE AuditExport checkpoint'
      USING ERRCODE = '42501';
  END IF;

  SELECT "seq", "recordHash"
    INTO v_tail_seq, v_tail_hash
  FROM public."AuditLog"
  ORDER BY "seq" DESC
  LIMIT 1;

  IF EXISTS (
    SELECT 1
    FROM public."AuditExport"
    WHERE "status" = 'COMPLETE'
      AND "lastSeq" IS NOT NULL
      AND "lastSeq" > COALESCE(v_tail_seq, 0)
  ) THEN
    RAISE EXCEPTION 'AuditLog purge rejected: surviving tail (%) fell below COMPLETE AuditExport checkpoint',
      COALESCE(v_tail_seq, 0)
      USING ERRCODE = '42501';
  END IF;

  -- Reject genesis head deletion (even if unexported)
  SELECT "seq", "prevHash"
    INTO v_head_seq, v_head_prev_hash
  FROM public."AuditLog"
  ORDER BY "seq" ASC
  LIMIT 1;

  IF v_head_seq IS NOT NULL AND v_head_prev_hash <> repeat('0', 64) THEN
    RAISE EXCEPTION 'AuditLog purge rejected: genesis head deletion broke chain anchor at seq=%', v_head_seq
      USING ERRCODE = '42501';
  END IF;

  -- Reject non-tail (middle-row) deletions that break surviving cryptographic links
  SELECT s."seq"
    INTO v_broken_seq
  FROM (
    SELECT
      "seq",
      "prevHash",
      LAG("recordHash") OVER (ORDER BY "seq" ASC) AS "priorHash"
    FROM public."AuditLog"
  ) s
  WHERE s."priorHash" IS NOT NULL
    AND s."prevHash" <> s."priorHash"
  LIMIT 1;

  IF v_broken_seq IS NOT NULL THEN
    RAISE EXCEPTION 'AuditLog purge rejected: non-tail deletion broke chain linkage before seq=%', v_broken_seq
      USING ERRCODE = '42501';
  END IF;

  -- Sync live chain tip while keeping highWaterSeq (and AuditLog_seq_seq) strictly monotonic!
  UPDATE public."AuditChainState"
  SET "lastSeq" = COALESCE(v_tail_seq, 0),
      "highWaterSeq" = GREATEST(v_high_water, COALESCE(v_tail_seq, 0)),
      "lastHash" = COALESCE(v_tail_hash, repeat('0', 64)),
      "updatedAt" = CURRENT_TIMESTAMP
  WHERE "id" = 1;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_log_purge_sync ON "AuditLog";
CREATE TRIGGER trg_audit_log_purge_sync
  AFTER DELETE ON "AuditLog"
  REFERENCING OLD TABLE AS deleted_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.audit_log_purge_sync();

-- 5. Shared append-only trigger for clinical, payment, discharge, merge, queue-event & audit-export ledgers
--    Blocks UPDATE unconditionally (even for owner with purge GUC).
--    Blocks DELETE unless caller is table owner / superuser AND sets hims.allow_audit_purge = 'on'.
CREATE OR REPLACE FUNCTION public.prevent_append_only_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_owner_oid oid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION '% is append-only; UPDATE operation rejected for role %', TG_TABLE_NAME, current_user
      USING ERRCODE = '42501';
  END IF;

  SELECT relowner
    INTO v_owner_oid
  FROM pg_class
  WHERE oid = TG_RELID;

  IF TG_OP = 'DELETE'
     AND current_setting('hims.allow_audit_purge', true) = 'on'
     AND (
       (v_owner_oid IS NOT NULL AND pg_has_role(current_user, v_owner_oid, 'MEMBER'))
       OR EXISTS (
         SELECT 1
         FROM pg_roles
         WHERE rolname = current_user
           AND rolsuper
       )
     ) THEN
    RETURN OLD;
  END IF;

  RAISE EXCEPTION '% is append-only; % operation rejected for role %', TG_TABLE_NAME, TG_OP, current_user
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_export_immutable ON "AuditExport";
CREATE TRIGGER trg_audit_export_immutable
  BEFORE UPDATE OR DELETE ON "AuditExport"
  FOR EACH ROW EXECUTE FUNCTION public.prevent_append_only_mutation();

DROP TRIGGER IF EXISTS trg_consultation_immutable ON "Consultation";
CREATE TRIGGER trg_consultation_immutable
  BEFORE UPDATE OR DELETE ON "Consultation"
  FOR EACH ROW EXECUTE FUNCTION public.prevent_append_only_mutation();

DROP TRIGGER IF EXISTS trg_prescription_item_immutable ON "PrescriptionItem";
CREATE TRIGGER trg_prescription_item_immutable
  BEFORE UPDATE OR DELETE ON "PrescriptionItem"
  FOR EACH ROW EXECUTE FUNCTION public.prevent_append_only_mutation();

DROP TRIGGER IF EXISTS trg_consultation_amendment_immutable ON "ConsultationAmendment";
CREATE TRIGGER trg_consultation_amendment_immutable
  BEFORE UPDATE OR DELETE ON "ConsultationAmendment"
  FOR EACH ROW EXECUTE FUNCTION public.prevent_append_only_mutation();

DROP TRIGGER IF EXISTS trg_patient_vital_immutable ON "PatientVital";
CREATE TRIGGER trg_patient_vital_immutable
  BEFORE UPDATE OR DELETE ON "PatientVital"
  FOR EACH ROW EXECUTE FUNCTION public.prevent_append_only_mutation();

DROP TRIGGER IF EXISTS trg_patient_merge_log_immutable ON "PatientMergeLog";
CREATE TRIGGER trg_patient_merge_log_immutable
  BEFORE UPDATE OR DELETE ON "PatientMergeLog"
  FOR EACH ROW EXECUTE FUNCTION public.prevent_append_only_mutation();

DROP TRIGGER IF EXISTS trg_payment_immutable ON "Payment";
CREATE TRIGGER trg_payment_immutable
  BEFORE UPDATE OR DELETE ON "Payment"
  FOR EACH ROW EXECUTE FUNCTION public.prevent_append_only_mutation();

DROP TRIGGER IF EXISTS trg_discharge_immutable ON "Discharge";
CREATE TRIGGER trg_discharge_immutable
  BEFORE UPDATE OR DELETE ON "Discharge"
  FOR EACH ROW EXECUTE FUNCTION public.prevent_append_only_mutation();

DROP TRIGGER IF EXISTS trg_queue_event_immutable ON "QueueEvent";
CREATE TRIGGER trg_queue_event_immutable
  BEFORE UPDATE OR DELETE ON "QueueEvent"
  FOR EACH ROW EXECUTE FUNCTION public.prevent_append_only_mutation();

-- 6. Revoke direct execution of trigger functions from PUBLIC and restricted runtime roles
REVOKE ALL ON FUNCTION public.audit_log_seal_chain() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.audit_log_purge_sync() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_audit_chain_state() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.prevent_append_only_mutation() FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.audit_log_seal_chain() FROM "hims_app"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.audit_log_purge_sync() FROM "hims_app"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.guard_audit_chain_state() FROM "hims_app"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.prevent_append_only_mutation() FROM "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.audit_log_seal_chain() FROM "hims_audit_reader"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.audit_log_purge_sync() FROM "hims_audit_reader"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.guard_audit_chain_state() FROM "hims_audit_reader"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.prevent_append_only_mutation() FROM "hims_audit_reader"';
  END IF;
END $$;
