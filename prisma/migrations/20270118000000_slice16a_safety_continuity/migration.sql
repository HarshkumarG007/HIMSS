-- Slice 16A: Persistent ClinicalAlert Queue, MedicationReconciliation, and
-- Post-Discharge PatientReportedOutcome Check-ins (M1 & M2 vertical slice).
--
-- Security & Integrity Invariants:
--  1. All 3 tables enforce ENABLE + FORCE ROW LEVEL SECURITY failing closed without tenant GUCs.
--  2. ClinicalAlert cannot become ACKNOWLEDGED or DISMISSED without acknowledger, timestamp, and >=5-char note.
--  3. MedicationReconciliation cannot become SIGNED without signer and timestamp.
--  4. PatientReportedOutcome enforces painScore between 0 and 10.
--  5. hims_app holds SELECT, INSERT, UPDATE only (no DELETE).
--  6. hims_audit_reader holds ZERO grants on all 3 new tables.

CREATE TYPE "ClinicalAlertSeverity" AS ENUM ('WARNING', 'CRITICAL');
CREATE TYPE "ClinicalAlertStatus" AS ENUM ('OPEN', 'ESCALATED', 'ACKNOWLEDGED', 'DISMISSED');
CREATE TYPE "MedRecStage" AS ENUM ('OPD_REVIEW', 'ADMISSION', 'TRANSFER', 'DISCHARGE');
CREATE TYPE "MedRecStatus" AS ENUM ('DRAFT', 'SIGNED');

CREATE TABLE "ClinicalAlert" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "sourceKind" TEXT NOT NULL,
  "sourceEntityId" TEXT,
  "severity" "ClinicalAlertSeverity" NOT NULL,
  "code" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "status" "ClinicalAlertStatus" NOT NULL DEFAULT 'OPEN',
  "slaDueAt" TIMESTAMP(3),
  "escalationNote" TEXT,
  "ownerUserId" TEXT,
  "createdById" TEXT NOT NULL,
  "acknowledgedById" TEXT,
  "acknowledgedAt" TIMESTAMP(3),
  "acknowledgementNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "ClinicalAlert_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ClinAlert_ack_gate" CHECK (
    "status" IN ('OPEN', 'ESCALATED')
    OR (
      "acknowledgedById" IS NOT NULL
      AND "acknowledgedAt" IS NOT NULL
      AND "acknowledgementNote" IS NOT NULL
      AND char_length(btrim("acknowledgementNote")) >= 5
    )
  ),
  CONSTRAINT "ClinicalAlert_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ClinicalAlert_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ClinicalAlert_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ClinicalAlert_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ClinicalAlert_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "ClinicalAlert_acknowledgedById_fkey" FOREIGN KEY ("acknowledgedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "ClinAlert_org_fac_stat_sev_idx" ON "ClinicalAlert"("organizationId", "facilityId", "status", "severity", "createdAt");
CREATE INDEX "ClinAlert_org_fac_pat_stat_idx" ON "ClinicalAlert"("organizationId", "facilityId", "patientId", "status");

CREATE TABLE "MedicationReconciliation" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "stage" "MedRecStage" NOT NULL,
  "status" "MedRecStatus" NOT NULL DEFAULT 'DRAFT',
  "homeMedsJson" JSONB NOT NULL,
  "activeMedsSnapshotJson" JSONB NOT NULL,
  "discrepancyNotes" TEXT,
  "authoredById" TEXT NOT NULL,
  "signedById" TEXT,
  "signedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "MedicationReconciliation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MedRec_sign_gate" CHECK (
    "status" = 'DRAFT'
    OR ("signedById" IS NOT NULL AND "signedAt" IS NOT NULL)
  ),
  CONSTRAINT "MedicationReconciliation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "MedicationReconciliation_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "MedicationReconciliation_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "MedicationReconciliation_authoredById_fkey" FOREIGN KEY ("authoredById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "MedicationReconciliation_signedById_fkey" FOREIGN KEY ("signedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "MedRec_org_fac_pat_dt_idx" ON "MedicationReconciliation"("organizationId", "facilityId", "patientId", "createdAt");

CREATE TABLE "PatientReportedOutcome" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "painScore" INTEGER NOT NULL,
  "feverReported" BOOLEAN NOT NULL DEFAULT false,
  "breathingDifficulty" BOOLEAN NOT NULL DEFAULT false,
  "woundConcern" BOOLEAN NOT NULL DEFAULT false,
  "medAdherence" TEXT NOT NULL DEFAULT 'AS_PRESCRIBED',
  "freeTextNote" TEXT,
  "escalationTriggered" BOOLEAN NOT NULL DEFAULT false,
  "linkedAlertId" TEXT,
  "recordedById" TEXT NOT NULL,
  "reportedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "PatientReportedOutcome_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Pro_pain_bounds" CHECK ("painScore" >= 0 AND "painScore" <= 10),
  CONSTRAINT "PatientReportedOutcome_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PatientReportedOutcome_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PatientReportedOutcome_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PatientReportedOutcome_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "Pro_org_fac_pat_dt_idx" ON "PatientReportedOutcome"("organizationId", "facilityId", "patientId", "reportedAt");
CREATE INDEX "Pro_org_fac_esc_dt_idx" ON "PatientReportedOutcome"("organizationId", "facilityId", "escalationTriggered", "reportedAt");

-- Enable + FORCE RLS with fail-closed tenant policies
DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'ClinicalAlert',
    'MedicationReconciliation',
    'PatientReportedOutcome'
  ] LOOP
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

-- Conditional least-privilege grants
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON TABLE public."ClinicalAlert", public."MedicationReconciliation", public."PatientReportedOutcome" TO "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON TABLE public."ClinicalAlert", public."MedicationReconciliation", public."PatientReportedOutcome" FROM "hims_audit_reader"';
  END IF;
END $$;
