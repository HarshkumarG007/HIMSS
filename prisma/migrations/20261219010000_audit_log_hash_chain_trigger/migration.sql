-- Increment 2 (I2.3): SECURITY DEFINER SHA-256 hash-chain trigger on AuditLog + AuditChainState
-- Enforces atomic, linearized cryptographic chaining at INSERT time using PostgreSQL core pg_catalog.sha256(),
-- matching TypeScript canonicalizeJson + serializeCanonicalAuditPayload + computeAuditRecordHash byte-for-byte.

CREATE TABLE IF NOT EXISTS "AuditChainState" (
  "id" INTEGER NOT NULL DEFAULT 1,
  "lastSeq" BIGINT NOT NULL DEFAULT 0,
  "lastHash" TEXT NOT NULL DEFAULT '0000000000000000000000000000000000000000000000000000000000000000',
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "AuditChainState_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AuditChainState_singleton" CHECK ("id" = 1),
  CONSTRAINT "AuditChainState_hash_hex" CHECK ("lastHash" ~ '^[0-9a-f]{64}$')
);

INSERT INTO "AuditChainState" ("id", "lastSeq", "lastHash")
VALUES (1, 0, repeat('0', 64))
ON CONFLICT ("id") DO NOTHING;

ALTER TABLE "AuditLog"
  ADD COLUMN IF NOT EXISTS "prevHash" TEXT,
  ADD COLUMN IF NOT EXISTS "recordHash" TEXT;

CREATE OR REPLACE FUNCTION public.canonicalize_jsonb(val jsonb)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
STRICT
SET search_path = public, pg_temp
AS $$
DECLARE
  v_type text := jsonb_typeof(val);
  v_raw text;
  v_out text;
BEGIN
  IF v_type = 'null' THEN
    RETURN 'null';
  ELSIF v_type = 'boolean' THEN
    RETURN val::text;
  ELSIF v_type = 'number' THEN
    v_raw := val::text;
    IF position('.' IN v_raw) > 0 AND position('e' IN lower(v_raw)) = 0 THEN
      v_raw := regexp_replace(v_raw, '0+$', '');
      v_raw := regexp_replace(v_raw, '\.$', '');
    END IF;
    IF v_raw = '-0' THEN
      RETURN '0';
    END IF;
    RETURN v_raw;
  ELSIF v_type = 'string' THEN
    RETURN to_json(val #>> '{}')::text;
  ELSIF v_type = 'array' THEN
    SELECT '[' || COALESCE(string_agg(public.canonicalize_jsonb(elem), ',' ORDER BY ord), '') || ']'
      INTO v_out
    FROM jsonb_array_elements(val) WITH ORDINALITY AS t(elem, ord);
    RETURN COALESCE(v_out, '[]');
  ELSIF v_type = 'object' THEN
    -- Sort object keys strictly in UTF-8 byte order (COLLATE "C") to match JS Object.keys().sort(),
    -- rather than PostgreSQL jsonb's internal (key length, byte) ordering.
    SELECT '{' || COALESCE(
      string_agg(to_json(k)::text || ':' || public.canonicalize_jsonb(v), ',' ORDER BY k COLLATE "C"),
      ''
    ) || '}'
      INTO v_out
    FROM jsonb_each(val) AS t(k, v);
    RETURN COALESCE(v_out, '{}');
  END IF;
  RETURN 'null';
END;
$$;

-- Backfill existing AuditLog rows deterministically in exact monotonic seq order
DO $$
DECLARE
  r record;
  v_prev text := repeat('0', 64);
  v_last_seq bigint := 0;
  v_ts timestamp(3);
  v_payload text;
  v_preimage text;
  v_hash text;
BEGIN
  IF EXISTS (
    SELECT 1 FROM "AuditLog" WHERE "prevHash" IS NULL OR "recordHash" IS NULL
  ) THEN
    ALTER TABLE "AuditLog" DISABLE TRIGGER trg_audit_log_immutable;
    BEGIN
      FOR r IN
        SELECT "id", "seq", "actorUserId", "action", "entityType", "entityId", "details", "createdAt"
        FROM "AuditLog"
        ORDER BY "seq" ASC
      LOOP
        v_ts := r."createdAt"::timestamp(3);
        v_payload := public.canonicalize_jsonb(
          jsonb_build_object(
            'action', r."action",
            'actorUserId', r."actorUserId",
            'createdAt', to_char(v_ts, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'details', COALESCE(r."details", 'null'::jsonb),
            'entityId', r."entityId",
            'entityType', r."entityType",
            'id', r."id"
          )
        );
        v_preimage := format('HIMSS-AUDIT-RECORD-v1|%s|%s|%s', r."seq", v_payload, v_prev);
        v_hash := encode(pg_catalog.sha256(convert_to(v_preimage, 'UTF8')), 'hex');

        UPDATE "AuditLog"
        SET "createdAt" = v_ts,
            "prevHash" = v_prev,
            "recordHash" = v_hash
        WHERE "id" = r."id";

        v_prev := v_hash;
        v_last_seq := r."seq";
      END LOOP;

      UPDATE "AuditChainState"
      SET "lastSeq" = v_last_seq,
          "lastHash" = v_prev,
          "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = 1;
    EXCEPTION WHEN OTHERS THEN
      ALTER TABLE "AuditLog" ENABLE TRIGGER trg_audit_log_immutable;
      RAISE;
    END;
    ALTER TABLE "AuditLog" ENABLE TRIGGER trg_audit_log_immutable;
  END IF;
END $$;

ALTER TABLE "AuditLog"
  ALTER COLUMN "prevHash" SET DEFAULT '',
  ALTER COLUMN "recordHash" SET DEFAULT '',
  ALTER COLUMN "prevHash" SET NOT NULL,
  ALTER COLUMN "recordHash" SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AuditLog_prev_hash_hex') THEN
    ALTER TABLE "AuditLog"
      ADD CONSTRAINT "AuditLog_prev_hash_hex" CHECK ("prevHash" ~ '^[0-9a-f]{64}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AuditLog_record_hash_hex') THEN
    ALTER TABLE "AuditLog"
      ADD CONSTRAINT "AuditLog_record_hash_hex" CHECK ("recordHash" ~ '^[0-9a-f]{64}$');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.audit_log_seal_chain()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_prev_hash text;
  v_payload text;
  v_preimage text;
  v_hash text;
BEGIN
  IF NEW."seq" IS NULL THEN
    RAISE EXCEPTION 'AuditLog.seq must be assigned before chain sealing';
  END IF;

  NEW."createdAt" := COALESCE(NEW."createdAt", (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'))::timestamp(3);

  SELECT "lastHash"
    INTO v_prev_hash
  FROM public."AuditChainState"
  WHERE "id" = 1
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public."AuditChainState" ("id", "lastSeq", "lastHash")
    VALUES (1, 0, repeat('0', 64))
    ON CONFLICT ("id") DO NOTHING;

    SELECT "lastHash"
      INTO v_prev_hash
    FROM public."AuditChainState"
    WHERE "id" = 1
    FOR UPDATE;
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

DROP TRIGGER IF EXISTS trg_audit_log_seal_chain ON "AuditLog";
CREATE TRIGGER trg_audit_log_seal_chain
  BEFORE INSERT ON "AuditLog"
  FOR EACH ROW
  EXECUTE FUNCTION public.audit_log_seal_chain();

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

REVOKE ALL ON TABLE "AuditChainState" FROM PUBLIC;
REVOKE ALL ON FUNCTION public.canonicalize_jsonb(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.audit_log_seal_chain() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.audit_log_purge_sync() FROM PUBLIC;
