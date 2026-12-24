-- Phase 21 & 22 — Confidential Mental Health Records & Cross-Professional Care Plan Reviews
-- (Additive Migration #36, ADR-032)
-- CRITICAL (CH-16): MentalHealthNote carries RESTRICTIVE practitioner-scoped FORCE RLS:
--   assigned treating practitioner (app.current_doctor_id = "doctorId")
--   OR active, unrevoked, unexpired MentalHealthAccessGrant for app.current_user_id.
--   ZERO standing ADMIN SELECT over note bodies!

CREATE TYPE "CarePlanReviewDecision" AS ENUM ('APPROVED', 'CHANGES_REQUESTED', 'FLAGGED');

CREATE TABLE "MentalHealthAccessGrant" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "granteeUserId" TEXT NOT NULL,
  "grantedByUserId" TEXT NOT NULL,
  "justification" TEXT NOT NULL,
  "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "revokedByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "MentalHealthAccessGrant_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MhGrant_expiry_after_grant" CHECK ("expiresAt" > "grantedAt"),
  CONSTRAINT "MhGrant_just_len" CHECK (length(btrim("justification")) >= 10),
  CONSTRAINT "MhGrant_no_self_grant" CHECK ("granteeUserId" <> "grantedByUserId")
);

CREATE INDEX "MhGrant_org_fac_pat_usr_idx"
  ON "MentalHealthAccessGrant"("organizationId", "facilityId", "patientId", "granteeUserId");

ALTER TABLE "MentalHealthAccessGrant"
  ADD CONSTRAINT "MentalHealthAccessGrant_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "MentalHealthAccessGrant_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "MentalHealthAccessGrant_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "MentalHealthAccessGrant_granteeUserId_fkey" FOREIGN KEY ("granteeUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "MentalHealthAccessGrant_grantedByUserId_fkey" FOREIGN KEY ("grantedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "MentalHealthAccessGrant_revokedByUserId_fkey" FOREIGN KEY ("revokedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "MentalHealthNote" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "doctorId" TEXT NOT NULL,
  "authorUserId" TEXT NOT NULL,
  "supersedesNoteId" TEXT,
  "noteBody" TEXT NOT NULL,
  "contentSha256" VARCHAR(64) NOT NULL,
  "crisisFlag" BOOLEAN NOT NULL DEFAULT false,
  "escalationOutcome" TEXT,
  "escalatedToUserId" TEXT,
  "escalatedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "MentalHealthNote_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MhNote_sha_hex" CHECK ("contentSha256" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "MhNote_body_len" CHECK (length(btrim("noteBody")) >= 5),
  CONSTRAINT "MhNote_crisis_escalation" CHECK (
    "crisisFlag" = false OR (
      "escalationOutcome" IS NOT NULL
      AND length(btrim("escalationOutcome")) >= 5
      AND "escalatedToUserId" IS NOT NULL
      AND "escalatedAt" IS NOT NULL
    )
  )
);

CREATE INDEX "MhNote_org_fac_pat_idx"
  ON "MentalHealthNote"("organizationId", "facilityId", "patientId");

ALTER TABLE "MentalHealthNote"
  ADD CONSTRAINT "MentalHealthNote_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "MentalHealthNote_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "MentalHealthNote_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "MentalHealthNote_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "Doctor"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "MentalHealthNote_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "MentalHealthNote_escalatedToUserId_fkey" FOREIGN KEY ("escalatedToUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "MentalHealthNote_supersedesNoteId_fkey" FOREIGN KEY ("supersedesNoteId") REFERENCES "MentalHealthNote"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "WellnessAssessment" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "authorUserId" TEXT NOT NULL,
  "instrumentCode" TEXT NOT NULL,
  "instrumentVersion" TEXT NOT NULL,
  "language" TEXT NOT NULL DEFAULT 'EN',
  "totalScore" INTEGER NOT NULL,
  "screeningBand" TEXT NOT NULL,
  "disclaimer" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "WellnessAssessment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "WellAssess_score_nonneg" CHECK ("totalScore" >= 0 AND "totalScore" <= 200),
  CONSTRAINT "WellAssess_lang_valid" CHECK ("language" IN ('EN', 'HI'))
);

CREATE INDEX "WellAssess_org_fac_pat_idx"
  ON "WellnessAssessment"("organizationId", "facilityId", "patientId");

ALTER TABLE "WellnessAssessment"
  ADD CONSTRAINT "WellnessAssessment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "WellnessAssessment_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "WellnessAssessment_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "WellnessAssessment_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "CarePlanReview" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "carePlanId" TEXT NOT NULL,
  "reviewerUserId" TEXT NOT NULL,
  "decision" "CarePlanReviewDecision" NOT NULL,
  "conflictFlags" JSONB NOT NULL,
  "reviewNotes" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "CarePlanReview_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CarePlanRev_notes_len" CHECK (length(btrim("reviewNotes")) >= 5)
);

