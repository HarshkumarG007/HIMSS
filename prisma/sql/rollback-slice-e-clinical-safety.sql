-- Rollback Script for Phase 17 Slice E (Clinical Safety Foundation & Intelligent Waitlist)
-- Execute ONLY as neondb_owner / postgres on a dev/staging branch.

DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'WaitlistEntry', 'PatientMergeLog', 'ConsultationAmendment',
    'PatientVital', 'PatientAllergy'
  ] LOOP
    IF to_regclass('public."' || v_table || '"') IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'tenant_isolation_' || lower(v_table), v_table);
      EXECUTE format('ALTER TABLE %I NO FORCE ROW LEVEL SECURITY', v_table);
      EXECUTE format('ALTER TABLE %I DISABLE ROW LEVEL SECURITY', v_table);
    END IF;
  END LOOP;
END $$;

DROP TABLE IF EXISTS "WaitlistEntry";
DROP TABLE IF EXISTS "PatientMergeLog";
DROP TABLE IF EXISTS "ConsultationAmendment";
DROP TABLE IF EXISTS "PatientVital";
DROP TABLE IF EXISTS "PatientAllergy";

ALTER TABLE "Consultation"
  DROP CONSTRAINT IF EXISTS "Consult_allergy_ack_reason",
  DROP COLUMN IF EXISTS "allergyConflictDetails",
  DROP COLUMN IF EXISTS "allergyConflictReason",
  DROP COLUMN IF EXISTS "allergyConflictAcked",
  DROP COLUMN IF EXISTS "signedAt",
  DROP COLUMN IF EXISTS "icd10Code";

ALTER TABLE "Patient"
  DROP CONSTRAINT IF EXISTS "Patient_no_self_merge",
  DROP CONSTRAINT IF EXISTS "Patient_mergedById_fkey",
  DROP CONSTRAINT IF EXISTS "Patient_mergedIntoPatientId_fkey",
  DROP COLUMN IF EXISTS "mergedById",
  DROP COLUMN IF EXISTS "mergedAt",
  DROP COLUMN IF EXISTS "mergedIntoPatientId";

DROP TYPE IF EXISTS "WaitlistStatus";
DROP TYPE IF EXISTS "VitalFlag";
DROP TYPE IF EXISTS "AllergyStatus";
DROP TYPE IF EXISTS "AllergySeverity";
