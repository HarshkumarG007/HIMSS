-- Phase 20 — Yoga, Naturopathy, Fitness & Physiotherapy + Group Sessions (Additive Migration #35)

CREATE TYPE "GroupSessionStatus" AS ENUM ('SCHEDULED', 'LOCKED', 'COMPLETED', 'CANCELLED');

CREATE TABLE "PhysioYogaAssessment" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "serviceCategory" "CareServiceCategory" NOT NULL,
  "authorUserId" TEXT NOT NULL,
  "conditionFlags" JSONB NOT NULL,
  "proposedInterventions" JSONB NOT NULL,
  "functionalNotes" TEXT NOT NULL,
  "contraindicationAcked" BOOLEAN NOT NULL DEFAULT false,
  "contraindicationReason" TEXT,
  "contraindicationDetails" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "PhysioYogaAssessment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PhysioYoga_contra_ack_reason" CHECK (
    "contraindicationAcked" = false OR ("contraindicationReason" IS NOT NULL AND length(btrim("contraindicationReason")) >= 5)
  )
);

CREATE INDEX "PhysioYoga_org_fac_pat_idx"
  ON "PhysioYogaAssessment"("organizationId", "facilityId", "patientId");

ALTER TABLE "PhysioYogaAssessment"
  ADD CONSTRAINT "PhysioYogaAssessment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "PhysioYogaAssessment_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "PhysioYogaAssessment_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "PhysioYogaAssessment_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "GroupSession" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "serviceCategory" "CareServiceCategory" NOT NULL,
  "doctorId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "scheduledAt" TIMESTAMP(3) NOT NULL,
  "maxAttendees" INTEGER NOT NULL DEFAULT 12,
  "status" "GroupSessionStatus" NOT NULL DEFAULT 'SCHEDULED',
  "rosterLockedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "GroupSession_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "GroupSess_max_pos" CHECK ("maxAttendees" >= 1 AND "maxAttendees" <= 100)
);

CREATE INDEX "GroupSess_org_fac_sched_idx"
  ON "GroupSession"("organizationId", "facilityId", "scheduledAt");

ALTER TABLE "GroupSession"
  ADD CONSTRAINT "GroupSession_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "GroupSession_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "GroupSession_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "Doctor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "GroupSessionAttendee" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "groupSessionId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "accessCodeHash" VARCHAR(64) NOT NULL,
  "checkedInAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "GroupSessionAttendee_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "GroupAtt_hash_hex" CHECK ("accessCodeHash" ~ '^[0-9a-f]{64}$')
);

CREATE UNIQUE INDEX "GroupAtt_hash_key" ON "GroupSessionAttendee"("accessCodeHash");
CREATE UNIQUE INDEX "GroupAtt_sess_pat_key" ON "GroupSessionAttendee"("groupSessionId", "patientId");
CREATE INDEX "GroupAtt_org_fac_sess_idx" ON "GroupSessionAttendee"("organizationId", "facilityId", "groupSessionId");

ALTER TABLE "GroupSessionAttendee"
  ADD CONSTRAINT "GroupSessionAttendee_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "GroupSessionAttendee_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "GroupSessionAttendee_groupSessionId_fkey" FOREIGN KEY ("groupSessionId") REFERENCES "GroupSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "GroupSessionAttendee_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Append-only PhysioYogaAssessment
ALTER TABLE public."PhysioYogaAssessment" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."PhysioYogaAssessment" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_iso_physioyogaassessment" ON public."PhysioYogaAssessment"
  FOR ALL
  USING ("organizationId" = NULLIF(current_setting('app.current_org_id', true), '') AND "facilityId" = NULLIF(current_setting('app.current_facility_id', true), ''))
  WITH CHECK ("organizationId" = NULLIF(current_setting('app.current_org_id', true), '') AND "facilityId" = NULLIF(current_setting('app.current_facility_id', true), ''));
CREATE TRIGGER "trg_physioyogaassessment_immutable"
  BEFORE UPDATE OR DELETE ON public."PhysioYogaAssessment"
  FOR EACH ROW EXECUTE FUNCTION public.prevent_append_only_mutation();
REVOKE ALL ON TABLE public."PhysioYogaAssessment" FROM PUBLIC;

-- Operational GroupSession & GroupSessionAttendee
DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY['GroupSession', 'GroupSessionAttendee'] LOOP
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
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT SELECT, INSERT ON TABLE public."PhysioYogaAssessment" TO "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON TABLE public."PhysioYogaAssessment" FROM "hims_audit_reader"';
  END IF;
END $$;
