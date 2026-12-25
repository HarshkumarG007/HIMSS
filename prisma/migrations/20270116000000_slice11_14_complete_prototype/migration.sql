-- Slices 11-14: ICU Flowsheets, Immunizations, Notifiable Surveillance,
-- Scoped Field Draft Offline Sync, DPDP Data Principal Requests,
-- Dual-Approval Break-Glass Requests, and Interoperability Outbox Queue.
--
-- Security & Integrity Invariants:
--  1. All 7 tables enforce ENABLE + FORCE ROW LEVEL SECURITY failing closed without tenant GUCs.
--  2. IcuFlowsheetEntry and ImmunizationRecord are strictly append-only (triggers + SELECT/INSERT only).
--  3. BreakGlassRequest enforces requester <> approver at the database level (dual approval).
--  4. DataPrincipalRequest enforces >=10 char reason on mandatory medical-retention overrides.
--  5. hims_audit_reader holds ZERO grants on all 7 new tables.

CREATE TYPE "SurveillanceStatus" AS ENUM ('DRAFT', 'NOTIFIED', 'CLOSED');
CREATE TYPE "FieldDraftKind" AS ENUM ('INTAKE_NOTE', 'VITALS_DRAFT');
CREATE TYPE "FieldDraftStatus" AS ENUM ('SYNCED', 'CONFLICT', 'RESOLVED_MERGED', 'RESOLVED_DISCARDED');
CREATE TYPE "DpdpRequestType" AS ENUM ('ACCESS', 'CORRECTION', 'ERASURE', 'NOMINATION');
CREATE TYPE "DpdpRequestStatus" AS ENUM ('OPEN', 'IN_REVIEW', 'COMPLETED', 'REJECTED_RETENTION_LAW');
CREATE TYPE "BreakGlassStatus" AS ENUM ('PENDING_SECOND_APPROVAL', 'APPROVED', 'REJECTED', 'EXPIRED');
CREATE TYPE "OutboxEventStatus" AS ENUM ('PENDING', 'SENT', 'FAILED', 'DEAD_LETTER', 'DEMO_NOOP');

CREATE TABLE "IcuFlowsheetEntry" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "admissionId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "heartRateBpm" INTEGER,
  "systolicMmHg" INTEGER,
  "diastolicMmHg" INTEGER,
  "spo2Pct" INTEGER,
  "respRatePerMin" INTEGER,
  "tempCelsiusTenths" INTEGER,
  "gcsScore" INTEGER,
  "urineOutputMl" INTEGER,
  "intakeMl" INTEGER,
  "ventilatorMode" TEXT,
  "alertLevel" TEXT NOT NULL DEFAULT 'NORMAL',
  "notes" TEXT,
  "recordedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "IcuFlowsheetEntry_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "IcuFlow_gcs_bounds" CHECK ("gcsScore" IS NULL OR ("gcsScore" >= 3 AND "gcsScore" <= 15)),
  CONSTRAINT "IcuFlow_spo2_bounds" CHECK ("spo2Pct" IS NULL OR ("spo2Pct" >= 0 AND "spo2Pct" <= 100)),
  CONSTRAINT "IcuFlow_io_nonneg" CHECK (("urineOutputMl" IS NULL OR "urineOutputMl" >= 0) AND ("intakeMl" IS NULL OR "intakeMl" >= 0)),
  CONSTRAINT "IcuFlowsheetEntry_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "IcuFlowsheetEntry_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "IcuFlowsheetEntry_admissionId_fkey" FOREIGN KEY ("admissionId") REFERENCES "Admission"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "IcuFlowsheetEntry_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "IcuFlowsheetEntry_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "IcuFlow_org_fac_adm_dt_idx" ON "IcuFlowsheetEntry"("organizationId", "facilityId", "admissionId", "recordedAt");

