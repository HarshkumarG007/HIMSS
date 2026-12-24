-- Phase 19 — Nutrition & Dietetics (Additive Migration #34, ADR-032)
-- Append-only DietaryAssessment, versioned CarePlan, and CarePlanItem with
-- prevent_append_only_mutation() triggers + fail-closed tenant FORCE RLS.

CREATE TYPE "CarePlanReviewStatus" AS ENUM (
  'DRAFT',
  'PENDING_PHYSICIAN_REVIEW',
  'APPROVED',
  'CHANGES_REQUESTED',
  'SUPERSEDED'
);

CREATE TABLE "DietaryAssessment" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "authorUserId" TEXT NOT NULL,
  "dietaryPattern" TEXT NOT NULL,
  "foodAllergens" JSONB NOT NULL,
  "restrictions" JSONB NOT NULL,
  "notes" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "DietaryAssessment_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "DietAssess_org_fac_pat_idx"
  ON "DietaryAssessment"("organizationId", "facilityId", "patientId");

ALTER TABLE "DietaryAssessment"
  ADD CONSTRAINT "DietaryAssessment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "DietaryAssessment_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "DietaryAssessment_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "DietaryAssessment_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "CarePlan" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "serviceCategory" "CareServiceCategory" NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "supersedesPlanId" TEXT,
  "authorUserId" TEXT NOT NULL,
  "authorCredentialId" TEXT,
  "title" TEXT NOT NULL,
  "summary" TEXT NOT NULL,
  "reviewStatus" "CarePlanReviewStatus" NOT NULL DEFAULT 'DRAFT',
  "requiresPhysReview" BOOLEAN NOT NULL DEFAULT false,
  "foodConflictAcked" BOOLEAN NOT NULL DEFAULT false,
  "foodConflictReason" TEXT,
  "foodConflictDetails" JSONB,
  "conflictFlags" JSONB,
  "effectiveAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "patientAckAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "CarePlan_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CarePlan_version_pos" CHECK ("version" >= 1),
  CONSTRAINT "CarePlan_food_ack_reason" CHECK (
    "foodConflictAcked" = false OR ("foodConflictReason" IS NOT NULL AND length(btrim("foodConflictReason")) >= 5)
  )
);

CREATE INDEX "CarePlan_org_fac_pat_cat_idx"
  ON "CarePlan"("organizationId", "facilityId", "patientId", "serviceCategory");

ALTER TABLE "CarePlan"
  ADD CONSTRAINT "CarePlan_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "CarePlan_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "CarePlan_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "CarePlan_supersedesPlanId_fkey" FOREIGN KEY ("supersedesPlanId") REFERENCES "CarePlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "CarePlan_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "CarePlan_authorCredentialId_fkey" FOREIGN KEY ("authorCredentialId") REFERENCES "PractitionerCredential"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "CarePlanItem" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "carePlanId" TEXT NOT NULL,
  "itemType" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "guidance" TEXT NOT NULL,
  "frequency" TEXT,
  "duration" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "CarePlanItem_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CarePlanItem_org_fac_plan_idx"
  ON "CarePlanItem"("organizationId", "facilityId", "carePlanId");

ALTER TABLE "CarePlanItem"
  ADD CONSTRAINT "CarePlanItem_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "CarePlanItem_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "CarePlanItem_carePlanId_fkey" FOREIGN KEY ("carePlanId") REFERENCES "CarePlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY['DietaryAssessment', 'CarePlan', 'CarePlanItem'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL USING ("organizationId" = NULLIF(current_setting(''app.current_org_id'', true), '''') AND "facilityId" = NULLIF(current_setting(''app.current_facility_id'', true), '''')) WITH CHECK ("organizationId" = NULLIF(current_setting(''app.current_org_id'', true), '''') AND "facilityId" = NULLIF(current_setting(''app.current_facility_id'', true), ''''))',
      'tenant_iso_' || lower(v_tbl),
      v_tbl
    );
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.prevent_append_only_mutation()',
      'trg_' || lower(v_tbl) || '_immutable',
      v_tbl
    );
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', v_tbl);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
      EXECUTE format('GRANT SELECT, INSERT ON TABLE public.%I TO "hims_app"', v_tbl);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM "hims_audit_reader"', v_tbl);
    END IF;
  END LOOP;
END $$;
