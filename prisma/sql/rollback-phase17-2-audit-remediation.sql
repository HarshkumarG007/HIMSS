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
