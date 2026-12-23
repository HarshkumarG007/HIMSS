-- Phase 17.1 Hardening (Additive):
--  1) PatientMergeLog eventType (MERGE / UNMERGE) + post-merge clinical review provenance
--  2) WaitlistEntry automated expiry retry/backoff/dead-letter tracking
--  3) NotificationDelivery table (RLS-forced, no DELETE for hims_app)
--  4) Narrow SECURITY DEFINER RPC list_active_facility_contexts() for cron expiry sweep

CREATE TYPE "PatientMergeEventType" AS ENUM ('MERGE', 'UNMERGE');

CREATE TYPE "NotificationDeliveryStatus" AS ENUM (
  'PENDING',
  'SENT',
  'FAILED',
  'DEAD_LETTER',
  'DEMO_NOOP'
);

ALTER TABLE "PatientMergeLog"
  ADD COLUMN "eventType" "PatientMergeEventType" NOT NULL DEFAULT 'MERGE',
  ADD COLUMN "postMergeActivityChecked" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "postMergeActivityCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "reviewConfirmed" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "reviewNotes" TEXT;

ALTER TABLE "PatientMergeLog"
  ADD CONSTRAINT "MergeLog_activity_nonneg"
  CHECK ("postMergeActivityCount" >= 0),
  ADD CONSTRAINT "MergeLog_review_notes"
  CHECK (
    "eventType" <> 'UNMERGE'
    OR "postMergeActivityCount" = 0
    OR ("reviewConfirmed" = true AND length(btrim(coalesce("reviewNotes", ''))) >= 10)
  );

ALTER TABLE "WaitlistEntry"
  ADD COLUMN "expireAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "nextRetryAt" TIMESTAMP(3),
  ADD COLUMN "lastExpireError" TEXT,
  ADD COLUMN "deadLetteredAt" TIMESTAMP(3);

ALTER TABLE "WaitlistEntry"
  ADD CONSTRAINT "Waitlist_expire_attempts_nonneg"
  CHECK ("expireAttempts" >= 0),
  ADD CONSTRAINT "Waitlist_dead_letter_attempts"
  CHECK ("deadLetteredAt" IS NULL OR "expireAttempts" >= 1);

CREATE TABLE "NotificationDelivery" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "waitlistEntryId" TEXT,
  "channel" TEXT NOT NULL,
  "template" TEXT NOT NULL,
  "recipientMasked" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "status" "NotificationDeliveryStatus" NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "maxAttempts" INTEGER NOT NULL DEFAULT 5,
  "nextRetryAt" TIMESTAMP(3),
  "lastError" TEXT,
  "sentAt" TIMESTAMP(3),
  "deadLetteredAt" TIMESTAMP(3),
  "idempotencyKey" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "NotificationDelivery_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "NotifDeliv_attempts_bounds" CHECK ("attempts" >= 0 AND "maxAttempts" BETWEEN 1 AND 20),
  CONSTRAINT "NotifDeliv_state_timestamps" CHECK (
    ("status" = 'SENT' AND "sentAt" IS NOT NULL AND "deadLetteredAt" IS NULL)
    OR ("status" = 'DEAD_LETTER' AND "deadLetteredAt" IS NOT NULL)
    OR ("status" IN ('PENDING', 'FAILED', 'DEMO_NOOP') AND "sentAt" IS NULL AND "deadLetteredAt" IS NULL)
  )
);

CREATE UNIQUE INDEX "NotifDeliv_fac_idem_key"
  ON "NotificationDelivery"("facilityId", "idempotencyKey");

CREATE INDEX "NotifDeliv_org_fac_stat_idx"
  ON "NotificationDelivery"("organizationId", "facilityId", "status", "nextRetryAt");

ALTER TABLE "NotificationDelivery"
  ADD CONSTRAINT "NotificationDelivery_organizationId_fkey"
    FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "NotificationDelivery_facilityId_fkey"
    FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "NotificationDelivery_waitlistEntryId_fkey"
    FOREIGN KEY ("waitlistEntryId") REFERENCES "WaitlistEntry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "NotificationDelivery" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "NotificationDelivery" FORCE ROW LEVEL SECURITY;

CREATE POLICY "tenant_isolation_notificationdelivery"
  ON "NotificationDelivery"
  FOR ALL
  USING (
    "organizationId" = NULLIF(current_setting('app.current_org_id', true), '')
    AND "facilityId" = NULLIF(current_setting('app.current_facility_id', true), '')
  )
  WITH CHECK (
    "organizationId" = NULLIF(current_setting('app.current_org_id', true), '')
    AND "facilityId" = NULLIF(current_setting('app.current_facility_id', true), '')
  );

CREATE OR REPLACE FUNCTION public.list_active_facility_contexts()
RETURNS TABLE(organization_id text, facility_id text)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT f."organizationId", f."id"
  FROM public."Facility" f
  JOIN public."Organization" o ON o."id" = f."organizationId"
  WHERE f."active" = true AND o."active" = true
  ORDER BY f."organizationId", f."id";
$$;

REVOKE ALL ON FUNCTION public.list_active_facility_contexts() FROM PUBLIC;
