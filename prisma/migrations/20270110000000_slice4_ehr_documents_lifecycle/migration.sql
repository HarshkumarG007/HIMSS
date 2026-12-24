-- Slice 4: Structured EHR Core (PatientCondition, ActiveMedication)
--          & Append-Only Versioned Private Document Registry (PatientDocument)
--
-- Security & Integrity Invariants:
--  1. All 3 tables carry ENABLE + FORCE ROW LEVEL SECURITY failing closed when tenant GUCs are unset.
--  2. PatientDocument is strictly append-only (trg_patientdocument_immutable + SELECT/INSERT only).
--  3. Mental-health psychotherapy notes remain excluded from PatientDocument (isolated in MentalHealthNote).
--  4. Zero public URLs; private storage keys are opaque server-generated identifiers.

CREATE TYPE "ConditionCodeSystem" AS ENUM ('ICD_11', 'SNOMED_CT', 'ICD_10', 'FREE_TEXT');
CREATE TYPE "ConditionStatus" AS ENUM ('ACTIVE', 'RESOLVED', 'INACTIVE', 'ENTERED_IN_ERROR');
CREATE TYPE "MedicationSource" AS ENUM ('PRESCRIBED', 'PATIENT_REPORTED', 'EXTERNAL_HOSPITAL');
CREATE TYPE "MedicationStatus" AS ENUM ('ACTIVE', 'COMPLETED', 'STOPPED', 'ENTERED_IN_ERROR');
CREATE TYPE "PatientDocumentCategory" AS ENUM (
  'LAB_REPORT',
  'IMAGING',
  'SIGNED_PRESCRIPTION',
  'DISCHARGE_SUMMARY',
  'CONSENT_SCAN',
  'EXTERNAL_RECORD',
  'OTHER'
);
CREATE TYPE "DocumentStorageDriver" AS ENUM ('METADATA_ONLY', 'LOCAL_PRIVATE', 'S3_PRIVATE');

CREATE TABLE "PatientCondition" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "codeSystem" "ConditionCodeSystem" NOT NULL DEFAULT 'FREE_TEXT',
  "code" TEXT,
  "displayName" TEXT NOT NULL,
  "status" "ConditionStatus" NOT NULL DEFAULT 'ACTIVE',
  "severity" "AllergySeverity",
  "onsetDate" TIMESTAMP(3),
  "resolvedDate" TIMESTAMP(3),
  "notes" TEXT,
  "recordedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "PatientCondition_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PatCond_display_len" CHECK (char_length(btrim("displayName")) >= 2 AND char_length("displayName") <= 200),
  CONSTRAINT "PatCond_code_pair" CHECK ("codeSystem" = 'FREE_TEXT' OR ("code" IS NOT NULL AND char_length(btrim("code")) >= 1)),
  CONSTRAINT "PatCond_resolved_after_onset" CHECK ("resolvedDate" IS NULL OR "onsetDate" IS NULL OR "resolvedDate" >= "onsetDate"),
  CONSTRAINT "PatientCondition_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PatientCondition_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PatientCondition_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PatientCondition_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "PatCond_org_fac_pat_stat_idx" ON "PatientCondition"("organizationId", "facilityId", "patientId", "status");

CREATE TABLE "ActiveMedication" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "medicationName" TEXT NOT NULL,
  "dosage" TEXT NOT NULL,
  "frequency" TEXT NOT NULL,
  "route" TEXT,
  "source" "MedicationSource" NOT NULL DEFAULT 'PRESCRIBED',
  "status" "MedicationStatus" NOT NULL DEFAULT 'ACTIVE',
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "endedAt" TIMESTAMP(3),
  "stopReason" TEXT,
  "sourcePrescriptionId" TEXT,
  "recordedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "ActiveMedication_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ActMed_name_len" CHECK (char_length(btrim("medicationName")) >= 2 AND char_length("medicationName") <= 200),
  CONSTRAINT "ActMed_ended_after_started" CHECK ("endedAt" IS NULL OR "endedAt" >= "startedAt"),
  CONSTRAINT "ActMed_stop_reason" CHECK ("status" <> 'STOPPED' OR ("stopReason" IS NOT NULL AND char_length(btrim("stopReason")) >= 5)),
  CONSTRAINT "ActiveMedication_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ActiveMedication_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ActiveMedication_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ActiveMedication_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "ActMed_org_fac_pat_stat_idx" ON "ActiveMedication"("organizationId", "facilityId", "patientId", "status");

CREATE TABLE "PatientDocument" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "category" "PatientDocumentCategory" NOT NULL,
  "title" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "supersedesDocumentId" TEXT,
  "fileName" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL,
  "sizeBytes" INTEGER NOT NULL,
  "sha256Hex" VARCHAR(64) NOT NULL,
  "storageDriver" "DocumentStorageDriver" NOT NULL DEFAULT 'METADATA_ONLY',
  "storageKey" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3),
  "uploadedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "PatientDocument_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PatDoc_version_pos" CHECK ("version" >= 1),
  CONSTRAINT "PatDoc_size_bounds" CHECK ("sizeBytes" >= 1 AND "sizeBytes" <= 10485760),
  CONSTRAINT "PatDoc_sha256_hex" CHECK ("sha256Hex" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "PatDoc_mime_allowlist" CHECK ("mimeType" IN ('application/pdf', 'image/png', 'image/jpeg')),
  CONSTRAINT "PatDoc_title_len" CHECK (char_length(btrim("title")) >= 2 AND char_length("title") <= 200),
  CONSTRAINT "PatientDocument_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PatientDocument_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PatientDocument_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PatientDocument_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PatientDocument_supersedesDocumentId_fkey" FOREIGN KEY ("supersedesDocumentId") REFERENCES "PatientDocument"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "PatDoc_org_fac_key_key" ON "PatientDocument"("organizationId", "facilityId", "storageKey");
CREATE INDEX "PatDoc_org_fac_pat_cat_idx" ON "PatientDocument"("organizationId", "facilityId", "patientId", "category");

-- Enable + force RLS and fail-closed tenant isolation policies
DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY['PatientCondition', 'ActiveMedication', 'PatientDocument'] LOOP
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

-- Strict append-only trigger on PatientDocument
CREATE TRIGGER trg_patientdocument_immutable
  BEFORE UPDATE OR DELETE ON public."PatientDocument"
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_append_only_mutation();

-- Conditional least-privilege grants (mirrors privilege-separation.sql)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON TABLE public."PatientCondition", public."ActiveMedication" TO "hims_app"';
    EXECUTE 'GRANT SELECT, INSERT ON TABLE public."PatientDocument" TO "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON TABLE public."PatientCondition", public."ActiveMedication", public."PatientDocument" FROM "hims_audit_reader"';
  END IF;
END $$;
