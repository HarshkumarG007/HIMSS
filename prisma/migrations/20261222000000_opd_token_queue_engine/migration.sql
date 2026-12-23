-- Phase 17 Slice B: Atomic OPD Token Engine, Append-Only QueueEvent, KioskDevice & Appointment Evolution (ADR-030)
-- Branch: feat/himss-2-clinical-foundation
-- Strictly additive & backward-compatible with v0.1 Appointments (slotId IS NULL retains 1:1 per-minute guard).

-- 1. New Enums
CREATE TYPE "AppointmentChannel" AS ENUM ('KIOSK', 'RECEPTION', 'REMOTE_GUEST', 'REMOTE_PATIENT');
CREATE TYPE "VisitType" AS ENUM ('NEW', 'FOLLOW_UP');
CREATE TYPE "QueueTokenStatus" AS ENUM (
  'ISSUED', 'CHECKED_IN', 'WAITING', 'CALLED',
  'IN_CONSULTATION', 'ON_HOLD', 'COMPLETED', 'NO_SHOW', 'CANCELLED'
);
CREATE TYPE "QueuePriorityBand" AS ENUM ('EMERGENCY', 'FOLLOW_UP', 'ONSITE', 'REMOTE');
CREATE TYPE "QueueEventType" AS ENUM (
  'TOKEN_ISSUED', 'CHECKED_IN', 'CALLED', 'RECALLED', 'HELD', 'RESUMED',
  'CONSULT_STARTED', 'COMPLETED', 'NO_SHOW', 'CANCELLED', 'ESCALATED', 'NOTE'
);

