-- Phase 18 — HIMSS Holistic & Integrative Care (HIC) Foundation (Additive Migration #33, ADR-032)
-- Adds PractitionerType & explicit pre-cutover legacyGrandfathered* columns on Doctor,
-- plus PractitionerCredential, CareService, CareReferral, and separate CareConsent.
-- Zero clinical hazard marked VALIDATED; all CH-08..CH-17 remain UNVALIDATED until clinician sign-off.

CREATE TYPE "PractitionerType" AS ENUM (
  'ALLOPATHIC',
  'DIETETICS',
  'YOGA_NATUROPATHY',
  'PHYSIOTHERAPY',
  'MENTAL_HEALTH',
  'PREVENTIVE_MEDICINE',
  'LIFESTYLE_COUNSELLING'
);

CREATE TYPE "CredentialType" AS ENUM (
  'MBBS_MD_SMC',
  'REGISTERED_DIETITIAN_IDA',
  'BNYS_AYUSH',
  'YOGA_THERAPIST_CERT',
  'BPT_MPT_PHYSIO',
  'PSYCHIATRIST_MD',
  'CLINICAL_PSYCHOLOGIST_RCI',
  'COUNSELLOR_UNREGULATED',
  'PREVENTIVE_MEDICINE_MD'
);

CREATE TYPE "CredentialVerificationStatus" AS ENUM (
  'PENDING',
  'VERIFIED',
  'EXPIRED',
  'REJECTED',
  'SUSPENDED',
  'REVALIDATION_REQUIRED'
);

CREATE TYPE "CareServiceCategory" AS ENUM (
  'MEDICAL_ALLOPATHIC',
  'NUTRITION_DIETETICS',
  'PHYSIOTHERAPY_REHAB',
  'YOGA_NATUROPATHY',
  'MENTAL_WELLNESS',
  'PREVENTIVE_HEALTH',
  'LIFESTYLE_MANAGEMENT'
);

CREATE TYPE "ReferralMode" AS ENUM ('AVAILABLE', 'RECOMMENDED', 'REQUIRED_REVIEW');

CREATE TYPE "RequiredReviewKind" AS ENUM (
  'REQUIRED_ASSESSMENT',
  'REQUIRED_ACKNOWLEDGEMENT',
  'REQUIRED_TREATMENT'
);

CREATE TYPE "CareReferralStatus" AS ENUM (
  'OPEN',
  'COMPLETED',
  'DECLINED',
  'EXEMPTED',
  'SERVICE_UNAVAILABLE'
);

ALTER TABLE "Doctor"
  ADD COLUMN IF NOT EXISTS "practitionerType" "PractitionerType" NOT NULL DEFAULT 'ALLOPATHIC',
  ADD COLUMN IF NOT EXISTS "legacyGrandfathered" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "legacyGrandfatheredAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "legacyGrandfatheredUntil" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "legacyGrandfatheredApprovedById" TEXT;

ALTER TABLE "Doctor"
  ADD CONSTRAINT "Doctor_legacyGrandfatheredApprovedById_fkey"
    FOREIGN KEY ("legacyGrandfatheredApprovedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Doctor"
  ADD CONSTRAINT "Doctor_legacy_gf_meta" CHECK (
    "legacyGrandfathered" = false OR (
      "practitionerType" = 'ALLOPATHIC'
      AND "legacyGrandfatheredAt" IS NOT NULL
      AND "legacyGrandfatheredUntil" IS NOT NULL
      AND "legacyGrandfatheredUntil" > "legacyGrandfatheredAt"
      AND "legacyGrandfatheredApprovedById" IS NOT NULL
    )
  );

CREATE TABLE "PractitionerCredential" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "doctorId" TEXT NOT NULL,
  "credentialType" "CredentialType" NOT NULL,
  "issuingBody" TEXT NOT NULL,
  "registrationNumber" TEXT NOT NULL,
  "jurisdiction" TEXT NOT NULL,
  "issuedAt" TIMESTAMP(3) NOT NULL,
  "expiresAt" TIMESTAMP(3),
  "verificationStatus" "CredentialVerificationStatus" NOT NULL DEFAULT 'PENDING',
  "verifiedById" TEXT,
  "verifiedAt" TIMESTAMP(3),
  "evidenceReference" TEXT,
  "statusReason" TEXT,
  "lastRevalidatedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "PractitionerCredential_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PractCred_reg_len" CHECK (length(btrim("registrationNumber")) >= 3),
  CONSTRAINT "PractCred_expiry_after_issue" CHECK ("expiresAt" IS NULL OR "expiresAt" > "issuedAt"),
  CONSTRAINT "PractCred_verified_meta" CHECK (
    "verificationStatus" <> 'VERIFIED' OR ("verifiedById" IS NOT NULL AND "verifiedAt" IS NOT NULL)
  )
);

CREATE UNIQUE INDEX "PractCred_fac_doc_type_reg_key"
  ON "PractitionerCredential"("facilityId", "doctorId", "credentialType", "registrationNumber");
CREATE INDEX "PractCred_org_fac_stat_idx"
  ON "PractitionerCredential"("organizationId", "facilityId", "verificationStatus");

ALTER TABLE "PractitionerCredential"
  ADD CONSTRAINT "PractitionerCredential_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "PractitionerCredential_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "PractitionerCredential_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "Doctor"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "PractitionerCredential_verifiedById_fkey" FOREIGN KEY ("verifiedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "CareService" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "category" "CareServiceCategory" NOT NULL,
  "code" TEXT NOT NULL,
  "nameEn" TEXT NOT NULL,
  "nameHi" TEXT NOT NULL,
  "defaultMode" "ReferralMode" NOT NULL DEFAULT 'AVAILABLE',
  "defaultReviewKind" "RequiredReviewKind",
  "feePaise" INTEGER NOT NULL DEFAULT 0,
  "requiresPhysicianReview" BOOLEAN NOT NULL DEFAULT false,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "clinicalLeadName" TEXT,
  "sopReference" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "CareService_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CareService_fee_nonneg" CHECK ("feePaise" >= 0),
  CONSTRAINT "CareService_mode_kind" CHECK (
    ("defaultMode" = 'REQUIRED_REVIEW' AND "defaultReviewKind" IS NOT NULL)
    OR ("defaultMode" <> 'REQUIRED_REVIEW' AND "defaultReviewKind" IS NULL)
  )
);

