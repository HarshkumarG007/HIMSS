-- Slice 9: Telemedicine Consult Prep (Zero-Cost BYO-Video / TPG 2020 Checklist)
CREATE TYPE "TeleconsultStatus" AS ENUM ('SCHEDULED', 'CONSENTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');

CREATE TABLE "TeleconsultSession" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "doctorId" TEXT NOT NULL,
  "status" "TeleconsultStatus" NOT NULL DEFAULT 'SCHEDULED',
  "meetingUrl" TEXT,
  "patientConsentGiven" BOOLEAN NOT NULL DEFAULT false,
  "identityVerified" BOOLEAN NOT NULL DEFAULT false,
  "guidelinesChecked" BOOLEAN NOT NULL DEFAULT false,
  "notes" TEXT,
  "startedAt" TIMESTAMP(3),
  "endedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TeleconsultSession_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TeleCons_https_only" CHECK ("meetingUrl" IS NULL OR "meetingUrl" ~ '^https://'),
  CONSTRAINT "TeleCons_start_requires_consent" CHECK ("status" NOT IN ('IN_PROGRESS', 'COMPLETED') OR ("patientConsentGiven" AND "identityVerified" AND "guidelinesChecked")),
  CONSTRAINT "TeleconsultSession_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "TeleconsultSession_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "TeleconsultSession_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "TeleconsultSession_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "Doctor"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "TeleCons_org_fac_stat_idx" ON "TeleconsultSession"("organizationId", "facilityId", "status", "createdAt");

ALTER TABLE public."TeleconsultSession" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."TeleconsultSession" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_iso_teleconsultsession ON public."TeleconsultSession"
  FOR ALL
  USING ("organizationId" = NULLIF(current_setting('app.current_org_id', true), '') AND "facilityId" = NULLIF(current_setting('app.current_facility_id', true), ''))
  WITH CHECK ("organizationId" = NULLIF(current_setting('app.current_org_id', true), '') AND "facilityId" = NULLIF(current_setting('app.current_facility_id', true), ''));
REVOKE ALL ON TABLE public."TeleconsultSession" FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON TABLE public."TeleconsultSession" TO "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON TABLE public."TeleconsultSession" FROM "hims_audit_reader"';
  END IF;
END $$;
