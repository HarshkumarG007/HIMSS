-- Track 3 / T3.4: Narrow SECURITY DEFINER same-org & cross-org multi-facility membership check
-- Allows an active tenant ADMIN to detect (boolean only, zero other-facility PII/IDs leaked)
-- whether a target user who already belongs to the active (org, facility) ALSO holds an active
-- membership in ANY other active facility (same organization OR different organization).
-- Closes the FORCE RLS blind spot in updateUser() for same-org multi-facility staff.
-- Additive only: preserves public.user_has_other_org_membership(text) intact for compatibility.

CREATE OR REPLACE FUNCTION public.user_has_other_facility_membership(p_target_user_id text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_org_id text := NULLIF(current_setting('app.current_org_id', true), '');
  v_fac_id text := NULLIF(current_setting('app.current_facility_id', true), '');
  v_actor_id text := NULLIF(current_setting('app.current_user_id', true), '');
BEGIN
  IF v_org_id IS NULL OR v_fac_id IS NULL OR v_actor_id IS NULL THEN
    RAISE EXCEPTION 'Tenant and actor context required' USING ERRCODE = '42501';
  END IF;

  -- Caller MUST hold an active ADMIN FacilityMembership in the active (org, facility)
  IF NOT EXISTS (
    SELECT 1
    FROM public."FacilityMembership" fm
    JOIN public."User" actor_u ON actor_u."id" = fm."userId"
    WHERE fm."userId" = v_actor_id
      AND fm."organizationId" = v_org_id
      AND fm."facilityId" = v_fac_id
      AND fm."role" = 'ADMIN'
      AND fm."active" = true
      AND actor_u."active" = true
  ) THEN
    RAISE EXCEPTION 'Active tenant ADMIN caller required' USING ERRCODE = '42501';
  END IF;

  -- Target user MUST belong to the caller's active (org, facility) to prevent foreign ID probing
  IF NOT EXISTS (
    SELECT 1
    FROM public."FacilityMembership" target_fm
    WHERE target_fm."userId" = p_target_user_id
      AND target_fm."organizationId" = v_org_id
      AND target_fm."facilityId" = v_fac_id
  ) THEN
    RAISE EXCEPTION 'Target user does not belong to active tenant' USING ERRCODE = '42501';
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public."FacilityMembership" other_fm
    JOIN public."Organization" o ON o."id" = other_fm."organizationId" AND o."active" = true
    JOIN public."Facility" f ON f."id" = other_fm."facilityId" AND f."active" = true
    WHERE other_fm."userId" = p_target_user_id
      AND other_fm."facilityId" <> v_fac_id
      AND other_fm."active" = true
  );
END;
$$;

REVOKE ALL ON FUNCTION public.user_has_other_facility_membership(text) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.user_has_other_facility_membership(text) TO "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.user_has_other_facility_membership(text) FROM "hims_audit_reader"';
  END IF;
END $$;