CREATE UNIQUE INDEX "CareService_fac_code_key" ON "CareService"("facilityId", "code");
CREATE INDEX "CareService_org_fac_cat_idx" ON "CareService"("organizationId", "facilityId", "category", "active");

ALTER TABLE "CareService"
  ADD CONSTRAINT "CareService_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "CareService_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "CareReferral" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "appointmentId" TEXT,
  "careServiceId" TEXT NOT NULL,
  "targetDoctorId" TEXT,
  "initiatedBy" TEXT NOT NULL DEFAULT 'DOCTOR',
  "mode" "ReferralMode" NOT NULL,
  "requiredReviewKind" "RequiredReviewKind",
  "feePaiseSnapshot" INTEGER NOT NULL DEFAULT 0,
  "clinicalReason" TEXT NOT NULL,
  "status" "CareReferralStatus" NOT NULL DEFAULT 'OPEN',
  "exitReason" TEXT,
  "emergencyOverride" BOOLEAN NOT NULL DEFAULT false,
  "prepaidPaymentId" TEXT,
  "createdById" TEXT NOT NULL,
  "resolvedById" TEXT,
  "resolvedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "CareReferral_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CareRef_fee_nonneg" CHECK ("feePaiseSnapshot" >= 0),
  CONSTRAINT "CareRef_exit_reason" CHECK (
    "status" NOT IN ('DECLINED', 'EXEMPTED') OR ("exitReason" IS NOT NULL AND length(btrim("exitReason")) >= 5)
  ),
  CONSTRAINT "CareRef_initiated_valid" CHECK ("initiatedBy" IN ('PATIENT', 'DOCTOR', 'FACILITY_POLICY'))
);

CREATE INDEX "CareRef_org_fac_stat_idx" ON "CareReferral"("organizationId", "facilityId", "status", "createdAt");
CREATE INDEX "CareRef_pat_stat_idx" ON "CareReferral"("patientId", "status");

ALTER TABLE "CareReferral"
  ADD CONSTRAINT "CareReferral_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "CareReferral_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "CareReferral_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "CareReferral_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "CareReferral_careServiceId_fkey" FOREIGN KEY ("careServiceId") REFERENCES "CareService"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "CareReferral_targetDoctorId_fkey" FOREIGN KEY ("targetDoctorId") REFERENCES "Doctor"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "CareReferral_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "CareReferral_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "CareConsent" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "careServiceId" TEXT NOT NULL,
  "version" TEXT NOT NULL DEFAULT 'v1.0',
  "language" TEXT NOT NULL DEFAULT 'EN',
  "feePaiseDisclosed" INTEGER NOT NULL DEFAULT 0,
  "consentGiven" BOOLEAN NOT NULL DEFAULT false,
  "consentTextHash" VARCHAR(64) NOT NULL,
  "recordedById" TEXT NOT NULL,
  "consentedAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "revokedReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "CareConsent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CareConsent_lang_valid" CHECK ("language" IN ('EN', 'HI')),
  CONSTRAINT "CareConsent_fee_nonneg" CHECK ("feePaiseDisclosed" >= 0),
  CONSTRAINT "CareConsent_hash_hex" CHECK ("consentTextHash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "CareConsent_revoke_reason" CHECK (
    "revokedAt" IS NULL OR ("revokedReason" IS NOT NULL AND length(btrim("revokedReason")) >= 5)
  )
);

CREATE INDEX "CareConsent_org_fac_pat_svc_idx"
  ON "CareConsent"("organizationId", "facilityId", "patientId", "careServiceId");

ALTER TABLE "CareConsent"
  ADD CONSTRAINT "CareConsent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "CareConsent_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "CareConsent_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "CareConsent_careServiceId_fkey" FOREIGN KEY ("careServiceId") REFERENCES "CareService"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "CareConsent_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Fail-closed tenant ENABLE+FORCE RLS across all 4 Phase 18 tables
DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'PractitionerCredential', 'CareService', 'CareReferral', 'CareConsent'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL USING ("organizationId" = NULLIF(current_setting(''app.current_org_id'', true), '''') AND "facilityId" = NULLIF(current_setting(''app.current_facility_id'', true), '''')) WITH CHECK ("organizationId" = NULLIF(current_setting(''app.current_org_id'', true), '''') AND "facilityId" = NULLIF(current_setting(''app.current_facility_id'', true), ''''))',
      'tenant_iso_' || lower(v_tbl),
      v_tbl
    );
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', v_tbl);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE public.%I TO "hims_app"', v_tbl);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM "hims_audit_reader"', v_tbl);
    END IF;
  END LOOP;
END $$;
