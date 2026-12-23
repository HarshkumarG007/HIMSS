-- Rollback Script for Phase 17.1 Hardening
-- Execute ONLY as neondb_owner / postgres on a dev/staging branch.
-- SAFETY CHECK BEFORE RUNNING ON ANY SHARED/STAGING DB:
--   Pre-existing Slice E rows (PatientAllergy, PatientVital, ConsultationAmendment,
--   WaitlistEntry, MERGE PatientMergeLog rows) are preserved intact.
--   HOWEVER, if any UNMERGE rows exist in PatientMergeLog, dropping "eventType"
--   would erase their UNMERGE discriminator! Verify count = 0 first:
--     SELECT count(*) FROM "PatientMergeLog" WHERE "eventType" = 'UNMERGE';

DROP FUNCTION IF EXISTS public.list_active_facility_contexts();

DO $$
BEGIN
  IF to_regclass('public."NotificationDelivery"') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS "tenant_isolation_notificationdelivery" ON "NotificationDelivery"';
    EXECUTE 'ALTER TABLE "NotificationDelivery" NO FORCE ROW LEVEL SECURITY';
    EXECUTE 'ALTER TABLE "NotificationDelivery" DISABLE ROW LEVEL SECURITY';
  END IF;
END $$;

DROP TABLE IF EXISTS "NotificationDelivery";

ALTER TABLE "WaitlistEntry"
  DROP CONSTRAINT IF EXISTS "Waitlist_dead_letter_attempts",
  DROP CONSTRAINT IF EXISTS "Waitlist_expire_attempts_nonneg",
  DROP COLUMN IF EXISTS "deadLetteredAt",
  DROP COLUMN IF EXISTS "lastExpireError",
  DROP COLUMN IF EXISTS "nextRetryAt",
  DROP COLUMN IF EXISTS "expireAttempts";

ALTER TABLE "PatientMergeLog"
  DROP CONSTRAINT IF EXISTS "MergeLog_activity_nonneg",
  DROP CONSTRAINT IF EXISTS "MergeLog_review_notes",
  DROP COLUMN IF EXISTS "reviewNotes",
  DROP COLUMN IF EXISTS "reviewConfirmed",
  DROP COLUMN IF EXISTS "postMergeActivityCount",
  DROP COLUMN IF EXISTS "postMergeActivityChecked",
  DROP COLUMN IF EXISTS "eventType";

DROP TYPE IF EXISTS "NotificationDeliveryStatus";
DROP TYPE IF EXISTS "PatientMergeEventType";
