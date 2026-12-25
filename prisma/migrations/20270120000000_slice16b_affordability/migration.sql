-- Slice 16B-1: Treatment Cost Estimator & Assistance Applications (integer paise only).
--
-- Security & Integrity Invariants:
--  1. Both tables enforce ENABLE + FORCE ROW LEVEL SECURITY failing closed without tenant GUCs.
--  2. TreatmentCostEstimate enforces non-negative integer-paise sums matching subtotal + GST = total.
--  3. AssistanceApplication strictly separates estimated, requested, approved, and disbursed paise:
--     disbursedPaise <= approvedPaise <= requestedPaise.
--  4. Official scheme verification states require a non-empty external reference (>= 5 chars).
--  5. hims_app holds SELECT, INSERT, UPDATE only (no DELETE). hims_audit_reader holds ZERO grants.

CREATE TYPE "SchemeVerificationStatus" AS ENUM (
  'EXTERNAL_VERIFICATION_REQUIRED',
  'OFFICIAL_VERIFIED_EXTERNAL',
  'OFFICIAL_REJECTED_EXTERNAL',
  'NOT_APPLICABLE'
);
CREATE TYPE "AssistanceStatus" AS ENUM (
  'DRAFT',
  'SUBMITTED',
  'UNDER_SOCIAL_REVIEW',
  'EXTERNAL_VERIFICATION_PENDING',
  'APPROVED',
  'PARTIALLY_DISBURSED',
  'DISBURSED',
  'REJECTED'
);

CREATE TABLE public."TreatmentCostEstimate" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "estimateNumber" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "tariffAssumptionVersion" TEXT NOT NULL,
  "tariffSourceNote" TEXT NOT NULL,
  "lineItemsJson" JSONB NOT NULL,
  "estimatedSubtotalPaise" INTEGER NOT NULL,
  "estimatedGstPaise" INTEGER NOT NULL,
  "estimatedTotalPaise" INTEGER NOT NULL,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "TreatmentCostEstimate_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CostEst_money_bounds" CHECK (
    "estimatedSubtotalPaise" >= 0
    AND "estimatedGstPaise" >= 0
    AND "estimatedTotalPaise" = "estimatedSubtotalPaise" + "estimatedGstPaise"
  ),
  CONSTRAINT "TreatmentCostEstimate_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "TreatmentCostEstimate_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES public."Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "TreatmentCostEstimate_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES public."Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "TreatmentCostEstimate_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES public."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "CostEst_org_fac_num_key" ON public."TreatmentCostEstimate"("organizationId", "facilityId", "estimateNumber");
CREATE INDEX "CostEst_org_fac_pat_dt_idx" ON public."TreatmentCostEstimate"("organizationId", "facilityId", "patientId", "createdAt");

CREATE TABLE public."AssistanceApplication" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "applicationNumber" TEXT NOT NULL,
  "schemeName" TEXT NOT NULL,
  "schemeVerificationStatus" "SchemeVerificationStatus" NOT NULL DEFAULT 'EXTERNAL_VERIFICATION_REQUIRED',
  "screeningSource" TEXT NOT NULL,
  "screeningTimestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "schemeVerifiedByExternalRef" TEXT,
  "status" "AssistanceStatus" NOT NULL DEFAULT 'DRAFT',
  "estimatedPaise" INTEGER NOT NULL DEFAULT 0,
  "requestedPaise" INTEGER NOT NULL,
  "approvedPaise" INTEGER NOT NULL DEFAULT 0,
  "disbursedPaise" INTEGER NOT NULL DEFAULT 0,
  "version" INTEGER NOT NULL DEFAULT 1,
  "reviewNotes" TEXT,
  "createdById" TEXT NOT NULL,
  "reviewedById" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "AssistanceApplication_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Assist_money_bounds" CHECK (
    "estimatedPaise" >= 0
    AND "requestedPaise" >= 0
    AND "approvedPaise" >= 0
    AND "disbursedPaise" >= 0
    AND "approvedPaise" <= "requestedPaise"
    AND "disbursedPaise" <= "approvedPaise"
  ),
  CONSTRAINT "Assist_version_pos" CHECK ("version" >= 1),
  CONSTRAINT "Assist_official_ref_gate" CHECK (
    "schemeVerificationStatus" NOT IN ('OFFICIAL_VERIFIED_EXTERNAL', 'OFFICIAL_REJECTED_EXTERNAL')
    OR (
      "schemeVerifiedByExternalRef" IS NOT NULL
      AND char_length(btrim("schemeVerifiedByExternalRef")) >= 5
    )
  ),
  CONSTRAINT "AssistanceApplication_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AssistanceApplication_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES public."Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AssistanceApplication_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES public."Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AssistanceApplication_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES public."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AssistanceApplication_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES public."User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "AssistApp_org_fac_num_key" ON public."AssistanceApplication"("organizationId", "facilityId", "applicationNumber");
CREATE INDEX "AssistApp_org_fac_stat_idx" ON public."AssistanceApplication"("organizationId", "facilityId", "status", "createdAt");

-- Enable + FORCE RLS with fail-closed tenant policies
DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY['TreatmentCostEstimate', 'AssistanceApplication'] LOOP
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

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON TABLE public."TreatmentCostEstimate", public."AssistanceApplication" TO "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON TABLE public."TreatmentCostEstimate", public."AssistanceApplication" FROM "hims_audit_reader"';
  END IF;
END $$;
