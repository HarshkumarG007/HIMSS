-- Batch 1 (B1.1, B1.3, B1.5):
-- 1. Backfill zero-paise UNPAID bills to NO_CHARGE
-- 2. Add monotonic AuditLog.seq IDENTITY column & index + separate AuditExport checkpoint table
-- 3. Provision pre-created per-year sequences uhid_2026..2035_seq & bill_2026..2035_seq
--    plus SECURITY DEFINER helpers next_uhid_seq(int) / next_bill_seq(int)
-- 4. Drop obsolete UhidCounter / BillCounter tables and legacy global sequences uhid_seq / bill_seq

-- 1) Backfill zero-paise bills cleanly
UPDATE "Bill"
SET "paymentStatus" = 'NO_CHARGE'
WHERE "grandTotalPaise" = 0
  AND "amountPaidPaise" = 0
  AND "paymentStatus" = 'UNPAID';

-- 2) Monotonic identity sequence on AuditLog + separate AuditExport checkpoint table
ALTER TABLE "AuditLog"
  ADD COLUMN IF NOT EXISTS "seq" BIGINT GENERATED ALWAYS AS IDENTITY NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "AuditLog_seq_key" ON "AuditLog"("seq");

CREATE TABLE IF NOT EXISTS "AuditExport" (
  "id" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "mode" TEXT NOT NULL,
  "fromSeq" BIGINT,
  "lastSeq" BIGINT,
  "recordCount" INTEGER NOT NULL,
  "totalRecords" INTEGER NOT NULL,
  "truncated" BOOLEAN NOT NULL,
  "startSeq" INTEGER NOT NULL DEFAULT 0,
  "lastRecordHash" TEXT,
  "status" TEXT NOT NULL DEFAULT 'COMPLETE',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "AuditExport_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "AuditExport_createdAt_idx" ON "AuditExport"("createdAt" DESC);
CREATE INDEX IF NOT EXISTS "AuditExport_actorUserId_createdAt_idx" ON "AuditExport"("actorUserId", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "AuditExport_lastSeq_idx" ON "AuditExport"("lastSeq");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'AuditExport_actorUserId_fkey'
  ) THEN
    ALTER TABLE "AuditExport"
      ADD CONSTRAINT "AuditExport_actorUserId_fkey"
      FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

-- 3) Pre-create per-year sequences uhid_2026_seq..uhid_2035_seq & bill_2026_seq..bill_2035_seq
DO $$
DECLARE
  y integer;
  v_uhid_2026 bigint := 0;
  v_bill_2026 bigint := 0;
  v_seq_cur bigint;
  v_seq_called boolean;
  v_pat_max bigint;
  v_bill_max bigint;
BEGIN
  FOR y IN 2026..2035 LOOP
    EXECUTE format('CREATE SEQUENCE IF NOT EXISTS public.%I INCREMENT BY 1 MINVALUE 1 NO CYCLE', format('uhid_%s_seq', y));
    EXECUTE format('CREATE SEQUENCE IF NOT EXISTS public.%I INCREMENT BY 1 MINVALUE 1 NO CYCLE', format('bill_%s_seq', y));
  END LOOP;

  -- Sync 2026 sequences above legacy sequences, counter tables, and existing formatted identifiers
  IF to_regclass('public.uhid_seq') IS NOT NULL THEN
    SELECT last_value, is_called INTO v_seq_cur, v_seq_called FROM public."uhid_seq";
    IF v_seq_called THEN
      v_uhid_2026 := GREATEST(v_uhid_2026, v_seq_cur);
    END IF;
  END IF;
  IF to_regclass('public."UhidCounter"') IS NOT NULL THEN
    EXECUTE 'SELECT COALESCE(MAX("lastNumber"), 0) FROM public."UhidCounter" WHERE "year" = 2026' INTO v_pat_max;
    v_uhid_2026 := GREATEST(v_uhid_2026, COALESCE(v_pat_max, 0));
  END IF;
  SELECT COALESCE(MAX((substring("uhid" FROM '^HIMS-2026-([0-9]+)$'))::bigint), 0)
    INTO v_pat_max
  FROM public."Patient";
  v_uhid_2026 := GREATEST(v_uhid_2026, COALESCE(v_pat_max, 0));

  IF v_uhid_2026 > 0 THEN
    PERFORM setval('public."uhid_2026_seq"', v_uhid_2026, true);
  END IF;

  IF to_regclass('public.bill_seq') IS NOT NULL THEN
    SELECT last_value, is_called INTO v_seq_cur, v_seq_called FROM public."bill_seq";
    IF v_seq_called THEN
      v_bill_2026 := GREATEST(v_bill_2026, v_seq_cur);
    END IF;
  END IF;
  IF to_regclass('public."BillCounter"') IS NOT NULL THEN
    EXECUTE 'SELECT COALESCE(MAX("lastNumber"), 0) FROM public."BillCounter" WHERE "year" = 2026' INTO v_bill_max;
    v_bill_2026 := GREATEST(v_bill_2026, COALESCE(v_bill_max, 0));
  END IF;
  SELECT COALESCE(MAX((substring("billNumber" FROM '^BILL-2026-([0-9]+)$'))::bigint), 0)
    INTO v_bill_max
  FROM public."Bill";
  v_bill_2026 := GREATEST(v_bill_2026, COALESCE(v_bill_max, 0));

  IF v_bill_2026 > 0 THEN
    PERFORM setval('public."bill_2026_seq"', v_bill_2026, true);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.next_uhid_seq(p_year integer)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_seq_name text;
  v_full_name text;
  v_val bigint;
