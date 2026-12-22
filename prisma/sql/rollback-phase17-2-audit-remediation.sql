-- Rollback note for Phase 17.2 Audit Remediation (function-only hardening migration)
-- Do NOT drop security hardening on live environments; this script exists solely for
-- reversible dev drills on isolated branches (`himss2-dev`).
-- Restores the prior Phase 17.1 definitions of the 4 hardened SECURITY DEFINER functions.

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

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'REVOKE EXECUTE ON FUNCTION public.list_active_facility_contexts() FROM "hims_app"';
  END IF;
END $$;
