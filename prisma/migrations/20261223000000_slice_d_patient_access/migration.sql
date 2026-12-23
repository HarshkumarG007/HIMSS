-- Phase 17 Slice D: Patient Access Ecosystem (QR Expiry/Revocation & TV Announcement)
-- Strictly additive migration (zero breaking changes to v0.1 / Slices A–C).

-- 1. Waiting-room TV announcement on Facility (nullable, Admin-editable)
ALTER TABLE "Facility" ADD COLUMN "announcement" TEXT;

-- 2. QR opaque access-code expiration & revocation on QueueToken (backward-compatible nullable)
ALTER TABLE "QueueToken"
  ADD COLUMN "accessCodeExpiresAt" TIMESTAMP(3),
  ADD COLUMN "accessCodeRevokedAt" TIMESTAMP(3),
  ADD CONSTRAINT "QueueTok_expiry_after_created" CHECK (
    "accessCodeExpiresAt" IS NULL OR "accessCodeExpiresAt" >= "createdAt"
  );

-- 3. Enforce expiration and revocation inside narrow SECURITY DEFINER public tracker RPC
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
    AND qt."accessCodeRevokedAt" IS NULL
    AND (qt."accessCodeExpiresAt" IS NULL OR qt."accessCodeExpiresAt" > CURRENT_TIMESTAMP)
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.resolve_queue_token_by_code(text) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.resolve_queue_token_by_code(text) TO "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.resolve_queue_token_by_code(text) FROM "hims_audit_reader"';
  END IF;
END $$;
