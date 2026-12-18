-- Phase 17 Slice A: OPD Scheduling, Rooms/Resources, Priority Policies, Slot Instances & Queue Sessions (ADR-030)
-- Branch: feat/himss-2-clinical-foundation
-- Strictly additive migration: zero breaking changes to v0.1 Appointment/Consultation/Billing/IPD tables.
-- Every new table carries NOT NULL organizationId/facilityId (no defaults) + ENABLE/FORCE ROW LEVEL SECURITY.

-- 1. New Enums
CREATE TYPE "RoomStatus" AS ENUM ('ACTIVE', 'MAINTENANCE', 'INACTIVE');
CREATE TYPE "ResourceKind" AS ENUM ('ROOM', 'EQUIPMENT', 'SUPPORT');
CREATE TYPE "ScheduleExceptionKind" AS ENUM ('HOLIDAY', 'LEAVE', 'BLOCK', 'OVERRIDE');
CREATE TYPE "SlotStatus" AS ENUM ('OPEN', 'PAUSED', 'CLOSED');
CREATE TYPE "QueueSessionStatus" AS ENUM ('OPEN', 'PAUSED', 'CLOSED');

-- 2. Optional Department FK on Doctor (additive, nullable for full backward compatibility)
ALTER TABLE "Doctor" ADD COLUMN "departmentId" TEXT;
ALTER TABLE "Doctor"
  ADD CONSTRAINT "Doctor_departmentId_fkey"
  FOREIGN KEY ("departmentId") REFERENCES "Department"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- 3. Rooms & Resources (A2)
CREATE TABLE "Room" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "departmentId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "capacityPerSlot" INTEGER NOT NULL DEFAULT 1,
  "status" "RoomStatus" NOT NULL DEFAULT 'ACTIVE',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Room_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Room_capacity_positive" CHECK ("capacityPerSlot" >= 1 AND "capacityPerSlot" <= 200),
  CONSTRAINT "Room_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "Room_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "Room_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "Room_facilityId_code_key" ON "Room"("facilityId", "code");
CREATE INDEX "Room_org_fac_status_idx" ON "Room"("organizationId", "facilityId", "status");

CREATE TABLE "Resource" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "departmentId" TEXT,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "kind" "ResourceKind" NOT NULL,
  "maxConcurrent" INTEGER NOT NULL DEFAULT 1,
  "status" "RoomStatus" NOT NULL DEFAULT 'ACTIVE',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Resource_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Resource_max_concurrent_positive" CHECK ("maxConcurrent" >= 1 AND "maxConcurrent" <= 200),
  CONSTRAINT "Resource_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "Resource_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "Resource_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "Resource_facilityId_code_key" ON "Resource"("facilityId", "code");
CREATE INDEX "Resource_org_fac_kind_status_idx" ON "Resource"("organizationId", "facilityId", "kind", "status");

-- 4. PriorityPolicy (A3) — ADR-030 default maxConsecutiveOnsite = 2
CREATE TABLE "PriorityPolicy" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "departmentId" TEXT,
  "onsiteQuotaPct" INTEGER NOT NULL DEFAULT 50,
  "followupQuotaPct" INTEGER NOT NULL DEFAULT 25,
  "remoteQuotaPct" INTEGER NOT NULL DEFAULT 25,
  "releaseMinutesBeforeEnd" INTEGER NOT NULL DEFAULT 15,
  "maxConsecutiveOnsite" INTEGER NOT NULL DEFAULT 2,
  "checkInGraceMinutes" INTEGER NOT NULL DEFAULT 15,
  "maxActiveGuestBookingsPerPhone" INTEGER NOT NULL DEFAULT 2,
  "allowOverbooking" BOOLEAN NOT NULL DEFAULT false,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PriorityPolicy_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PriorityPolicy_pct_bounds" CHECK (
    "onsiteQuotaPct" >= 0 AND "followupQuotaPct" >= 0 AND "remoteQuotaPct" >= 0
    AND ("onsiteQuotaPct" + "followupQuotaPct" + "remoteQuotaPct") <= 100
  ),
  CONSTRAINT "PriorityPolicy_release_bounds" CHECK ("releaseMinutesBeforeEnd" BETWEEN 0 AND 240),
  CONSTRAINT "PriorityPolicy_consecutive_bounds" CHECK ("maxConsecutiveOnsite" BETWEEN 1 AND 20),
  CONSTRAINT "PriorityPolicy_grace_bounds" CHECK ("checkInGraceMinutes" BETWEEN 0 AND 180),
  CONSTRAINT "PriorityPolicy_guest_cap_bounds" CHECK ("maxActiveGuestBookingsPerPhone" BETWEEN 1 AND 20),
  CONSTRAINT "PriorityPolicy_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PriorityPolicy_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PriorityPolicy_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "PriorityPolicy_org_fac_active_idx" ON "PriorityPolicy"("organizationId", "facilityId", "active");
