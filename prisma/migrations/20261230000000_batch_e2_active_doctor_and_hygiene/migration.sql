-- Batch E2 Hygiene Migration (Additive, Zero Table/Data Changes)
-- 1. E-M05: Exclude deactivated Doctor profiles from login & session context RPCs.
-- 2. E-L07: Bind Facility.organizationId = KioskDevice.organizationId inside resolve_kiosk_device.
-- 3. E-L01: Pin search_path = public, pg_temp on public.prevent_audit_log_mutation().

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
        LEFT JOIN public."Doctor" d
          ON d."userId" = u."id"
         AND d."facilityId" = fm."facilityId"
         AND d."active" = true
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
   AND d."active" = true
  WHERE u."id" = p_user_id
  LIMIT 1;
$$;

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
  JOIN public."Facility" f
    ON f."id" = kd."facilityId"
   AND f."organizationId" = kd."organizationId"
   AND f."active" = true
  WHERE kd."tokenHash" = p_token_hash
    AND kd."active" = true
    AND kd."revokedAt" IS NULL
  LIMIT 1;
$$;

ALTER FUNCTION public.prevent_audit_log_mutation() SET search_path = public, pg_temp;
