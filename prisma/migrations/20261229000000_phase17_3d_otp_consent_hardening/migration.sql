-- Phase 17.3-D: DB-Backed OTP Challenge Binding, Notification Consent & Provider Delivery Tracking (Additive)
-- Zero destructive DDL; zero changes to historical v1/v2 audit logs or existing exports.

CREATE TYPE "OtpPurpose" AS ENUM ('GUEST_BOOKING', 'STAFF_MFA', 'PASSWORD_RESET');

ALTER TABLE "NotificationDelivery"
  ADD COLUMN IF NOT EXISTS "externalMessageId" TEXT,
  ADD COLUMN IF NOT EXISTS "dltTemplateId" TEXT,
  ADD COLUMN IF NOT EXISTS "reconciledAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "NotifDeliv_org_fac_ext_idx"
  ON "NotificationDelivery"("organizationId", "facilityId", "externalMessageId");

CREATE TABLE "OtpChallenge" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "phoneHash" VARCHAR(64) NOT NULL,
  "purpose" "OtpPurpose" NOT NULL,
  "subjectUserId" TEXT,
  "codeHash" VARCHAR(64) NOT NULL,
  "provider" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "maxAttempts" INTEGER NOT NULL DEFAULT 5,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "consumedAt" TIMESTAMP(3),
  "invalidatedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "OtpChallenge_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OtpChal_attempts_bounds" CHECK ("attempts" >= 0 AND "maxAttempts" BETWEEN 1 AND 10 AND "attempts" <= "maxAttempts"),
  CONSTRAINT "OtpChal_expiry_after_created" CHECK ("expiresAt" > "createdAt"),
  CONSTRAINT "OtpChal_hash_hex" CHECK ("phoneHash" ~ '^[0-9a-f]{64}$' AND "codeHash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "OtpChal_single_terminal" CHECK ("consumedAt" IS NULL OR "invalidatedAt" IS NULL)
);

CREATE INDEX "OtpChal_org_fac_phone_idx"
  ON "OtpChallenge"("organizationId", "facilityId", "phoneHash", "purpose", "expiresAt");

ALTER TABLE "OtpChallenge"
  ADD CONSTRAINT "OtpChallenge_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "OtpChallenge_facilityId_fkey"
    FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "OtpChallenge_subjectUserId_fkey"
    FOREIGN KEY ("subjectUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "OtpChallenge" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OtpChallenge" FORCE ROW LEVEL SECURITY;

CREATE POLICY "tenant_isolation_otpchallenge"
  ON "OtpChallenge"
  FOR ALL
  USING (
    "organizationId" = NULLIF(current_setting('app.current_org_id', true), '')
    AND "facilityId" = NULLIF(current_setting('app.current_facility_id', true), '')
  )
  WITH CHECK (
    "organizationId" = NULLIF(current_setting('app.current_org_id', true), '')
    AND "facilityId" = NULLIF(current_setting('app.current_facility_id', true), '')
  );

CREATE TABLE "NotificationConsent" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "phoneHash" VARCHAR(64) NOT NULL,
  "channel" TEXT NOT NULL,
  "optedIn" BOOLEAN NOT NULL DEFAULT false,
  "consentSource" TEXT NOT NULL,
  "dltTemplateId" TEXT,
  "optedInAt" TIMESTAMP(3),
  "optedOutAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "NotificationConsent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "NotifConsent_channel_valid" CHECK ("channel" IN ('SMS', 'WHATSAPP', 'IN_APP')),
  CONSTRAINT "NotifConsent_hash_hex" CHECK ("phoneHash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "NotifConsent_state_timestamps" CHECK (
    ("optedIn" = true AND "optedInAt" IS NOT NULL)
    OR ("optedIn" = false AND "optedOutAt" IS NOT NULL)
  )
);

CREATE UNIQUE INDEX "NotifConsent_fac_phone_ch_key"
  ON "NotificationConsent"("facilityId", "phoneHash", "channel");

CREATE INDEX "NotifConsent_org_fac_ch_idx"
  ON "NotificationConsent"("organizationId", "facilityId", "channel", "optedIn");

ALTER TABLE "NotificationConsent"
  ADD CONSTRAINT "NotificationConsent_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "NotificationConsent_facilityId_fkey"
    FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "NotificationConsent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "NotificationConsent" FORCE ROW LEVEL SECURITY;

CREATE POLICY "tenant_isolation_notificationconsent"
  ON "NotificationConsent"
  FOR ALL
  USING (
    "organizationId" = NULLIF(current_setting('app.current_org_id', true), '')
    AND "facilityId" = NULLIF(current_setting('app.current_facility_id', true), '')
  )
  WITH CHECK (
    "organizationId" = NULLIF(current_setting('app.current_org_id', true), '')
    AND "facilityId" = NULLIF(current_setting('app.current_facility_id', true), '')
  );

-- Explicit least-privilege grants (no DELETE/TRUNCATE for hims_app; zero access for PUBLIC / hims_audit_reader)
REVOKE ALL ON TABLE "OtpChallenge", "NotificationConsent" FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON "OtpChallenge", "NotificationConsent" TO "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON TABLE "OtpChallenge", "NotificationConsent" FROM "hims_audit_reader"';
  END IF;
END $$;