CREATE UNIQUE INDEX "uniq_priority_policy_fac_default"
  ON "PriorityPolicy"("facilityId")
  WHERE "departmentId" IS NULL AND "active" = true;
CREATE UNIQUE INDEX "uniq_priority_policy_dept_active"
  ON "PriorityPolicy"("facilityId", "departmentId")
  WHERE "departmentId" IS NOT NULL AND "active" = true;

-- 5. ScheduleTemplate (A4)
CREATE TABLE "ScheduleTemplate" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "departmentId" TEXT NOT NULL,
  "doctorId" TEXT NOT NULL,
  "roomId" TEXT,
  "resourceId" TEXT,
  "weekday" INTEGER NOT NULL,
  "startMinuteLocal" INTEGER NOT NULL,
  "endMinuteLocal" INTEGER NOT NULL,
  "slotDurationMinutes" INTEGER NOT NULL,
  "totalPerSlot" INTEGER NOT NULL,
  "onsiteQuota" INTEGER NOT NULL,
  "followupQuota" INTEGER NOT NULL,
  "remoteQuota" INTEGER NOT NULL,
  "releaseMinutesBeforeEnd" INTEGER NOT NULL DEFAULT 15,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "version" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ScheduleTemplate_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SchedTpl_weekday_bounds" CHECK ("weekday" BETWEEN 0 AND 6),
  CONSTRAINT "SchedTpl_minute_bounds" CHECK (
    "startMinuteLocal" BETWEEN 0 AND 1439
    AND "endMinuteLocal" BETWEEN 1 AND 1440
    AND "endMinuteLocal" > "startMinuteLocal"
  ),
  CONSTRAINT "SchedTpl_slot_dur_bounds" CHECK ("slotDurationMinutes" BETWEEN 5 AND 240),
  CONSTRAINT "SchedTpl_capacity_bounds" CHECK (
    "totalPerSlot" >= 1 AND "totalPerSlot" <= 200
    AND "onsiteQuota" >= 0 AND "followupQuota" >= 0 AND "remoteQuota" >= 0
    AND ("onsiteQuota" + "followupQuota" + "remoteQuota") <= "totalPerSlot"
  ),
  CONSTRAINT "SchedTpl_release_bounds" CHECK ("releaseMinutesBeforeEnd" BETWEEN 0 AND 240),
  CONSTRAINT "SchedTpl_version_positive" CHECK ("version" >= 1),
  CONSTRAINT "ScheduleTemplate_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ScheduleTemplate_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ScheduleTemplate_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ScheduleTemplate_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "Doctor"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ScheduleTemplate_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "ScheduleTemplate_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "Resource"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "SchedTpl_fac_doc_day_start_key"
  ON "ScheduleTemplate"("facilityId", "doctorId", "weekday", "startMinuteLocal");
CREATE INDEX "SchedTpl_org_fac_day_active_idx"
  ON "ScheduleTemplate"("organizationId", "facilityId", "weekday", "active");

