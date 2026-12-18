-- Phase 17 Step 2: Multi-Tenant SaaS Foundation + Fail-Closed PostgreSQL Row-Level Security (RLS)
-- Branch: feat/himss-2-clinical-foundation (ADR-029)
-- Additive migration designed for deterministic backfill of existing v0.1 synthetic data into org_default / fac_default / dep_general.
-- Strictly NO implicit DB DEFAULT values are left on tenant columns post-backfill so missing tenant IDs fail closed.

-- 1. Create Tenant Hierarchy & Membership Tables
CREATE TABLE "Organization" (
  "id" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Organization_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Organization_slug_key" ON "Organization"("slug");

CREATE TABLE "Facility" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Facility_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Facility_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "Facility_organizationId_code_key" ON "Facility"("organizationId", "code");
CREATE INDEX "Facility_organizationId_active_idx" ON "Facility"("organizationId", "active");

CREATE TABLE "Department" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Department_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Department_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "Department_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "Department_facilityId_code_key" ON "Department"("facilityId", "code");
CREATE INDEX "Department_organizationId_facilityId_active_idx" ON "Department"("organizationId", "facilityId", "active");

CREATE TABLE "FacilityMembership" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "departmentId" TEXT,
  "role" "UserRole" NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FacilityMembership_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "FacilityMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "FacilityMembership_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "FacilityMembership_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "FacilityMembership_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "FacilityMembership_userId_facilityId_key" ON "FacilityMembership"("userId", "facilityId");
CREATE INDEX "FacilityMembership_organizationId_facilityId_active_idx" ON "FacilityMembership"("organizationId", "facilityId", "active");
CREATE INDEX "FacilityMembership_userId_active_idx" ON "FacilityMembership"("userId", "active");

-- 2. Seed Deterministic Default Tenant for Existing v0.1 Synthetic Records
INSERT INTO "Organization" ("id", "slug", "name", "active", "updatedAt")
VALUES ('org_default', 'default-hospital', 'HIMSS Evaluation Hospital Network', true, CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "Facility" ("id", "organizationId", "code", "name", "timezone", "active", "updatedAt")
VALUES ('fac_default', 'org_default', 'MAIN', 'Main Evaluation Facility', 'Asia/Kolkata', true, CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "Department" ("id", "organizationId", "facilityId", "code", "name", "active", "updatedAt")
VALUES ('dep_general', 'org_default', 'fac_default', 'GENERAL', 'General Medicine', true, CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;

-- Backfill FacilityMembership for all existing users
INSERT INTO "FacilityMembership" ("id", "userId", "organizationId", "facilityId", "departmentId", "role", "active", "updatedAt")
SELECT 'fm_' || u."id", u."id", 'org_default', 'fac_default', 'dep_general', u."role", u."active", CURRENT_TIMESTAMP
FROM "User" u
ON CONFLICT ("userId", "facilityId") DO NOTHING;

-- 3. Add Tenant Columns (Nullable Initially for Deterministic Backfill)
ALTER TABLE "Doctor"           ADD COLUMN "organizationId" TEXT, ADD COLUMN "facilityId" TEXT;
ALTER TABLE "Patient"          ADD COLUMN "organizationId" TEXT, ADD COLUMN "facilityId" TEXT;
ALTER TABLE "Appointment"      ADD COLUMN "organizationId" TEXT, ADD COLUMN "facilityId" TEXT;
ALTER TABLE "Consultation"     ADD COLUMN "organizationId" TEXT, ADD COLUMN "facilityId" TEXT;
ALTER TABLE "PrescriptionItem" ADD COLUMN "organizationId" TEXT, ADD COLUMN "facilityId" TEXT;
ALTER TABLE "Ward"             ADD COLUMN "organizationId" TEXT, ADD COLUMN "facilityId" TEXT;
ALTER TABLE "Bed"              ADD COLUMN "organizationId" TEXT, ADD COLUMN "facilityId" TEXT;
ALTER TABLE "Admission"        ADD COLUMN "organizationId" TEXT, ADD COLUMN "facilityId" TEXT;
ALTER TABLE "Bill"             ADD COLUMN "organizationId" TEXT, ADD COLUMN "facilityId" TEXT;
ALTER TABLE "BillItem"         ADD COLUMN "organizationId" TEXT, ADD COLUMN "facilityId" TEXT;
ALTER TABLE "Payment"          ADD COLUMN "organizationId" TEXT, ADD COLUMN "facilityId" TEXT;
ALTER TABLE "Discharge"        ADD COLUMN "organizationId" TEXT, ADD COLUMN "facilityId" TEXT;
ALTER TABLE "AuditLog"         ADD COLUMN "organizationId" TEXT, ADD COLUMN "facilityId" TEXT;
ALTER TABLE "AuditExport"      ADD COLUMN "organizationId" TEXT, ADD COLUMN "facilityId" TEXT;

-- 4. Backfill Existing Rows Deterministically (zero hash preimage fields changed on AuditLog)
UPDATE "Doctor"           SET "organizationId" = 'org_default', "facilityId" = 'fac_default' WHERE "organizationId" IS NULL;
UPDATE "Patient"          SET "organizationId" = 'org_default', "facilityId" = 'fac_default' WHERE "organizationId" IS NULL;
UPDATE "Appointment"      SET "organizationId" = 'org_default', "facilityId" = 'fac_default' WHERE "organizationId" IS NULL;
UPDATE "Consultation"     SET "organizationId" = 'org_default', "facilityId" = 'fac_default' WHERE "organizationId" IS NULL;
UPDATE "PrescriptionItem" SET "organizationId" = 'org_default', "facilityId" = 'fac_default' WHERE "organizationId" IS NULL;
UPDATE "Ward"             SET "organizationId" = 'org_default', "facilityId" = 'fac_default' WHERE "organizationId" IS NULL;
UPDATE "Bed"              SET "organizationId" = 'org_default', "facilityId" = 'fac_default' WHERE "organizationId" IS NULL;
UPDATE "Admission"        SET "organizationId" = 'org_default', "facilityId" = 'fac_default' WHERE "organizationId" IS NULL;
UPDATE "Bill"             SET "organizationId" = 'org_default', "facilityId" = 'fac_default' WHERE "organizationId" IS NULL;
UPDATE "BillItem"         SET "organizationId" = 'org_default', "facilityId" = 'fac_default' WHERE "organizationId" IS NULL;
UPDATE "Payment"          SET "organizationId" = 'org_default', "facilityId" = 'fac_default' WHERE "organizationId" IS NULL;
UPDATE "Discharge"        SET "organizationId" = 'org_default', "facilityId" = 'fac_default' WHERE "organizationId" IS NULL;
UPDATE "AuditExport"      SET "organizationId" = 'org_default', "facilityId" = 'fac_default' WHERE "organizationId" IS NULL;

-- Temporarily lift append-only trigger inside this atomic owner migration strictly to tag tenant IDs on historical synthetic AuditLog rows
-- (recordHash v1 preimage does not include organizationId/facilityId, so every historical SHA-256 hash stays intact).
ALTER TABLE "AuditLog" DISABLE TRIGGER trg_audit_log_immutable;
UPDATE "AuditLog"
SET "organizationId" = 'org_default',
    "facilityId" = 'fac_default'
WHERE "organizationId" IS NULL
  AND NOT ("actorUserId" IS NULL AND "action" IN ('LOGIN_FAILED', 'LOGIN_FAILED_DISABLED'));
ALTER TABLE "AuditLog" ENABLE TRIGGER trg_audit_log_immutable;

-- 5. Enforce NOT NULL (NO DEFAULT) on Every Tenant-Owned Table + Anon Login CHECK on AuditLog
ALTER TABLE "Doctor"           ALTER COLUMN "organizationId" SET NOT NULL, ALTER COLUMN "facilityId" SET NOT NULL;
ALTER TABLE "Patient"          ALTER COLUMN "organizationId" SET NOT NULL, ALTER COLUMN "facilityId" SET NOT NULL;
ALTER TABLE "Appointment"      ALTER COLUMN "organizationId" SET NOT NULL, ALTER COLUMN "facilityId" SET NOT NULL;
ALTER TABLE "Consultation"     ALTER COLUMN "organizationId" SET NOT NULL, ALTER COLUMN "facilityId" SET NOT NULL;
ALTER TABLE "PrescriptionItem" ALTER COLUMN "organizationId" SET NOT NULL, ALTER COLUMN "facilityId" SET NOT NULL;
ALTER TABLE "Ward"             ALTER COLUMN "organizationId" SET NOT NULL, ALTER COLUMN "facilityId" SET NOT NULL;
ALTER TABLE "Bed"              ALTER COLUMN "organizationId" SET NOT NULL, ALTER COLUMN "facilityId" SET NOT NULL;
ALTER TABLE "Admission"        ALTER COLUMN "organizationId" SET NOT NULL, ALTER COLUMN "facilityId" SET NOT NULL;
ALTER TABLE "Bill"             ALTER COLUMN "organizationId" SET NOT NULL, ALTER COLUMN "facilityId" SET NOT NULL;
ALTER TABLE "BillItem"         ALTER COLUMN "organizationId" SET NOT NULL, ALTER COLUMN "facilityId" SET NOT NULL;
ALTER TABLE "Payment"          ALTER COLUMN "organizationId" SET NOT NULL, ALTER COLUMN "facilityId" SET NOT NULL;
ALTER TABLE "Discharge"        ALTER COLUMN "organizationId" SET NOT NULL, ALTER COLUMN "facilityId" SET NOT NULL;
ALTER TABLE "AuditExport"      ALTER COLUMN "organizationId" SET NOT NULL, ALTER COLUMN "facilityId" SET NOT NULL;

ALTER TABLE "AuditLog"
  ADD CONSTRAINT "AuditLog_tenant_or_anon_login" CHECK (
    ("actorUserId" IS NULL AND "action" IN ('LOGIN_FAILED', 'LOGIN_FAILED_DISABLED') AND "organizationId" IS NULL AND "facilityId" IS NULL)
    OR ("organizationId" IS NOT NULL AND "facilityId" IS NOT NULL)
  );

-- 6. Foreign Keys to Organization & Facility (ON DELETE RESTRICT)
DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'Doctor', 'Patient', 'Appointment', 'Consultation', 'PrescriptionItem',
    'Ward', 'Bed', 'Admission', 'Bill', 'BillItem', 'Payment', 'Discharge',
    'AuditLog', 'AuditExport'
  ] LOOP
    EXECUTE format(
      'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE',
      v_table, v_table || '_organizationId_fkey'
    );
    EXECUTE format(
      'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE',
      v_table, v_table || '_facilityId_fkey'
    );
  END LOOP;
END $$;

-- 7. Convert Global Uniques to Tenant-Scoped Uniques & Add Leading Tenant Indexes
DROP INDEX IF EXISTS "Doctor_userId_key";
DROP INDEX IF EXISTS "Doctor_department_active_idx";
CREATE UNIQUE INDEX "Doctor_facilityId_userId_key" ON "Doctor"("facilityId", "userId");
CREATE INDEX "Doctor_organizationId_facilityId_department_active_idx" ON "Doctor"("organizationId", "facilityId", "department", "active");

DROP INDEX IF EXISTS "Patient_uhid_key";
DROP INDEX IF EXISTS "Patient_createdAt_idx";
DROP INDEX IF EXISTS "Patient_canonicalName_canonicalPhone_idx";
CREATE UNIQUE INDEX "Patient_organizationId_uhid_key" ON "Patient"("organizationId", "uhid");
CREATE INDEX "Patient_organizationId_facilityId_createdAt_idx" ON "Patient"("organizationId", "facilityId", "createdAt" DESC);
CREATE INDEX "Patient_org_fac_canon_name_phone_idx" ON "Patient"("organizationId", "facilityId", "canonicalName", "canonicalPhone");

DROP INDEX IF EXISTS "Appointment_scheduledAt_idx";
CREATE INDEX "Appointment_organizationId_facilityId_scheduledAt_idx" ON "Appointment"("organizationId", "facilityId", "scheduledAt" DESC);

CREATE INDEX "Consultation_organizationId_facilityId_createdAt_idx" ON "Consultation"("organizationId", "facilityId", "createdAt" DESC);
CREATE INDEX "PrescriptionItem_organizationId_facilityId_idx" ON "PrescriptionItem"("organizationId", "facilityId");

DROP INDEX IF EXISTS "Ward_name_key";
CREATE UNIQUE INDEX "Ward_facilityId_name_key" ON "Ward"("facilityId", "name");
CREATE INDEX "Ward_organizationId_facilityId_idx" ON "Ward"("organizationId", "facilityId");

CREATE INDEX "Bed_organizationId_facilityId_status_idx" ON "Bed"("organizationId", "facilityId", "status");
CREATE INDEX "Admission_organizationId_facilityId_status_idx" ON "Admission"("organizationId", "facilityId", "status");

DROP INDEX IF EXISTS "Bill_billNumber_key";
DROP INDEX IF EXISTS "Bill_createdAt_idx";
CREATE UNIQUE INDEX "Bill_facilityId_billNumber_key" ON "Bill"("facilityId", "billNumber");
CREATE INDEX "Bill_organizationId_facilityId_createdAt_idx" ON "Bill"("organizationId", "facilityId", "createdAt" DESC);

CREATE INDEX "BillItem_organizationId_facilityId_idx" ON "BillItem"("organizationId", "facilityId");
CREATE INDEX "Payment_organizationId_facilityId_idx" ON "Payment"("organizationId", "facilityId");
CREATE INDEX "Discharge_organizationId_facilityId_dischargeAt_idx" ON "Discharge"("organizationId", "facilityId", "dischargeAt" DESC);
CREATE INDEX "AuditLog_organizationId_facilityId_createdAt_idx" ON "AuditLog"("organizationId", "facilityId", "createdAt" DESC);
CREATE INDEX "AuditExport_organizationId_facilityId_createdAt_idx" ON "AuditExport"("organizationId", "facilityId", "createdAt" DESC);

-- 8. Enable & FORCE Fail-Closed PostgreSQL Row-Level Security (RLS)
-- Organization: scoped to active org GUC
ALTER TABLE "Organization" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Organization" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_organization ON "Organization"
  USING ("id" = NULLIF(current_setting('app.current_org_id', true), '')::text)
  WITH CHECK ("id" = NULLIF(current_setting('app.current_org_id', true), '')::text);

-- Facility: scoped to active (org, facility)
ALTER TABLE "Facility" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Facility" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_facility ON "Facility"
  USING (
    "organizationId" = NULLIF(current_setting('app.current_org_id', true), '')::text
    AND "id" = NULLIF(current_setting('app.current_facility_id', true), '')::text
  )
  WITH CHECK (
    "organizationId" = NULLIF(current_setting('app.current_org_id', true), '')::text
    AND "id" = NULLIF(current_setting('app.current_facility_id', true), '')::text
  );

-- All 16 facility-scoped domain, clinical, financial, membership & audit tables
DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'Department', 'FacilityMembership', 'Doctor', 'Patient', 'Appointment',
    'Consultation', 'PrescriptionItem', 'Ward', 'Bed', 'Admission',
    'Bill', 'BillItem', 'Payment', 'Discharge', 'AuditLog', 'AuditExport'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', v_table);
    EXECUTE format(
      'CREATE POLICY %I ON %I
        USING (
          "organizationId" = NULLIF(current_setting(''app.current_org_id'', true), '''')::text
          AND "facilityId" = NULLIF(current_setting(''app.current_facility_id'', true), '''')::text
        )
        WITH CHECK (
          "organizationId" = NULLIF(current_setting(''app.current_org_id'', true), '''')::text
          AND "facilityId" = NULLIF(current_setting(''app.current_facility_id'', true), '''')::text
        )',
      'tenant_isolation_' || lower(v_table),
      v_table
    );
  END LOOP;
END $$;

-- User table: scoped strictly to self (app.current_user_id) or active-facility members
ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "User" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation_user_select ON "User" FOR SELECT
  USING (
    "id" = NULLIF(current_setting('app.current_user_id', true), '')::text
    OR EXISTS (
      SELECT 1 FROM public."FacilityMembership" fm
      WHERE fm."userId" = "User"."id"
        AND fm."organizationId" = NULLIF(current_setting('app.current_org_id', true), '')::text
        AND fm."facilityId" = NULLIF(current_setting('app.current_facility_id', true), '')::text
    )
  );

CREATE POLICY tenant_isolation_user_update ON "User" FOR UPDATE
  USING (
    "id" = NULLIF(current_setting('app.current_user_id', true), '')::text
    OR EXISTS (
      SELECT 1 FROM public."FacilityMembership" fm
      WHERE fm."userId" = "User"."id"
        AND fm."organizationId" = NULLIF(current_setting('app.current_org_id', true), '')::text
        AND fm."facilityId" = NULLIF(current_setting('app.current_facility_id', true), '')::text
    )
  )
  WITH CHECK (
    "id" = NULLIF(current_setting('app.current_user_id', true), '')::text
    OR EXISTS (
      SELECT 1 FROM public."FacilityMembership" fm
      WHERE fm."userId" = "User"."id"
        AND fm."organizationId" = NULLIF(current_setting('app.current_org_id', true), '')::text
        AND fm."facilityId" = NULLIF(current_setting('app.current_facility_id', true), '')::text
    )
  );

CREATE POLICY tenant_isolation_user_insert ON "User" FOR INSERT
  WITH CHECK (
    NULLIF(current_setting('app.current_org_id', true), '') IS NOT NULL
    AND NULLIF(current_setting('app.current_facility_id', true), '') IS NOT NULL
  );

-- 9. Narrow SECURITY DEFINER Functions for Pre-Auth Lookup, Membership Verification, Anon Login Audit & Atomic Tenant User Creation
CREATE OR REPLACE FUNCTION public.lookup_user_for_login(p_email text)
RETURNS TABLE (
  user_id text,
  name text,
  email text,
  password_hash text,
  role "UserRole",
  active boolean,
  session_version integer,
  memberships jsonb
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    u."id",
    u."name",
    u."email",
    u."passwordHash",
    u."role",
    u."active",
    u."sessionVersion",
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'organizationId', fm."organizationId",
            'facilityId', fm."facilityId",
            'departmentId', fm."departmentId",
            'role', fm."role",
            'doctorId', d."id"
          )
          ORDER BY fm."createdAt" ASC, fm."facilityId" ASC
        )
        FROM public."FacilityMembership" fm
        JOIN public."Organization" o ON o."id" = fm."organizationId" AND o."active" = true
        JOIN public."Facility" f ON f."id" = fm."facilityId" AND f."active" = true
        LEFT JOIN public."Doctor" d ON d."userId" = u."id" AND d."facilityId" = fm."facilityId"
        WHERE fm."userId" = u."id"
          AND fm."active" = true
      ),
      '[]'::jsonb
    ) AS memberships
  FROM public."User" u
  WHERE lower(u."email") = lower(trim(p_email))
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.load_session_user_context(
  p_user_id text,
  p_org_id text,
  p_facility_id text
)
RETURNS TABLE (
  user_id text,
  name text,
  email text,
  role "UserRole",
  active boolean,
  session_version integer,
  organization_id text,
  facility_id text,
  department_id text,
  doctor_id text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    u."id",
    u."name",
    u."email",
    fm."role",
    (u."active" AND fm."active" AND o."active" AND f."active") AS active,
    u."sessionVersion",
    fm."organizationId",
    fm."facilityId",
    fm."departmentId",
    CASE WHEN fm."role" = 'DOCTOR' THEN d."id" ELSE NULL END AS doctor_id
  FROM public."User" u
  JOIN public."FacilityMembership" fm
    ON fm."userId" = u."id"
   AND fm."organizationId" = p_org_id
   AND fm."facilityId" = p_facility_id
  JOIN public."Organization" o ON o."id" = fm."organizationId"
  JOIN public."Facility" f ON f."id" = fm."facilityId"
  LEFT JOIN public."Doctor" d
    ON fm."role" = 'DOCTOR'
   AND d."userId" = u."id"
   AND d."facilityId" = fm."facilityId"
  WHERE u."id" = p_user_id
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.record_anonymous_login_failure(
  p_audit_id text,
  p_attempted_email text,
  p_ip text,
  p_reason text,
  p_action text,
  p_target_user_id text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_action NOT IN ('LOGIN_FAILED', 'LOGIN_FAILED_DISABLED') THEN
    RAISE EXCEPTION 'Invalid anonymous login audit action: %', p_action;
  END IF;

  INSERT INTO public."AuditLog" (
    "id", "organizationId", "facilityId", "actorUserId",
    "action", "entityType", "entityId", "details"
  )
  VALUES (
    p_audit_id,
    NULL,
    NULL,
    NULL,
    p_action,
    'User',
    COALESCE(p_target_user_id, 'unknown'),
    jsonb_build_object(
      'attemptedEmail', p_attempted_email,
      'targetUserId', p_target_user_id,
      'ip', p_ip,
      'actorType', 'ANONYMOUS',
      'reason', p_reason
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.create_user_with_membership(
  p_user_id text,
  p_membership_id text,
  p_name text,
  p_email text,
  p_password_hash text,
  p_role "UserRole",
  p_active boolean,
  p_department_id text DEFAULT NULL
)
RETURNS TABLE (
  id text,
  name text,
  email text,
  role "UserRole",
  active boolean,
  "createdAt" timestamp(3)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org_id text := NULLIF(current_setting('app.current_org_id', true), '');
  v_fac_id text := NULLIF(current_setting('app.current_facility_id', true), '');
BEGIN
  IF v_org_id IS NULL OR v_fac_id IS NULL THEN
    RAISE EXCEPTION 'Tenant context required to create user' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public."Facility" f
    JOIN public."Organization" o ON o."id" = f."organizationId"
    WHERE f."id" = v_fac_id AND f."organizationId" = v_org_id AND f."active" AND o."active"
  ) THEN
    RAISE EXCEPTION 'Active organization/facility not found' USING ERRCODE = '42501';
  END IF;

  IF p_department_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public."Department" d
    WHERE d."id" = p_department_id
      AND d."organizationId" = v_org_id
      AND d."facilityId" = v_fac_id
      AND d."active"
  ) THEN
    RAISE EXCEPTION 'Active department does not belong to active tenant' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public."User" ("id", "name", "email", "passwordHash", "role", "active", "updatedAt")
  VALUES (p_user_id, p_name, lower(trim(p_email)), p_password_hash, p_role, p_active, CURRENT_TIMESTAMP);

  INSERT INTO public."FacilityMembership" (
    "id", "userId", "organizationId", "facilityId", "departmentId", "role", "active", "updatedAt"
  )
  VALUES (p_membership_id, p_user_id, v_org_id, v_fac_id, p_department_id, p_role, p_active, CURRENT_TIMESTAMP);

  RETURN QUERY
  SELECT u."id", u."name", u."email", u."role", u."active", u."createdAt"
  FROM public."User" u
  WHERE u."id" = p_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.lookup_user_for_login(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.load_session_user_context(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_anonymous_login_failure(text, text, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_user_with_membership(text, text, text, text, text, "UserRole", boolean, text) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.lookup_user_for_login(text) TO "hims_app"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.load_session_user_context(text, text, text) TO "hims_app"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.record_anonymous_login_failure(text, text, text, text, text, text) TO "hims_app"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.create_user_with_membership(text, text, text, text, text, "UserRole", boolean, text) TO "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.lookup_user_for_login(text) FROM "hims_audit_reader"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.load_session_user_context(text, text, text) FROM "hims_audit_reader"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.record_anonymous_login_failure(text, text, text, text, text, text) FROM "hims_audit_reader"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.create_user_with_membership(text, text, text, text, text, "UserRole", boolean, text) FROM "hims_audit_reader"';
  END IF;
END $$;
