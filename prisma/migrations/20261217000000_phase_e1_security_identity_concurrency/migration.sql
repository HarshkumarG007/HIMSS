-- Phase E1 additive security, patient identity indexing, and clinical authorship schema hardening

-- 1. Allow null actorUserId on AuditLog so unauthenticated security events (e.g. failed logins)
--    are never attributed to the targeted account owner.
ALTER TABLE "AuditLog" DROP CONSTRAINT IF EXISTS "AuditLog_actorUserId_fkey";
ALTER TABLE "AuditLog" ALTER COLUMN "actorUserId" DROP NOT NULL;
ALTER TABLE "AuditLog"
  ADD CONSTRAINT "AuditLog_actorUserId_fkey"
  FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 2. Add bounded GC index for expired LoginAttempt pruning
CREATE INDEX IF NOT EXISTS "LoginAttempt_updatedAt_idx" ON "LoginAttempt"("updatedAt");

-- 3. Add non-unique canonical identity lookup columns on Patient (preserving shared family phones)
ALTER TABLE "Patient"
  ADD COLUMN IF NOT EXISTS "canonicalName" TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS "canonicalPhone" TEXT NOT NULL DEFAULT '';

UPDATE "Patient"
SET
  "canonicalName" = lower(regexp_replace(btrim("fullName"), '\s+', ' ', 'g')),
  "canonicalPhone" = CASE
    WHEN length(regexp_replace("phone", '\D', '', 'g')) = 12
     AND regexp_replace("phone", '\D', '', 'g') LIKE '91%'
      THEN substr(regexp_replace("phone", '\D', '', 'g'), 3)
    WHEN length(regexp_replace("phone", '\D', '', 'g')) = 11
     AND regexp_replace("phone", '\D', '', 'g') LIKE '0%'
      THEN substr(regexp_replace("phone", '\D', '', 'g'), 2)
    ELSE regexp_replace("phone", '\D', '', 'g')
  END
WHERE "canonicalName" = '' OR "canonicalPhone" = '';

CREATE INDEX IF NOT EXISTS "Patient_canonicalName_canonicalPhone_idx"
  ON "Patient"("canonicalName", "canonicalPhone");

-- 4. Separate Clinical Consultation author (authoredByUserId) from assigned Doctor profile (doctorId)
ALTER TABLE "Consultation"
  ADD COLUMN IF NOT EXISTS "authoredByUserId" TEXT;

UPDATE "Consultation" c
SET "authoredByUserId" = d."userId"
FROM "Doctor" d
WHERE c."doctorId" = d."id"
  AND c."authoredByUserId" IS NULL
  AND d."userId" IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Consultation_authoredByUserId_fkey'
  ) THEN
    ALTER TABLE "Consultation"
      ADD CONSTRAINT "Consultation_authoredByUserId_fkey"
      FOREIGN KEY ("authoredByUserId") REFERENCES "User"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "Consultation_authoredByUserId_idx"
  ON "Consultation"("authoredByUserId");