-- 6. ScheduleException (A5)
CREATE TABLE "ScheduleException" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "doctorId" TEXT,
  "roomId" TEXT,
  "resourceId" TEXT,
  "serviceDateLocal" TEXT NOT NULL,
  "kind" "ScheduleExceptionKind" NOT NULL,
  "startMinuteLocal" INTEGER,
  "endMinuteLocal" INTEGER,
  "overrideTotalPerSlot" INTEGER,
  "reason" TEXT NOT NULL,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ScheduleException_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SchedExc_date_format" CHECK ("serviceDateLocal" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  CONSTRAINT "SchedExc_minute_pair" CHECK (
    ("startMinuteLocal" IS NULL AND "endMinuteLocal" IS NULL)
    OR (
      "startMinuteLocal" IS NOT NULL AND "endMinuteLocal" IS NOT NULL
      AND "startMinuteLocal" BETWEEN 0 AND 1439
      AND "endMinuteLocal" BETWEEN 1 AND 1440
      AND "endMinuteLocal" > "startMinuteLocal"
    )
  ),
  CONSTRAINT "SchedExc_override_nonneg" CHECK ("overrideTotalPerSlot" IS NULL OR ("overrideTotalPerSlot" >= 0 AND "overrideTotalPerSlot" <= 200)),
  CONSTRAINT "SchedExc_reason_len" CHECK (length(btrim("reason")) >= 5),
  CONSTRAINT "ScheduleException_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ScheduleException_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ScheduleException_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "Doctor"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ScheduleException_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ScheduleException_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "Resource"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ScheduleException_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "SchedExc_org_fac_date_idx"
  ON "ScheduleException"("organizationId", "facilityId", "serviceDateLocal");

-- 7. SlotInstance (A6) — hard DB anti-oversell invariant
CREATE TABLE "SlotInstance" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "departmentId" TEXT NOT NULL,
  "doctorId" TEXT NOT NULL,
  "roomId" TEXT,
  "resourceId" TEXT,
  "templateId" TEXT,
  "serviceDateLocal" TEXT NOT NULL,
  "timezone" TEXT NOT NULL,
  "startAt" TIMESTAMP(3) NOT NULL,
  "endAt" TIMESTAMP(3) NOT NULL,
  "effectiveCapacity" INTEGER NOT NULL,
  "onsiteQuota" INTEGER NOT NULL,
  "followupQuota" INTEGER NOT NULL,
  "remoteQuota" INTEGER NOT NULL,
  "onsiteBooked" INTEGER NOT NULL DEFAULT 0,
  "followupBooked" INTEGER NOT NULL DEFAULT 0,
  "remoteBooked" INTEGER NOT NULL DEFAULT 0,
  "sharedBooked" INTEGER NOT NULL DEFAULT 0,
  "releaseAt" TIMESTAMP(3) NOT NULL,
  "status" "SlotStatus" NOT NULL DEFAULT 'OPEN',
  "scheduleVersion" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SlotInstance_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SlotInst_date_format" CHECK ("serviceDateLocal" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  CONSTRAINT "SlotInst_window_valid" CHECK ("endAt" > "startAt"),
  CONSTRAINT "SlotInst_quota_bounds" CHECK (
    "effectiveCapacity" >= 0
    AND "onsiteQuota" >= 0 AND "followupQuota" >= 0 AND "remoteQuota" >= 0
    AND ("onsiteQuota" + "followupQuota" + "remoteQuota") <= "effectiveCapacity"
  ),
  CONSTRAINT "SlotInst_booked_no_oversell" CHECK (
    "onsiteBooked" >= 0 AND "followupBooked" >= 0 AND "remoteBooked" >= 0 AND "sharedBooked" >= 0
    AND ("onsiteBooked" + "followupBooked" + "remoteBooked" + "sharedBooked") <= "effectiveCapacity"
  ),
  CONSTRAINT "SlotInst_version_positive" CHECK ("scheduleVersion" >= 1),
  CONSTRAINT "SlotInstance_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "SlotInstance_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "SlotInstance_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "SlotInstance_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "Doctor"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "SlotInstance_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "SlotInstance_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "Resource"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "SlotInstance_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "ScheduleTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "SlotInst_fac_doc_start_key"
  ON "SlotInstance"("facilityId", "doctorId", "startAt");
CREATE INDEX "SlotInst_org_fac_date_stat_idx"
  ON "SlotInstance"("organizationId", "facilityId", "serviceDateLocal", "status");