-- 2. KioskDevice (revocable SHA-256 hashed credentials; zero staff cookies)
CREATE TABLE "KioskDevice" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "departmentId" TEXT,
  "deviceCode" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "lastSeenAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "KioskDevice_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "KioskDev_token_hash_hex" CHECK ("tokenHash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "KioskDev_code_len" CHECK (length(btrim("deviceCode")) BETWEEN 2 AND 32),
  CONSTRAINT "KioskDevice_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "KioskDevice_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "KioskDevice_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "KioskDevice_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "KioskDevice_tokenHash_key" ON "KioskDevice"("tokenHash");
CREATE UNIQUE INDEX "KioskDevice_fac_code_key" ON "KioskDevice"("facilityId", "deviceCode");
CREATE INDEX "KioskDevice_org_fac_act_idx" ON "KioskDevice"("organizationId", "facilityId", "active");

-- 3. Evolve Appointment (backward-compatible nullable createdById + provenance CHECK + slotId linkage)
ALTER TABLE "Appointment"
  ALTER COLUMN "createdById" DROP NOT NULL,
  ADD COLUMN "departmentId" TEXT,
  ADD COLUMN "slotId" TEXT,
  ADD COLUMN "kioskDeviceId" TEXT,
  ADD COLUMN "channel" "AppointmentChannel" NOT NULL DEFAULT 'RECEPTION',
  ADD COLUMN "visitType" "VisitType" NOT NULL DEFAULT 'NEW',
  ADD COLUMN "guestRefHash" TEXT,
  ADD COLUMN "idempotencyKey" TEXT,
  ADD COLUMN "requestHash" TEXT;

ALTER TABLE "Appointment"
  ADD CONSTRAINT "Appointment_departmentId_fkey"
    FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "Appointment_slotId_fkey"
    FOREIGN KEY ("slotId") REFERENCES "SlotInstance"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "Appointment_kioskDeviceId_fkey"
    FOREIGN KEY ("kioskDeviceId") REFERENCES "KioskDevice"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "Appt_actor_provenance" CHECK (
    ("channel" = 'RECEPTION' AND "createdById" IS NOT NULL)
    OR ("channel" = 'KIOSK' AND "kioskDeviceId" IS NOT NULL)
    OR ("channel" = 'REMOTE_GUEST' AND "guestRefHash" IS NOT NULL AND "guestRefHash" ~ '^[0-9a-f]{64}$')
    OR ("channel" = 'REMOTE_PATIENT' AND ("createdById" IS NOT NULL OR ("guestRefHash" IS NOT NULL AND "guestRefHash" ~ '^[0-9a-f]{64}$')))
  ),
  ADD CONSTRAINT "Appt_idem_hash_pair" CHECK (
    ("idempotencyKey" IS NULL AND "requestHash" IS NULL)
    OR (length(btrim("idempotencyKey")) BETWEEN 8 AND 128 AND "requestHash" ~ '^[0-9a-f]{64}$')
  );

CREATE UNIQUE INDEX "Appointment_fac_idem_key" ON "Appointment"("facilityId", "idempotencyKey");
CREATE INDEX "Appointment_slotId_idx" ON "Appointment"("slotId");

-- Scope legacy 1:1 per-minute index strictly to slotless v0.1 bookings so multi-patient SlotInstance bookings coexist cleanly
DROP INDEX IF EXISTS "uniq_doctor_active_appointment_slot";
CREATE UNIQUE INDEX "uniq_doctor_active_appointment_slot"
  ON "Appointment"("doctorId", "scheduledAt")
  WHERE "slotId" IS NULL AND "status" IN ('BOOKED', 'CONFIRMED', 'CHECKED_IN');

CREATE UNIQUE INDEX "uniq_active_patient_slot"
  ON "Appointment"("facilityId", "patientId", "slotId")
  WHERE "slotId" IS NOT NULL AND "status" IN ('BOOKED', 'CONFIRMED', 'CHECKED_IN');

-- 4. QueueToken (authoritative token sequence + exact-once release marker + hashed opaque QR code)
CREATE TABLE "QueueToken" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "departmentId" TEXT NOT NULL,
  "doctorId" TEXT NOT NULL,
  "queueSessionId" TEXT NOT NULL,
  "slotId" TEXT NOT NULL,
  "appointmentId" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "tokenSeq" INTEGER NOT NULL,
  "tokenDisplay" TEXT NOT NULL,
  "accessCodeHash" TEXT NOT NULL,
  "channel" "AppointmentChannel" NOT NULL,
  "visitType" "VisitType" NOT NULL,
  "priorityBand" "QueuePriorityBand" NOT NULL,
  "effectiveQuotaBucket" TEXT NOT NULL,
  "status" "QueueTokenStatus" NOT NULL DEFAULT 'ISSUED',
  "checkedInAt" TIMESTAMP(3),
  "calledAt" TIMESTAMP(3),
  "consultStartedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "cancelledAt" TIMESTAMP(3),
  "releasedAt" TIMESTAMP(3),
  "callCount" INTEGER NOT NULL DEFAULT 0,
  "isEmergency" BOOLEAN NOT NULL DEFAULT false,
  "escalationReason" TEXT,
  "escalatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "QueueToken_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "QueueTok_seq_positive" CHECK ("tokenSeq" >= 1),
  CONSTRAINT "QueueTok_call_count_nonneg" CHECK ("callCount" >= 0),
  CONSTRAINT "QueueTok_access_hash_hex" CHECK ("accessCodeHash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "QueueTok_bucket_valid" CHECK ("effectiveQuotaBucket" IN ('ONSITE', 'FOLLOWUP', 'REMOTE', 'SHARED')),
  CONSTRAINT "QueueTok_emergency_reason" CHECK (
    NOT "isEmergency"
    OR ("escalationReason" IS NOT NULL AND length(btrim("escalationReason")) >= 5 AND "escalatedById" IS NOT NULL)
  ),
  CONSTRAINT "QueueToken_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "QueueToken_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "QueueToken_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "QueueToken_doctorId_fkey" FOREIGN KEY ("doctorId") REFERENCES "Doctor"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "QueueToken_queueSessionId_fkey" FOREIGN KEY ("queueSessionId") REFERENCES "QueueSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "QueueToken_slotId_fkey" FOREIGN KEY ("slotId") REFERENCES "SlotInstance"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "QueueToken_appointmentId_fkey" FOREIGN KEY ("appointmentId") REFERENCES "Appointment"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "QueueToken_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "QueueToken_escalatedById_fkey" FOREIGN KEY ("escalatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "QueueTok_appointmentId_key" ON "QueueToken"("appointmentId");
CREATE UNIQUE INDEX "QueueTok_accessCodeHash_key" ON "QueueToken"("accessCodeHash");
CREATE UNIQUE INDEX "QueueTok_sess_seq_key" ON "QueueToken"("queueSessionId", "tokenSeq");
CREATE INDEX "QueueTok_org_fac_sess_stat_idx" ON "QueueToken"("organizationId", "facilityId", "queueSessionId", "status");
CREATE INDEX "QueueTok_queue_order_idx" ON "QueueToken"("queueSessionId", "status", "priorityBand", "checkedInAt");
CREATE INDEX "QueueTok_fac_slot_stat_idx" ON "QueueToken"("facilityId", "slotId", "status");

-- 5. QueueEvent (strict append-only event stream; hims_app holds SELECT + INSERT ONLY)
CREATE TABLE "QueueEvent" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "queueSessionId" TEXT NOT NULL,
  "tokenId" TEXT NOT NULL,
  "eventType" "QueueEventType" NOT NULL,
  "fromStatus" "QueueTokenStatus",
  "toStatus" "QueueTokenStatus",
  "actorUserId" TEXT,
  "actorKioskId" TEXT,
  "reason" TEXT,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "QueueEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "QueueEvent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "QueueEvent_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "QueueEvent_queueSessionId_fkey" FOREIGN KEY ("queueSessionId") REFERENCES "QueueSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "QueueEvent_tokenId_fkey" FOREIGN KEY ("tokenId") REFERENCES "QueueToken"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "QueueEvent_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "QueueEvent_actorKioskId_fkey" FOREIGN KEY ("actorKioskId") REFERENCES "KioskDevice"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "QueueEvt_org_fac_tok_idx" ON "QueueEvent"("organizationId", "facilityId", "tokenId", "createdAt");
CREATE INDEX "QueueEvt_sess_created_idx" ON "QueueEvent"("queueSessionId", "createdAt");

-- 6. ENABLE + FORCE Fail-Closed PostgreSQL Row-Level Security on All 3 New Tables
DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['KioskDevice', 'QueueToken', 'QueueEvent'] LOOP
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

-- 7. Narrow SECURITY DEFINER RPCs (strictly hims_app ONLY; pinned search_path; zero PII leakage)
CREATE OR REPLACE FUNCTION public.resolve_kiosk_device(p_token_hash text)
RETURNS TABLE (
  kiosk_device_id text,
  organization_id text,
  facility_id text,
  department_id text,
  device_code text,
  label text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    kd."id" AS kiosk_device_id,
    kd."organizationId" AS organization_id,
    kd."facilityId" AS facility_id,
    kd."departmentId" AS department_id,
    kd."deviceCode" AS device_code,
    kd."label" AS label
  FROM public."KioskDevice" kd
  JOIN public."Organization" o ON o."id" = kd."organizationId" AND o."active" = true
  JOIN public."Facility" f ON f."id" = kd."facilityId" AND f."active" = true
  WHERE kd."tokenHash" = p_token_hash
    AND kd."active" = true
    AND kd."revokedAt" IS NULL
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.resolve_queue_token_by_code(p_access_code_hash text)
RETURNS TABLE (
  token_id text,
  organization_id text,
  facility_id text,
  facility_code text,
  facility_name text,
  department_id text,
  department_name text,
  doctor_name text,
  room_code text,
  queue_session_id text,
  token_seq integer,
  token_display text,
  status "QueueTokenStatus",
  priority_band "QueuePriorityBand",
  is_emergency boolean,
  checked_in_at timestamp(3),
  service_date_local text,
  slot_start_at timestamp(3),
  slot_end_at timestamp(3),
  session_version integer,
  avg_consult_seconds integer,
  delay_minutes integer,
  current_token_id text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    qt."id" AS token_id,
    qt."organizationId" AS organization_id,
    qt."facilityId" AS facility_id,
    f."code" AS facility_code,
    f."name" AS facility_name,
    qt."departmentId" AS department_id,
    dep."name" AS department_name,
    doc."name" AS doctor_name,
    rm."code" AS room_code,
    qs."id" AS queue_session_id,
    qt."tokenSeq" AS token_seq,
    qt."tokenDisplay" AS token_display,
    qt."status" AS status,
    qt."priorityBand" AS priority_band,
    qt."isEmergency" AS is_emergency,
    qt."checkedInAt" AS checked_in_at,
    qs."serviceDateLocal" AS service_date_local,
    si."startAt" AS slot_start_at,
    si."endAt" AS slot_end_at,
    qs."version" AS session_version,
    qs."avgConsultSeconds" AS avg_consult_seconds,
    qs."delayMinutes" AS delay_minutes,
    qs."currentTokenId" AS current_token_id
  FROM public."QueueToken" qt
  JOIN public."QueueSession" qs ON qs."id" = qt."queueSessionId"
  JOIN public."SlotInstance" si ON si."id" = qt."slotId"
  JOIN public."Facility" f ON f."id" = qt."facilityId" AND f."active" = true
  JOIN public."Department" dep ON dep."id" = qt."departmentId"
  JOIN public."Doctor" doc ON doc."id" = qt."doctorId"
  LEFT JOIN public."Room" rm ON rm."id" = qs."roomId"
  WHERE qt."accessCodeHash" = p_access_code_hash
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.resolve_active_facility_by_code(p_facility_code text)
RETURNS TABLE (
  organization_id text,
  facility_id text,
  facility_code text,
  facility_name text,
  timezone text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    f."organizationId" AS organization_id,
    f."id" AS facility_id,
    f."code" AS facility_code,
    f."name" AS facility_name,
    f."timezone" AS timezone
  FROM public."Facility" f
  JOIN public."Organization" o ON o."id" = f."organizationId" AND o."active" = true
  WHERE upper(f."code") = upper(btrim(p_facility_code))
    AND f."active" = true
  ORDER BY f."createdAt" ASC
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.resolve_kiosk_device(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.resolve_queue_token_by_code(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.resolve_active_facility_by_code(text) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.resolve_kiosk_device(text) TO "hims_app"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.resolve_queue_token_by_code(text) TO "hims_app"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.resolve_active_facility_by_code(text) TO "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.resolve_kiosk_device(text) FROM "hims_audit_reader"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.resolve_queue_token_by_code(text) FROM "hims_audit_reader"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.resolve_active_facility_by_code(text) FROM "hims_audit_reader"';
  END IF;
END $$;