BEGIN
  IF p_year IS NULL OR p_year < 2000 OR p_year > 2100 THEN
    RAISE EXCEPTION 'Invalid UHID sequence year: %', p_year USING ERRCODE = '22023';
  END IF;

  v_seq_name := format('uhid_%s_seq', p_year);
  v_full_name := format('public.%I', v_seq_name);

  IF to_regclass(v_full_name) IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(v_seq_name, 0));
    IF to_regclass(v_full_name) IS NULL THEN
      EXECUTE format('CREATE SEQUENCE IF NOT EXISTS %s INCREMENT BY 1 MINVALUE 1 NO CYCLE', v_full_name);
      EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM PUBLIC', v_full_name);
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
        EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM "hims_audit_reader"', v_full_name);
      END IF;
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
        EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %s TO "hims_app"', v_full_name);
      END IF;
    END IF;
  END IF;

  EXECUTE format('SELECT nextval(%L)', v_full_name) INTO v_val;
  RETURN v_val;
END;
$$;

CREATE OR REPLACE FUNCTION public.next_bill_seq(p_year integer)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_seq_name text;
  v_full_name text;
  v_val bigint;
BEGIN
  IF p_year IS NULL OR p_year < 2000 OR p_year > 2100 THEN
    RAISE EXCEPTION 'Invalid Bill sequence year: %', p_year USING ERRCODE = '22023';
  END IF;

  v_seq_name := format('bill_%s_seq', p_year);
  v_full_name := format('public.%I', v_seq_name);

  IF to_regclass(v_full_name) IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(v_seq_name, 0));
    IF to_regclass(v_full_name) IS NULL THEN
      EXECUTE format('CREATE SEQUENCE IF NOT EXISTS %s INCREMENT BY 1 MINVALUE 1 NO CYCLE', v_full_name);
      EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM PUBLIC', v_full_name);
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
        EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM "hims_audit_reader"', v_full_name);
      END IF;
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
        EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %s TO "hims_app"', v_full_name);
      END IF;
    END IF;
  END IF;

  EXECUTE format('SELECT nextval(%L)', v_full_name) INTO v_val;
  RETURN v_val;
END;
$$;

REVOKE ALL ON FUNCTION public.next_uhid_seq(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.next_bill_seq(integer) FROM PUBLIC;

-- 4) Drop obsolete row-locked counter tables & legacy global sequences
DROP TABLE IF EXISTS "UhidCounter", "BillCounter";
DROP SEQUENCE IF EXISTS public."uhid_seq", public."bill_seq";

-- If restricted runtime roles already exist in this database, apply baseline grants immediately
DO $$
DECLARE
  y integer;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT SELECT, INSERT ON "AuditExport" TO "hims_app"';
    EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE "AuditLog_seq_seq" TO "hims_app"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.next_uhid_seq(integer) TO "hims_app"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.next_bill_seq(integer) TO "hims_app"';
    FOR y IN 2026..2035 LOOP
      EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE public.%I TO "hims_app"', format('uhid_%s_seq', y));
      EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE public.%I TO "hims_app"', format('bill_%s_seq', y));
    END LOOP;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.next_uhid_seq(integer) FROM "hims_audit_reader"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.next_bill_seq(integer) FROM "hims_audit_reader"';
  END IF;
END $$;
