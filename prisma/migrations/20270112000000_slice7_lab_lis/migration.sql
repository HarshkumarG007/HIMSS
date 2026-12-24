-- Slice 7: Laboratory / LIS & Diagnostics (LabTestCatalog, LabOrder, LabResult)
--
-- Security & Integrity Invariants:
--  1. All 3 tables carry ENABLE + FORCE ROW LEVEL SECURITY failing closed when tenant GUCs are unset.
--  2. LabResult is strictly append-only (trg_labresult_immutable + SELECT/INSERT only).
--  3. hims_audit_reader holds ZERO grants on all Slice 7 tables.

CREATE TYPE "LabOrderStatus" AS ENUM ('ORDERED', 'COLLECTED', 'IN_PROCESS', 'RESULTED', 'VERIFIED', 'CANCELLED');
CREATE TYPE "LabPriority" AS ENUM ('ROUTINE', 'URGENT', 'STAT');
CREATE TYPE "LabInterpretation" AS ENUM ('NORMAL', 'ABNORMAL', 'CRITICAL');

CREATE TABLE "LabTestCatalog" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "loincCode" TEXT,
  "name" TEXT NOT NULL,
  "sampleType" TEXT NOT NULL,
  "referenceRangeText" TEXT,
  "unit" TEXT,
  "numericLow" DOUBLE PRECISION,
  "numericHigh" DOUBLE PRECISION,
  "criticalLow" DOUBLE PRECISION,
  "criticalHigh" DOUBLE PRECISION,
  "pricePaise" INTEGER NOT NULL,
  "tatTargetMinutes" INTEGER NOT NULL DEFAULT 240,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "LabTestCatalog_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LabTest_price_nonneg" CHECK ("pricePaise" >= 0),
  CONSTRAINT "LabTest_tat_pos" CHECK ("tatTargetMinutes" > 0),
  CONSTRAINT "LabTestCatalog_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "LabTestCatalog_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "LabTestCatalog_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "LabTest_org_fac_code_key" ON "LabTestCatalog"("organizationId", "facilityId", "code");
CREATE INDEX "LabTest_org_fac_act_name_idx" ON "LabTestCatalog"("organizationId", "facilityId", "active", "name");

CREATE TABLE "LabOrder" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "accessionNumber" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "testId" TEXT NOT NULL,
  "orderedById" TEXT NOT NULL,
  "status" "LabOrderStatus" NOT NULL DEFAULT 'ORDERED',
  "priority" "LabPriority" NOT NULL DEFAULT 'ROUTINE',
  "clinicalNotes" TEXT,
  "collectedAt" TIMESTAMP(3),
  "collectedById" TEXT,
  "verifiedAt" TIMESTAMP(3),
  "verifiedById" TEXT,
  "hasCriticalResult" BOOLEAN NOT NULL DEFAULT false,
  "criticalAckedAt" TIMESTAMP(3),
  "criticalAckedById" TEXT,
  "criticalAckNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "LabOrder_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LabOrder_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "LabOrder_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "LabOrder_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "LabOrder_testId_fkey" FOREIGN KEY ("testId") REFERENCES "LabTestCatalog"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "LabOrder_orderedById_fkey" FOREIGN KEY ("orderedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "LabOrder_collectedById_fkey" FOREIGN KEY ("collectedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "LabOrder_verifiedById_fkey" FOREIGN KEY ("verifiedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "LabOrder_criticalAckedById_fkey" FOREIGN KEY ("criticalAckedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "LabOrd_org_fac_acc_key" ON "LabOrder"("organizationId", "facilityId", "accessionNumber");
CREATE INDEX "LabOrd_org_fac_stat_idx" ON "LabOrder"("organizationId", "facilityId", "status", "createdAt");

CREATE TABLE "LabResult" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "labOrderId" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "supersedesResultId" TEXT,
  "numericValue" DOUBLE PRECISION,
  "textValue" TEXT NOT NULL,
  "unit" TEXT,
  "interpretation" "LabInterpretation" NOT NULL DEFAULT 'NORMAL',
  "amendmentReason" TEXT,
  "enteredById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "LabResult_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LabRes_ver_pos" CHECK ("version" >= 1),
  CONSTRAINT "LabRes_amend_reason" CHECK ("version" = 1 OR ("amendmentReason" IS NOT NULL AND char_length(btrim("amendmentReason")) >= 5)),
  CONSTRAINT "LabResult_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "LabResult_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "LabResult_labOrderId_fkey" FOREIGN KEY ("labOrderId") REFERENCES "LabOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "LabResult_supersedesResultId_fkey" FOREIGN KEY ("supersedesResultId") REFERENCES "LabResult"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "LabResult_enteredById_fkey" FOREIGN KEY ("enteredById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "LabRes_org_fac_ord_ver_idx" ON "LabResult"("organizationId", "facilityId", "labOrderId", "version");

DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY['LabTestCatalog', 'LabOrder', 'LabResult'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL USING ("organizationId" = NULLIF(current_setting(''app.current_org_id'', true), '''') AND "facilityId" = NULLIF(current_setting(''app.current_facility_id'', true), '''')) WITH CHECK ("organizationId" = NULLIF(current_setting(''app.current_org_id'', true), '''') AND "facilityId" = NULLIF(current_setting(''app.current_facility_id'', true), ''''))',
      'tenant_iso_' || lower(v_tbl),
      v_tbl
    );
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', v_tbl);
  END LOOP;
END $$;

CREATE TRIGGER trg_labresult_immutable
  BEFORE UPDATE OR DELETE ON public."LabResult"
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_append_only_mutation();

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON TABLE public."LabTestCatalog", public."LabOrder" TO "hims_app"';
    EXECUTE 'GRANT SELECT, INSERT ON TABLE public."LabResult" TO "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON TABLE public."LabTestCatalog", public."LabOrder", public."LabResult" FROM "hims_audit_reader"';
  END IF;
END $$;
