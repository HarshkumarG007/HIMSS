-- Rollback reference for Phase 17.3-D (20261229000000_phase17_3d_otp_consent_hardening)
DROP TABLE IF EXISTS "NotificationConsent";
DROP TABLE IF EXISTS "OtpChallenge";
DROP INDEX IF EXISTS "NotifDeliv_org_fac_ext_idx";
ALTER TABLE "NotificationDelivery"
  DROP COLUMN IF EXISTS "reconciledAt",
  DROP COLUMN IF EXISTS "dltTemplateId",
  DROP COLUMN IF EXISTS "externalMessageId";
DROP TYPE IF EXISTS "OtpPurpose";
