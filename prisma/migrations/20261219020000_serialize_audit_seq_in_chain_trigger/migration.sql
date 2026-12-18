-- Increment 2 Follow-Up Fix: Serialize AuditLog.seq assignment INSIDE the AuditChainState FOR UPDATE lock
-- Previously, IDENTITY nextval() ran lock-free before trg_audit_log_seal_chain acquired AuditChainState (id=1) FOR UPDATE,
-- allowing concurrent inserts under high contention to commit with inverted (seq vs prevHash) order.
-- Assigning NEW."seq" inside the exclusive row lock guarantees ORDER BY "seq" ASC === cryptographic chain order.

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

  PERFORM pg_catalog.setval(
    pg_catalog.pg_get_serial_sequence('public."AuditLog"', 'seq'),
    v_next_seq,
    true
  );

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

REVOKE ALL ON FUNCTION public.audit_log_seal_chain() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.audit_log_seal_chain() FROM "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.audit_log_seal_chain() FROM "hims_audit_reader"';
  END IF;
END $$;