-- 8. QueueSession (A7) — per-doctor, per-facility, per-local-date atomic sequence & version counter
CREATE TABLE "QueueSession" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "departmentId" TEXT NOT NULL,
  "doctorId" TEXT NOT NULL,
  "roomId" TEXT,
  "serviceDateLocal" TEXT NOT NULL,
  "timezone" TEXT NOT NULL,
  "tokenPrefix" TEXT NOT NULL,
  "lastTokenSeq" INTEGER NOT NULL DEFAULT 0,
  "currentTokenId" TEXT,
  "avgConsultSeconds" INTEGER NOT NULL DEFAULT 600,
  "delayMinutes" INTEGER NOT NULL DEFAULT 0,
  "consecutiveOnsiteServed" INTEGER NOT NULL DEFAULT 0,
  "version" INTEGER NOT NULL DEFAULT 1,
  "status" "QueueSessionStatus" NOT NULL DEFAULT 'OPEN',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "QueueSession_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "QueueSess_date_format" CHECK ("serviceDateLocal" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  CONSTRAINT "QueueSess_prefix_len" CHECK (length(btrim("tokenPrefix")) BETWEEN 1 AND 8),
  CONSTRAINT "QueueSess_counters_valid" CHECK (
    "lastTokenSeq" >= 0
    AND "avgConsultSeconds" BETWEEN 60 AND 7200
    AND "delayMinutes" BETWEEN 0 AND 480
    AND "consecutiveOnsiteServed" >= 0
    AND "version" >= 1
  ),
  CONSTRAINT "QueueSession_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "QueueSession_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "QueueSession_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "QueueSession_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "Doctor"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "QueueSession_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "Room"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "QueueSess_fac_doc_date_key"
  ON "QueueSession"("facilityId", "doctorId", "serviceDateLocal");
CREATE INDEX "QueueSess_org_fac_date_stat_idx"
  ON "QueueSession"("organizationId", "facilityId", "serviceDateLocal", "status");

-- 9. ENABLE + FORCE Fail-Closed PostgreSQL Row-Level Security on All 7 New Tables
DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'Room', 'Resource', 'PriorityPolicy', 'ScheduleTemplate',
    'ScheduleException', 'SlotInstance', 'QueueSession'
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

-- 10. Narrow SECURITY DEFINER helper for A1 active-facility switcher (hims_app ONLY)
CREATE OR REPLACE FUNCTION public.list_user_facilities(p_user_id text)
RETURNS TABLE (
  organization_id text,
  organization_name text,
  facility_id text,
  facility_code text,
  facility_name text,
  timezone text,
  role "UserRole",
  department_id text,
  doctor_id text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    o."id" AS organization_id,
    o."name" AS organization_name,
    f."id" AS facility_id,
    f."code" AS facility_code,
    f."name" AS facility_name,
    f."timezone" AS timezone,
    fm."role" AS role,
    fm."departmentId" AS department_id,
    CASE WHEN fm."role" = 'DOCTOR' THEN d."id" ELSE NULL END AS doctor_id
  FROM public."FacilityMembership" fm
  JOIN public."User" u ON u."id" = fm."userId" AND u."active" = true
  JOIN public."Organization" o ON o."id" = fm."organizationId" AND o."active" = true
  JOIN public."Facility" f ON f."id" = fm."facilityId" AND f."active" = true
  LEFT JOIN public."Doctor" d
    ON fm."role" = 'DOCTOR'
   AND d."userId" = u."id"
   AND d."facilityId" = fm."facilityId"
  WHERE fm."userId" = p_user_id
    AND fm."active" = true
  ORDER BY o."name" ASC, f."name" ASC, fm."createdAt" ASC;
$$;

REVOKE ALL ON FUNCTION public.list_user_facilities(text) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.list_user_facilities(text) TO "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.list_user_facilities(text) FROM "hims_audit_reader"';
  END IF;
END $$;

-- 11. Deterministic Facility Default PriorityPolicy for org_default / fac_default (idempotent)
INSERT INTO "PriorityPolicy" (
  "id", "organizationId", "facilityId", "departmentId",
  "onsiteQuotaPct", "followupQuotaPct", "remoteQuotaPct",
  "releaseMinutesBeforeEnd", "maxConsecutiveOnsite",
  "checkInGraceMinutes", "maxActiveGuestBookingsPerPhone",
  "allowOverbooking", "active", "updatedAt"
)
SELECT
  'pp_default_fac', 'org_default', 'fac_default', NULL,
  50, 25, 25, 15, 2, 15, 2, false, true, CURRENT_TIMESTAMP
WHERE EXISTS (SELECT 1 FROM "Facility" WHERE "id" = 'fac_default' AND "organizationId" = 'org_default')
ON CONFLICT ("id") DO NOTHING;