CREATE TABLE "ImmunizationRecord" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "vaccineName" TEXT NOT NULL,
  "cvxCode" TEXT,
  "doseNumber" INTEGER NOT NULL DEFAULT 1,
  "lotNumber" TEXT NOT NULL,
  "route" TEXT NOT NULL DEFAULT 'IM',
  "site" TEXT NOT NULL DEFAULT 'Left Deltoid',
  "administeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "nextDueDate" TIMESTAMP(3),
  "adverseReaction" TEXT,
  "administeredById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "ImmunizationRecord_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Immun_dose_pos" CHECK ("doseNumber" >= 1),
  CONSTRAINT "ImmunizationRecord_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ImmunizationRecord_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ImmunizationRecord_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ImmunizationRecord_administeredById_fkey" FOREIGN KEY ("administeredById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "Immun_org_fac_pat_dt_idx" ON "ImmunizationRecord"("organizationId", "facilityId", "patientId", "administeredAt");

CREATE TABLE "NotifiableDiseaseCase" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "syndromeCode" TEXT NOT NULL,
  "diseaseLabel" TEXT NOT NULL,
  "classification" TEXT NOT NULL DEFAULT 'PROVISIONAL',
  "onsetDate" TIMESTAMP(3) NOT NULL,
  "status" "SurveillanceStatus" NOT NULL DEFAULT 'DRAFT',
  "notes" TEXT,
  "reportedById" TEXT NOT NULL,
  "notifiedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "NotifiableDiseaseCase_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "NotifiableDiseaseCase_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "NotifiableDiseaseCase_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "NotifiableDiseaseCase_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "NotifiableDiseaseCase_reportedById_fkey" FOREIGN KEY ("reportedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "NotifCase_org_fac_stat_idx" ON "NotifiableDiseaseCase"("organizationId", "facilityId", "status", "onsetDate");

CREATE TABLE "FieldDraftSubmission" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "clientDraftId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "kind" "FieldDraftKind" NOT NULL,
  "baseVersion" INTEGER NOT NULL DEFAULT 1,
  "payloadJson" JSONB NOT NULL,
  "payloadSha256" VARCHAR(64) NOT NULL,
  "status" "FieldDraftStatus" NOT NULL DEFAULT 'SYNCED',
  "conflictReason" TEXT,
  "resolutionNote" TEXT,
  "submittedById" TEXT NOT NULL,
  "resolvedById" TEXT,
  "resolvedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "FieldDraftSubmission_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "FieldDraft_ver_pos" CHECK ("baseVersion" >= 1),
  CONSTRAINT "FieldDraftSubmission_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "FieldDraftSubmission_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "FieldDraftSubmission_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "FieldDraftSubmission_submittedById_fkey" FOREIGN KEY ("submittedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "FieldDraftSubmission_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "FieldDraft_org_fac_cid_key" ON "FieldDraftSubmission"("organizationId", "facilityId", "clientDraftId");
CREATE INDEX "FieldDraft_org_fac_stat_idx" ON "FieldDraftSubmission"("organizationId", "facilityId", "status", "createdAt");

CREATE TABLE "DataPrincipalRequest" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "requestNumber" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "requestType" "DpdpRequestType" NOT NULL,
  "status" "DpdpRequestStatus" NOT NULL DEFAULT 'OPEN',
  "summary" TEXT NOT NULL,
  "retentionOverride" BOOLEAN NOT NULL DEFAULT false,
  "retentionReason" TEXT,
  "resolutionSummary" TEXT,
  "processedById" TEXT,
  "dueAt" TIMESTAMP(3) NOT NULL,
  "completedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "DataPrincipalRequest_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DpdpReq_retention_reason" CHECK (NOT "retentionOverride" OR ("retentionReason" IS NOT NULL AND char_length(btrim("retentionReason")) >= 10)),
  CONSTRAINT "DataPrincipalRequest_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DataPrincipalRequest_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DataPrincipalRequest_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "DataPrincipalRequest_processedById_fkey" FOREIGN KEY ("processedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "DpdpReq_org_fac_num_key" ON "DataPrincipalRequest"("organizationId", "facilityId", "requestNumber");
CREATE INDEX "DpdpReq_org_fac_stat_idx" ON "DataPrincipalRequest"("organizationId", "facilityId", "status", "dueAt");

CREATE TABLE "BreakGlassRequest" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "scope" TEXT NOT NULL DEFAULT 'MENTAL_HEALTH_EMERGENCY',
  "justification" TEXT NOT NULL,
  "status" "BreakGlassStatus" NOT NULL DEFAULT 'PENDING_SECOND_APPROVAL',
  "requestedById" TEXT NOT NULL,
  "approvedById" TEXT,
  "decisionNote" TEXT,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "decidedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "BreakGlassRequest_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BreakGlass_dual_approver" CHECK ("status" <> 'APPROVED' OR ("approvedById" IS NOT NULL AND "approvedById" <> "requestedById")),
  CONSTRAINT "BreakGlassRequest_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "BreakGlassRequest_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "BreakGlassRequest_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "BreakGlassRequest_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "BreakGlassRequest_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "BreakGlass_org_fac_stat_idx" ON "BreakGlassRequest"("organizationId", "facilityId", "status", "createdAt");

CREATE TABLE "IntegrationOutboxEvent" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "adapter" TEXT NOT NULL,
  "eventType" TEXT NOT NULL,
  "entityType" TEXT NOT NULL,
  "entityId" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "payloadJson" JSONB NOT NULL,
  "status" "OutboxEventStatus" NOT NULL DEFAULT 'PENDING',
  "retryCount" INTEGER NOT NULL DEFAULT 0,
  "maxRetries" INTEGER NOT NULL DEFAULT 5,
  "lastError" TEXT,
  "nextRetryAt" TIMESTAMP(3),
  "processedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "IntegrationOutboxEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Outbox_retry_nonneg" CHECK ("retryCount" >= 0 AND "maxRetries" >= 1),
  CONSTRAINT "IntegrationOutboxEvent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "IntegrationOutboxEvent_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "Outbox_org_fac_idem_key" ON "IntegrationOutboxEvent"("organizationId", "facilityId", "idempotencyKey");
CREATE INDEX "Outbox_org_fac_stat_idx" ON "IntegrationOutboxEvent"("organizationId", "facilityId", "status", "nextRetryAt");

-- Enable + FORCE RLS with fail-closed tenant policies
DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'IcuFlowsheetEntry',
    'ImmunizationRecord',
    'NotifiableDiseaseCase',
    'FieldDraftSubmission',
    'DataPrincipalRequest',
    'BreakGlassRequest',
    'IntegrationOutboxEvent'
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

-- Strict append-only triggers on IcuFlowsheetEntry and ImmunizationRecord
CREATE TRIGGER trg_icuflowsheet_immutable
  BEFORE UPDATE OR DELETE ON public."IcuFlowsheetEntry"
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_append_only_mutation();

CREATE TRIGGER trg_immunizationrecord_immutable
  BEFORE UPDATE OR DELETE ON public."ImmunizationRecord"
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_append_only_mutation();

-- Conditional least-privilege grants
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON TABLE public."NotifiableDiseaseCase", public."FieldDraftSubmission", public."DataPrincipalRequest", public."BreakGlassRequest", public."IntegrationOutboxEvent" TO "hims_app"';
    EXECUTE 'GRANT SELECT, INSERT ON TABLE public."IcuFlowsheetEntry", public."ImmunizationRecord" TO "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON TABLE public."IcuFlowsheetEntry", public."ImmunizationRecord", public."NotifiableDiseaseCase", public."FieldDraftSubmission", public."DataPrincipalRequest", public."BreakGlassRequest", public."IntegrationOutboxEvent" FROM "hims_audit_reader"';
  END IF;
END $$;
