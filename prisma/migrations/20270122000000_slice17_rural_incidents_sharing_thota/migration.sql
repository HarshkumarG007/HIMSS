-- Slice 17 (#50): Rural/CHW Referrals, Append-Only Clinical Incidents,
-- Caregiver/Doctor Record Sharing Grants, Privacy-Protected Voluntary Blood Donors,
-- and THOTA 1994 / NOTTO-ROTTO-SOTTO Authorized Organ Referral Log.
--
-- Security & Integrity Invariants:
--  1. All 5 tables enforce ENABLE + FORCE ROW LEVEL SECURITY failing closed without tenant GUCs.
--  2. ClinicalIncident is strictly append-only (immutable trigger + SELECT/INSERT only).
--  3. SharedHealthRecordGrant enforces mentalHealthExcluded = true, expiresAt > createdAt,
--     hashed access token only, and lifecycle trigger preventing REVOKED -> ACTIVE reopen.
--  4. VoluntaryBloodDonor enforces consentObtained = true and stores HMAC phoneHash only (no plaintext phone).
--  5. OrganReferralLog is authorized-body logistics ONLY (NOTTO/ROTTO/SOTTO), zero autonomous allocation,
--     with lifecycle trigger blocking version rollback or reopening CLOSED referrals.
--  6. hims_audit_reader holds ZERO grants on all 5 new tables.

CREATE TYPE "RuralReferralUrgency" AS ENUM ('ROUTINE', 'URGENT', 'EMERGENCY_108_112');
CREATE TYPE "RuralReferralStatus" AS ENUM ('OPEN', 'SCHEDULED', 'COMPLETED', 'CANCELLED');
CREATE TYPE "ClinicalIncidentCategory" AS ENUM (
  'MEDICATION_NEAR_MISS',
  'ALLERGY_MISS',
  'FALL',
  'HANDOFF_GAP',
  'LAB_DELAY',
  'EQUIPMENT',
  'PRIVACY',
  'OTHER'
);
CREATE TYPE "ClinicalIncidentSeverity" AS ENUM ('NEAR_MISS', 'LOW', 'MODERATE', 'SEVERE');
CREATE TYPE "RecordShareRecipientKind" AS ENUM ('CAREGIVER', 'EXTERNAL_DOCTOR', 'REFERRING_CLINIC');
CREATE TYPE "RecordShareStatus" AS ENUM ('ACTIVE', 'REVOKED', 'EXPIRED');
CREATE TYPE "OrganAuthorityBody" AS ENUM ('NOTTO', 'ROTTO', 'SOTTO');
CREATE TYPE "OrganReferralStatus" AS ENUM ('LOGGED_EXTERNAL', 'ACKNOWLEDGED_EXTERNAL', 'CLOSED');

CREATE TABLE public."RuralClinicReferral" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "referralNumber" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "requestHash" VARCHAR(64) NOT NULL,
  "sourceClinicName" TEXT NOT NULL,
  "chwName" TEXT,
  "specialtyNeeded" TEXT NOT NULL,
  "urgency" "RuralReferralUrgency" NOT NULL DEFAULT 'ROUTINE',
  "clinicalSummary" TEXT NOT NULL,
  "attachedDocumentId" TEXT,
  "status" "RuralReferralStatus" NOT NULL DEFAULT 'OPEN',
  "version" INTEGER NOT NULL DEFAULT 1,
  "resolutionNote" TEXT,
  "createdById" TEXT NOT NULL,
  "resolvedById" TEXT,
  "resolvedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "RuralClinicReferral_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "RuralRef_idem_len" CHECK (char_length(btrim("idempotencyKey")) >= 8),
  CONSTRAINT "RuralRef_version_pos" CHECK ("version" >= 1),
  CONSTRAINT "RuralClinicReferral_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "RuralClinicReferral_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES public."Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "RuralClinicReferral_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES public."Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "RuralClinicReferral_attachedDocumentId_fkey" FOREIGN KEY ("attachedDocumentId") REFERENCES public."PatientDocument"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "RuralClinicReferral_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES public."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "RuralClinicReferral_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES public."User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "RuralRef_org_fac_num_key" ON public."RuralClinicReferral"("organizationId", "facilityId", "referralNumber");
CREATE UNIQUE INDEX "RuralRef_org_fac_idem_key" ON public."RuralClinicReferral"("organizationId", "facilityId", "idempotencyKey");
CREATE INDEX "RuralRef_org_fac_stat_urg_idx" ON public."RuralClinicReferral"("organizationId", "facilityId", "status", "urgency");

CREATE TABLE public."ClinicalIncident" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT,
  "incidentNumber" TEXT NOT NULL,
  "category" "ClinicalIncidentCategory" NOT NULL,
  "severity" "ClinicalIncidentSeverity" NOT NULL,
  "summary" TEXT NOT NULL,
  "immediateAction" TEXT NOT NULL,
  "reportedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "ClinicalIncident_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ClinicalIncident_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ClinicalIncident_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES public."Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ClinicalIncident_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES public."Patient"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "ClinicalIncident_reportedById_fkey" FOREIGN KEY ("reportedById") REFERENCES public."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ClinInc_org_fac_num_key" ON public."ClinicalIncident"("organizationId", "facilityId", "incidentNumber");
CREATE INDEX "ClinInc_org_fac_sev_dt_idx" ON public."ClinicalIncident"("organizationId", "facilityId", "severity", "createdAt");

CREATE TABLE public."SharedHealthRecordGrant" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "grantRef" TEXT NOT NULL,
  "recipientLabel" TEXT NOT NULL,
  "recipientKind" "RecordShareRecipientKind" NOT NULL,
  "allowedScopesJson" JSONB NOT NULL,
  "mentalHealthExcluded" BOOLEAN NOT NULL DEFAULT true,
  "accessCodeHash" VARCHAR(64) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "status" "RecordShareStatus" NOT NULL DEFAULT 'ACTIVE',
  "revokedReason" TEXT,
  "revokedAt" TIMESTAMP(3),
  "grantedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "SharedHealthRecordGrant_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ShareGrant_mh_excluded" CHECK ("mentalHealthExcluded" = true),
  CONSTRAINT "ShareGrant_expiry_future" CHECK ("expiresAt" > "createdAt"),
  CONSTRAINT "ShareGrant_hash_len" CHECK (char_length("accessCodeHash") = 64),
  CONSTRAINT "SharedHealthRecordGrant_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "SharedHealthRecordGrant_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES public."Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "SharedHealthRecordGrant_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES public."Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "SharedHealthRecordGrant_grantedById_fkey" FOREIGN KEY ("grantedById") REFERENCES public."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ShareGrant_org_fac_ref_key" ON public."SharedHealthRecordGrant"("organizationId", "facilityId", "grantRef");
CREATE UNIQUE INDEX "ShareGrant_org_fac_hash_key" ON public."SharedHealthRecordGrant"("organizationId", "facilityId", "accessCodeHash");
CREATE INDEX "ShareGrant_org_fac_pat_stat_idx" ON public."SharedHealthRecordGrant"("organizationId", "facilityId", "patientId", "status");

CREATE TABLE public."VoluntaryBloodDonor" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "donorCode" TEXT NOT NULL,
  "displayAlias" TEXT NOT NULL,
  "bloodGroup" "BloodGroup" NOT NULL,
  "phoneHash" VARCHAR(64) NOT NULL,
  "consentObtained" BOOLEAN NOT NULL DEFAULT true,
  "eligibleAfterDate" TIMESTAMP(3) NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "recordedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "VoluntaryBloodDonor_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BloodDonor_consent_req" CHECK ("consentObtained" = true),
  CONSTRAINT "BloodDonor_hash_len" CHECK (char_length("phoneHash") = 64),
  CONSTRAINT "VoluntaryBloodDonor_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "VoluntaryBloodDonor_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES public."Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "VoluntaryBloodDonor_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES public."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "BloodDonor_org_fac_code_key" ON public."VoluntaryBloodDonor"("organizationId", "facilityId", "donorCode");
CREATE INDEX "BloodDonor_org_fac_grp_act_idx" ON public."VoluntaryBloodDonor"("organizationId", "facilityId", "bloodGroup", "active");

CREATE TABLE public."OrganReferralLog" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT,
  "referralCode" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "authorizedBody" "OrganAuthorityBody" NOT NULL,
  "organCategory" TEXT NOT NULL,
  "externalRefCode" TEXT NOT NULL,
  "status" "OrganReferralStatus" NOT NULL DEFAULT 'LOGGED_EXTERNAL',
  "version" INTEGER NOT NULL DEFAULT 1,
  "notes" TEXT,
  "loggedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "OrganReferralLog_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OrganRef_idem_len" CHECK (char_length(btrim("idempotencyKey")) >= 8),
  CONSTRAINT "OrganRef_version_pos" CHECK ("version" >= 1),
  CONSTRAINT "OrganReferralLog_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "OrganReferralLog_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES public."Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "OrganReferralLog_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES public."Patient"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "OrganReferralLog_loggedById_fkey" FOREIGN KEY ("loggedById") REFERENCES public."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "OrganRef_org_fac_code_key" ON public."OrganReferralLog"("organizationId", "facilityId", "referralCode");
CREATE UNIQUE INDEX "OrganRef_org_fac_idem_key" ON public."OrganReferralLog"("organizationId", "facilityId", "idempotencyKey");
CREATE INDEX "OrganRef_org_fac_stat_dt_idx" ON public."OrganReferralLog"("organizationId", "facilityId", "status", "createdAt");

-- Enable + FORCE RLS with fail-closed tenant policies
DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'RuralClinicReferral',
    'ClinicalIncident',
    'SharedHealthRecordGrant',
    'VoluntaryBloodDonor',
    'OrganReferralLog'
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

-- Strict append-only trigger on ClinicalIncident
CREATE TRIGGER trg_clinicalincident_immutable
  BEFORE UPDATE OR DELETE ON public."ClinicalIncident"
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_append_only_mutation();

-- Lifecycle guard preventing reopening REVOKED SharedHealthRecordGrant
CREATE OR REPLACE FUNCTION public.enforce_share_grant_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD."status" = 'REVOKED' AND NEW."status" <> 'REVOKED' THEN
    RAISE EXCEPTION 'ABORT: Revoked SharedHealthRecordGrant (%) cannot be reactivated.', OLD."id";
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_sharedrecordgrant_lifecycle
  BEFORE UPDATE ON public."SharedHealthRecordGrant"
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_share_grant_lifecycle();

-- Lifecycle guard preventing reopening CLOSED OrganReferralLog or decreasing version
CREATE OR REPLACE FUNCTION public.enforce_organ_referral_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."version" < OLD."version" THEN
    RAISE EXCEPTION 'ABORT: OrganReferralLog version cannot decrease (% -> %).', OLD."version", NEW."version";
  END IF;
  IF OLD."status" = 'CLOSED' AND NEW."status" <> 'CLOSED' THEN
    RAISE EXCEPTION 'ABORT: Closed OrganReferralLog (%) cannot be reopened.', OLD."id";
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_organreferrallog_lifecycle
  BEFORE UPDATE ON public."OrganReferralLog"
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_organ_referral_lifecycle();

-- Conditional least-privilege grants
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON TABLE public."RuralClinicReferral", public."SharedHealthRecordGrant", public."VoluntaryBloodDonor", public."OrganReferralLog" TO "hims_app"';
    EXECUTE 'GRANT SELECT, INSERT ON TABLE public."ClinicalIncident" TO "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON TABLE public."RuralClinicReferral", public."ClinicalIncident", public."SharedHealthRecordGrant", public."VoluntaryBloodDonor", public."OrganReferralLog" FROM "hims_audit_reader"';
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.enforce_share_grant_lifecycle() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.enforce_organ_referral_lifecycle() FROM PUBLIC;
