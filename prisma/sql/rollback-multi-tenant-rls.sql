-- Rollback Script for Phase 17 Step 2 (Multi-Tenant RLS Foundation)
-- CAUTION: Execute ONLY as neondb_owner / postgres against a non-production dev branch
-- (e.g., himss2-dev) or during an approved recovery rollback when zero multi-tenant records exist.
-- Will intentionally ABORT if more than 1 Organization or Facility exists (prevents collapsing two hospitals!).

DO $$
DECLARE
  v_org_count int;
  v_fac_count int;
BEGIN
  IF to_regclass('public."Organization"') IS NOT NULL THEN
    SELECT COUNT(*) INTO v_org_count FROM public."Organization";
    IF v_org_count > 1 THEN
      RAISE EXCEPTION 'Refusing to roll back multi-tenant RLS: % organizations present (data loss risk). Use PITR restore instead.', v_org_count;
    END IF;
  END IF;
  IF to_regclass('public."Facility"') IS NOT NULL THEN
    SELECT COUNT(*) INTO v_fac_count FROM public."Facility";
    IF v_fac_count > 1 THEN
      RAISE EXCEPTION 'Refusing to roll back multi-tenant RLS: % facilities present (data loss risk). Use PITR restore instead.', v_fac_count;
    END IF;
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.create_user_with_membership(text, text, text, text, text, "UserRole", boolean, text);
DROP FUNCTION IF EXISTS public.record_anonymous_login_failure(text, text, text, text, text, text);
DROP FUNCTION IF EXISTS public.load_session_user_context(text, text, text);
DROP FUNCTION IF EXISTS public.lookup_user_for_login(text);

DROP POLICY IF EXISTS tenant_isolation_user_select ON "User";
DROP POLICY IF EXISTS tenant_isolation_user_update ON "User";
DROP POLICY IF EXISTS tenant_isolation_user_insert ON "User";
ALTER TABLE "User" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "User" DISABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'Department', 'FacilityMembership', 'Doctor', 'Patient', 'Appointment',
    'Consultation', 'PrescriptionItem', 'Ward', 'Bed', 'Admission',
    'Bill', 'BillItem', 'Payment', 'Discharge', 'AuditLog', 'AuditExport'
  ] LOOP
    IF to_regclass('public."' || v_table || '"') IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'tenant_isolation_' || lower(v_table), v_table);
      EXECUTE format('ALTER TABLE %I NO FORCE ROW LEVEL SECURITY', v_table);
      EXECUTE format('ALTER TABLE %I DISABLE ROW LEVEL SECURITY', v_table);
    END IF;
  END LOOP;
END $$;

DROP POLICY IF EXISTS tenant_isolation_facility ON "Facility";
DROP POLICY IF EXISTS tenant_isolation_organization ON "Organization";
ALTER TABLE IF EXISTS "Facility" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS "Facility" DISABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS "Organization" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS "Organization" DISABLE ROW LEVEL SECURITY;

-- Restore single-tenant unique indexes
DROP INDEX IF EXISTS "Doctor_facilityId_userId_key";
DROP INDEX IF EXISTS "Doctor_organizationId_facilityId_department_active_idx";
CREATE UNIQUE INDEX IF NOT EXISTS "Doctor_userId_key" ON "Doctor"("userId");
CREATE INDEX IF NOT EXISTS "Doctor_department_active_idx" ON "Doctor"("department", "active");

DROP INDEX IF EXISTS "Patient_organizationId_uhid_key";
DROP INDEX IF EXISTS "Patient_organizationId_facilityId_createdAt_idx";
DROP INDEX IF EXISTS "Patient_org_fac_canon_name_phone_idx";
CREATE UNIQUE INDEX IF NOT EXISTS "Patient_uhid_key" ON "Patient"("uhid");
CREATE INDEX IF NOT EXISTS "Patient_createdAt_idx" ON "Patient"("createdAt" DESC);
CREATE INDEX IF NOT EXISTS "Patient_canonicalName_canonicalPhone_idx" ON "Patient"("canonicalName", "canonicalPhone");

DROP INDEX IF EXISTS "Appointment_organizationId_facilityId_scheduledAt_idx";
CREATE INDEX IF NOT EXISTS "Appointment_scheduledAt_idx" ON "Appointment"("scheduledAt" DESC);

DROP INDEX IF EXISTS "Consultation_organizationId_facilityId_createdAt_idx";
DROP INDEX IF EXISTS "PrescriptionItem_organizationId_facilityId_idx";

DROP INDEX IF EXISTS "Ward_facilityId_name_key";
DROP INDEX IF EXISTS "Ward_organizationId_facilityId_idx";
CREATE UNIQUE INDEX IF NOT EXISTS "Ward_name_key" ON "Ward"("name");

DROP INDEX IF EXISTS "Bed_organizationId_facilityId_status_idx";
DROP INDEX IF EXISTS "Admission_organizationId_facilityId_status_idx";

DROP INDEX IF EXISTS "Bill_facilityId_billNumber_key";
DROP INDEX IF EXISTS "Bill_organizationId_facilityId_createdAt_idx";
CREATE UNIQUE INDEX IF NOT EXISTS "Bill_billNumber_key" ON "Bill"("billNumber");
CREATE INDEX IF NOT EXISTS "Bill_createdAt_idx" ON "Bill"("createdAt" DESC);

DROP INDEX IF EXISTS "BillItem_organizationId_facilityId_idx";
DROP INDEX IF EXISTS "Payment_organizationId_facilityId_idx";
DROP INDEX IF EXISTS "Discharge_organizationId_facilityId_dischargeAt_idx";
DROP INDEX IF EXISTS "AuditLog_organizationId_facilityId_createdAt_idx";
DROP INDEX IF EXISTS "AuditExport_organizationId_facilityId_createdAt_idx";

ALTER TABLE "AuditLog" DROP CONSTRAINT IF EXISTS "AuditLog_tenant_or_anon_login";

DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'Doctor', 'Patient', 'Appointment', 'Consultation', 'PrescriptionItem',
    'Ward', 'Bed', 'Admission', 'Bill', 'BillItem', 'Payment', 'Discharge',
    'AuditLog', 'AuditExport'
  ] LOOP
    EXECUTE format('ALTER TABLE %I DROP COLUMN IF EXISTS "organizationId", DROP COLUMN IF EXISTS "facilityId"', v_table);
  END LOOP;
END $$;

DROP TABLE IF EXISTS "FacilityMembership";
DROP TABLE IF EXISTS "Department";
DROP TABLE IF EXISTS "Facility";
DROP TABLE IF EXISTS "Organization";
