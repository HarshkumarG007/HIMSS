-- Slice 15: Human-in-the-Loop Local AI Draft Reviews, Follow-Up Reminders,
-- and Local ABDM/DPDP Consent Artefact Ledger (zero external LLM/NHA calls).
--
-- Security & Integrity Invariants:
--  1. All 3 tables enforce ENABLE + FORCE ROW LEVEL SECURITY failing closed without tenant GUCs.
--  2. AiDraftReview requires reviewer + timestamp + >=5-char clinician note for any non-pending decision.
--  3. AbdmConsentRecord enforces mentalHealthExcluded = true and validUntil > validFrom at DB level.
--  4. hims_app holds SELECT, INSERT, UPDATE only (no DELETE).
--  5. hims_audit_reader holds ZERO grants on all 3 new tables.

CREATE TYPE "AiEngineKind" AS ENUM (
  'SOAP_DRAFT',
  'CODE_ASSIST',
  'HANDOUT_TRANSLATE',
  'SAFETY_BRIEF',
  'EARLY_WARNING',
  'OPS_FORECAST',
  'NL_OPS_QUERY'
);
CREATE TYPE "AiProviderMode" AS ENUM ('DETERMINISTIC_LOCAL', 'OLLAMA_LOCAL');
CREATE TYPE "AiDraftReviewStatus" AS ENUM ('PENDING_REVIEW', 'ACCEPTED_EDITED', 'REJECTED');
CREATE TYPE "FollowUpCategory" AS ENUM ('OPD_REVIEW', 'VACCINE_DUE', 'CHRONIC_CARE', 'LAB_REPEAT', 'POST_DISCHARGE');
CREATE TYPE "FollowUpStatus" AS ENUM ('DUE', 'REMINDED_DEMO_NOOP', 'BOOKED', 'COMPLETED', 'CANCELLED');
CREATE TYPE "AbdmConsentStatus" AS ENUM ('GRANTED', 'REVOKED', 'EXPIRED');

CREATE TABLE "AiDraftReview" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT,
  "engineKind" "AiEngineKind" NOT NULL,
  "providerMode" "AiProviderMode" NOT NULL DEFAULT 'DETERMINISTIC_LOCAL',
  "modelLabel" TEXT NOT NULL,
  "inputSha256" VARCHAR(64) NOT NULL,
  "redactionCount" INTEGER NOT NULL DEFAULT 0,
  "redactionSummary" JSONB NOT NULL,
  "draftJson" JSONB NOT NULL,
  "citationsJson" JSONB NOT NULL,
  "confidenceBand" TEXT NOT NULL,
  "reviewStatus" "AiDraftReviewStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
  "clinicianNote" TEXT,
  "requestedById" TEXT NOT NULL,
  "reviewedById" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "AiDraftReview_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AiDraft_redaction_nonneg" CHECK ("redactionCount" >= 0),
  CONSTRAINT "AiDraft_review_gate" CHECK (
    "reviewStatus" = 'PENDING_REVIEW'
    OR (
      "reviewedById" IS NOT NULL
      AND "reviewedAt" IS NOT NULL
      AND "clinicianNote" IS NOT NULL
      AND char_length(btrim("clinicianNote")) >= 5
    )
  ),
  CONSTRAINT "AiDraftReview_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AiDraftReview_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AiDraftReview_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "AiDraftReview_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AiDraftReview_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "AiDraft_org_fac_stat_idx" ON "AiDraftReview"("organizationId", "facilityId", "reviewStatus", "createdAt");
CREATE INDEX "AiDraft_org_fac_eng_idx" ON "AiDraftReview"("organizationId", "facilityId", "engineKind", "createdAt");

CREATE TABLE "FollowUpReminder" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "category" "FollowUpCategory" NOT NULL,
  "title" TEXT NOT NULL,
  "dueDate" TIMESTAMP(3) NOT NULL,
  "status" "FollowUpStatus" NOT NULL DEFAULT 'DUE',
  "notes" TEXT,
  "lastChannel" TEXT,
  "remindedAt" TIMESTAMP(3),
  "createdById" TEXT NOT NULL,
  "resolvedById" TEXT,
  "resolvedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "FollowUpReminder_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "FollowUpReminder_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "FollowUpReminder_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "FollowUpReminder_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "FollowUpReminder_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "FollowUpReminder_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "FollowUp_org_fac_stat_due_idx" ON "FollowUpReminder"("organizationId", "facilityId", "status", "dueDate");
CREATE INDEX "FollowUp_org_fac_pat_due_idx" ON "FollowUpReminder"("organizationId", "facilityId", "patientId", "dueDate");

CREATE TABLE "AbdmConsentRecord" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "artefactRef" TEXT NOT NULL,
  "purposeCode" TEXT NOT NULL,
  "hiTypes" JSONB NOT NULL,
  "mentalHealthExcluded" BOOLEAN NOT NULL DEFAULT true,
  "status" "AbdmConsentStatus" NOT NULL DEFAULT 'GRANTED',
  "validFrom" TIMESTAMP(3) NOT NULL,
  "validUntil" TIMESTAMP(3) NOT NULL,
  "revokedReason" TEXT,
  "revokedAt" TIMESTAMP(3),
  "recordedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "AbdmConsentRecord_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AbdmConsent_mh_excluded" CHECK ("mentalHealthExcluded" = true),
  CONSTRAINT "AbdmConsent_date_order" CHECK ("validUntil" > "validFrom"),
  CONSTRAINT "AbdmConsentRecord_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AbdmConsentRecord_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AbdmConsentRecord_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AbdmConsentRecord_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "AbdmConsent_org_fac_ref_key" ON "AbdmConsentRecord"("organizationId", "facilityId", "artefactRef");
CREATE INDEX "AbdmConsent_org_fac_pat_stat_idx" ON "AbdmConsentRecord"("organizationId", "facilityId", "patientId", "status");

-- Enable + FORCE RLS with fail-closed tenant policies
DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'AiDraftReview',
    'FollowUpReminder',
    'AbdmConsentRecord'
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
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON TABLE public."AiDraftReview", public."FollowUpReminder", public."AbdmConsentRecord" TO "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON TABLE public."AiDraftReview", public."FollowUpReminder", public."AbdmConsentRecord" FROM "hims_audit_reader"';
  END IF;
END $$;
