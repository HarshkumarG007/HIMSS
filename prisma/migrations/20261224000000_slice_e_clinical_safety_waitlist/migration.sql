-- Phase 17 Slice E: OPD Clinical Safety Foundation, Patient 360, Consultation Integrity,
-- Non-Destructive Patient Merge & Intelligent Waitlist (ADR-031).
-- Strictly additive & backward-compatible with v0.1 and Slices A–D.

-- 1. New Enums
CREATE TYPE "AllergySeverity" AS ENUM ('MILD', 'MODERATE', 'SEVERE', 'LIFE_THREATENING');
CREATE TYPE "AllergyStatus" AS ENUM ('ACTIVE', 'RESOLVED', 'ENTERED_IN_ERROR');
CREATE TYPE "VitalFlag" AS ENUM ('NORMAL', 'ABNORMAL', 'CRITICAL');
CREATE TYPE "WaitlistStatus" AS ENUM ('ACTIVE', 'OFFERED', 'ACCEPTED', 'EXPIRED', 'CANCELLED');

-- 2. Non-destructive merge metadata on Patient
ALTER TABLE "Patient"
  ADD COLUMN "mergedIntoPatientId" TEXT,
  ADD COLUMN "mergedAt" TIMESTAMP(3),
  ADD COLUMN "mergedById" TEXT,
  ADD CONSTRAINT "Patient_mergedIntoPatientId_fkey"
    FOREIGN KEY ("mergedIntoPatientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "Patient_mergedById_fkey"
    FOREIGN KEY ("mergedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "Patient_no_self_merge"
    CHECK ("mergedIntoPatientId" IS NULL OR "mergedIntoPatientId" <> "id");

-- 3. Clinical signing & permanent allergy-conflict snapshot on Consultation
ALTER TABLE "Consultation"
  ADD COLUMN "icd10Code" TEXT,
  ADD COLUMN "signedAt" TIMESTAMP(3),
  ADD COLUMN "allergyConflictAcked" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "allergyConflictReason" TEXT,
  ADD COLUMN "allergyConflictDetails" JSONB,
  ADD CONSTRAINT "Consult_allergy_ack_reason"
    CHECK (
      NOT "allergyConflictAcked"
      OR ("allergyConflictReason" IS NOT NULL AND length(btrim("allergyConflictReason")) >= 5)
    );

-- 4. PatientAllergy (hims_app: SELECT, INSERT, UPDATE — no DELETE)
CREATE TABLE "PatientAllergy" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "substance" TEXT NOT NULL,
  "reaction" TEXT NOT NULL,
  "severity" "AllergySeverity" NOT NULL,
  "status" "AllergyStatus" NOT NULL DEFAULT 'ACTIVE',
  "recordedById" TEXT NOT NULL,
  "resolvedAt" TIMESTAMP(3),
  "resolvedReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PatientAllergy_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Allergy_substance_len" CHECK (length(btrim("substance")) >= 2),
  CONSTRAINT "Allergy_resolve_reason" CHECK (
    "status" = 'ACTIVE'
    OR ("resolvedReason" IS NOT NULL AND length(btrim("resolvedReason")) >= 5)
  ),
  CONSTRAINT "PatientAllergy_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PatientAllergy_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PatientAllergy_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PatientAllergy_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "PatientAllergy_org_fac_pat_idx" ON "PatientAllergy"("organizationId", "facilityId", "patientId");

-- 5. PatientVital (strict append-only; UCUM unitMap + physiological sanity CHECKs)
CREATE TABLE "PatientVital" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "appointmentId" TEXT,
  "systolicMmHg" INTEGER,
  "diastolicMmHg" INTEGER,
  "heartRateBpm" INTEGER,
  "tempCelsiusTenths" INTEGER,
  "spo2Pct" INTEGER,
  "respRatePerMin" INTEGER,
  "weightGrams" INTEGER,
  "heightCmTenths" INTEGER,
  "unitMap" JSONB NOT NULL,
  "criticalFlag" "VitalFlag" NOT NULL DEFAULT 'NORMAL',
  "alerts" JSONB NOT NULL,
  "recordedById" TEXT NOT NULL,
  "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PatientVital_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Vital_bp_bounds" CHECK (
    ("systolicMmHg" IS NULL OR "systolicMmHg" BETWEEN 40 AND 300)
    AND ("diastolicMmHg" IS NULL OR "diastolicMmHg" BETWEEN 20 AND 200)
    AND ("systolicMmHg" IS NULL OR "diastolicMmHg" IS NULL OR "systolicMmHg" > "diastolicMmHg")
  ),
  CONSTRAINT "Vital_hr_bounds" CHECK ("heartRateBpm" IS NULL OR "heartRateBpm" BETWEEN 20 AND 280),
  CONSTRAINT "Vital_temp_bounds" CHECK ("tempCelsiusTenths" IS NULL OR "tempCelsiusTenths" BETWEEN 280 AND 440),
  CONSTRAINT "Vital_spo2_bounds" CHECK ("spo2Pct" IS NULL OR "spo2Pct" BETWEEN 40 AND 100),
  CONSTRAINT "Vital_rr_bounds" CHECK ("respRatePerMin" IS NULL OR "respRatePerMin" BETWEEN 4 AND 80),
  CONSTRAINT "Vital_weight_bounds" CHECK ("weightGrams" IS NULL OR "weightGrams" BETWEEN 200 AND 500000),
  CONSTRAINT "Vital_height_bounds" CHECK ("heightCmTenths" IS NULL OR "heightCmTenths" BETWEEN 300 AND 2800),
  CONSTRAINT "PatientVital_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PatientVital_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PatientVital_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PatientVital_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "PatientVital_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "PatientVital_org_fac_pat_idx" ON "PatientVital"("organizationId", "facilityId", "patientId");

-- 6. ConsultationAmendment (strict append-only; original signed consultation untouched)
CREATE TABLE "ConsultationAmendment" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "consultationId" TEXT NOT NULL,
  "authorUserId" TEXT NOT NULL,
  "amendmentText" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "addendumDiagnosis" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ConsultationAmendment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ConsultAmend_reason_len" CHECK (length(btrim("reason")) >= 5),
  CONSTRAINT "ConsultAmend_text_len" CHECK (length(btrim("amendmentText")) >= 5),
  CONSTRAINT "ConsultationAmendment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ConsultationAmendment_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ConsultationAmendment_consultationId_fkey" FOREIGN KEY ("consultationId") REFERENCES "Consultation"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ConsultationAmendment_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "ConsultAmend_org_fac_con_idx" ON "ConsultationAmendment"("organizationId", "facilityId", "consultationId");

-- 7. PatientMergeLog (strict append-only)
CREATE TABLE "PatientMergeLog" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "sourcePatientId" TEXT NOT NULL,
  "targetPatientId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "mergedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PatientMergeLog_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MergeLog_distinct_ids" CHECK ("sourcePatientId" <> "targetPatientId"),
  CONSTRAINT "MergeLog_reason_len" CHECK (length(btrim("reason")) >= 5),
  CONSTRAINT "PatientMergeLog_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PatientMergeLog_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PatientMergeLog_sourcePatientId_fkey" FOREIGN KEY ("sourcePatientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PatientMergeLog_targetPatientId_fkey" FOREIGN KEY ("targetPatientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PatientMergeLog_mergedById_fkey" FOREIGN KEY ("mergedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "MergeLog_org_fac_src_idx" ON "PatientMergeLog"("organizationId", "facilityId", "sourcePatientId");
CREATE INDEX "MergeLog_org_fac_tgt_idx" ON "PatientMergeLog"("organizationId", "facilityId", "targetPatientId");

-- 8. WaitlistEntry (hims_app: SELECT, INSERT, UPDATE — no DELETE)
CREATE TABLE "WaitlistEntry" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "departmentId" TEXT NOT NULL,
  "doctorId" TEXT,
  "patientId" TEXT NOT NULL,
  "visitType" "VisitType" NOT NULL DEFAULT 'NEW',
  "preferredDateLocal" TEXT NOT NULL,
  "status" "WaitlistStatus" NOT NULL DEFAULT 'ACTIVE',
  "offeredSlotId" TEXT,
  "offerTokenHash" TEXT,
  "offerExpiresAt" TIMESTAMP(3),
  "acceptedAppointmentId" TEXT,
  "idempotencyKey" TEXT,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WaitlistEntry_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Waitlist_date_format" CHECK ("preferredDateLocal" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  CONSTRAINT "Waitlist_offer_expiry" CHECK (
    "status" <> 'OFFERED'
    OR ("offeredSlotId" IS NOT NULL AND "offerExpiresAt" IS NOT NULL)
  ),
  CONSTRAINT "WaitlistEntry_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "WaitlistEntry_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "WaitlistEntry_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "WaitlistEntry_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "Doctor"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "WaitlistEntry_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "WaitlistEntry_offeredSlotId_fkey" FOREIGN KEY ("offeredSlotId") REFERENCES "SlotInstance"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "WaitlistEntry_acceptedAppointmentId_fkey" FOREIGN KEY ("acceptedAppointmentId") REFERENCES "Appointment"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "WaitlistEntry_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "Waitlist_offerTokenHash_key" ON "WaitlistEntry"("offerTokenHash");
CREATE UNIQUE INDEX "Waitlist_acceptedApptId_key" ON "WaitlistEntry"("acceptedAppointmentId");
CREATE UNIQUE INDEX "Waitlist_fac_idem_key" ON "WaitlistEntry"("facilityId", "idempotencyKey");
CREATE INDEX "Waitlist_org_fac_stat_date_idx" ON "WaitlistEntry"("organizationId", "facilityId", "status", "preferredDateLocal");

-- 9. ENABLE + FORCE Fail-Closed RLS on All 5 New Tables
DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'PatientAllergy', 'PatientVital', 'ConsultationAmendment',
    'PatientMergeLog', 'WaitlistEntry'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', v_table);
    EXECUTE format(
      'CREATE POLICY %I ON %I
        USING (
          "organizationId" = NULLIF(current_setting(''app.current_org_id'', true), '''')::text
          AND "facilityId" = NULLIF(current_setting(''app.current_facility_id'', true), '''')::text
        )
        WITH CHECK (
          "organizationId" = NULLIF(current_setting(''app.current_org_id'', true), '''')::text
          AND "facilityId" = NULLIF(current_setting(''app.current_facility_id'', true), '''')::text
        )',
      'tenant_isolation_' || lower(v_table),
      v_table
    );
  END LOOP;
END $$;