CREATE INDEX "CarePlanRev_org_fac_plan_idx"
  ON "CarePlanReview"("organizationId", "facilityId", "carePlanId");

ALTER TABLE "CarePlanReview"
  ADD CONSTRAINT "CarePlanReview_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "CarePlanReview_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "CarePlanReview_carePlanId_fkey" FOREIGN KEY ("carePlanId") REFERENCES "CarePlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "CarePlanReview_reviewerUserId_fkey" FOREIGN KEY ("reviewerUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant FORCE RLS on MentalHealthAccessGrant (operational + anti-self-grant DB guard)
ALTER TABLE public."MentalHealthAccessGrant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MentalHealthAccessGrant" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_iso_mhgrant_select" ON public."MentalHealthAccessGrant"
  FOR SELECT
  USING ("organizationId" = NULLIF(current_setting('app.current_org_id', true), '') AND "facilityId" = NULLIF(current_setting('app.current_facility_id', true), ''));
CREATE POLICY "tenant_iso_mhgrant_insert" ON public."MentalHealthAccessGrant"
  FOR INSERT
  WITH CHECK (
    "organizationId" = NULLIF(current_setting('app.current_org_id', true), '')
    AND "facilityId" = NULLIF(current_setting('app.current_facility_id', true), '')
    AND "grantedByUserId" = NULLIF(current_setting('app.current_user_id', true), '')
    AND "granteeUserId" <> "grantedByUserId"
  );
CREATE POLICY "tenant_iso_mhgrant_update" ON public."MentalHealthAccessGrant"
  FOR UPDATE
  USING ("organizationId" = NULLIF(current_setting('app.current_org_id', true), '') AND "facilityId" = NULLIF(current_setting('app.current_facility_id', true), ''))
  WITH CHECK (
    "organizationId" = NULLIF(current_setting('app.current_org_id', true), '')
    AND "facilityId" = NULLIF(current_setting('app.current_facility_id', true), '')
    AND ("revokedAt" IS NULL OR "revokedByUserId" = NULLIF(current_setting('app.current_user_id', true), ''))
  );

-- RESTRICTIVE practitioner-only FORCE RLS on MentalHealthNote (CH-16: NO standing ADMIN SELECT)
ALTER TABLE public."MentalHealthNote" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."MentalHealthNote" FORCE ROW LEVEL SECURITY;
CREATE POLICY "mh_note_select_treating_or_grant" ON public."MentalHealthNote"
  FOR SELECT
  USING (
    "organizationId" = NULLIF(current_setting('app.current_org_id', true), '')
    AND "facilityId" = NULLIF(current_setting('app.current_facility_id', true), '')
    AND (
      "doctorId" = NULLIF(current_setting('app.current_doctor_id', true), '')
      OR EXISTS (
        SELECT 1
        FROM public."MentalHealthAccessGrant" g
        WHERE g."organizationId" = "MentalHealthNote"."organizationId"
          AND g."facilityId" = "MentalHealthNote"."facilityId"
          AND g."patientId" = "MentalHealthNote"."patientId"
          AND g."granteeUserId" = NULLIF(current_setting('app.current_user_id', true), '')
          AND g."revokedAt" IS NULL
          AND g."expiresAt" > (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
      )
    )
  );
CREATE POLICY "mh_note_insert_treating_only" ON public."MentalHealthNote"
  FOR INSERT
  WITH CHECK (
    "organizationId" = NULLIF(current_setting('app.current_org_id', true), '')
    AND "facilityId" = NULLIF(current_setting('app.current_facility_id', true), '')
    AND "doctorId" = NULLIF(current_setting('app.current_doctor_id', true), '')
    AND "authorUserId" = NULLIF(current_setting('app.current_user_id', true), '')
  );
CREATE TRIGGER "trg_mentalhealthnote_immutable"
  BEFORE UPDATE OR DELETE ON public."MentalHealthNote"
  FOR EACH ROW EXECUTE FUNCTION public.prevent_append_only_mutation();

-- Tenant FORCE RLS + append-only triggers on WellnessAssessment & CarePlanReview
DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY['WellnessAssessment', 'CarePlanReview'] LOOP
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
  END LOOP;
  REVOKE ALL ON TABLE public."MentalHealthAccessGrant", public."MentalHealthNote" FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON TABLE public."MentalHealthAccessGrant" TO "hims_app"';
    EXECUTE 'GRANT SELECT, INSERT ON TABLE public."MentalHealthNote", public."WellnessAssessment", public."CarePlanReview" TO "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON TABLE public."MentalHealthAccessGrant", public."MentalHealthNote", public."WellnessAssessment", public."CarePlanReview" FROM "hims_audit_reader"';
  END IF;
END $$;
