-- Track 3 Security Review Remediations (Additive Migration #31)
-- Fixes verified findings from Track 3 security audit (P1-2, P1-3, P1-4, P1-5, P2-1, P2-2, P3):
--   P1-2: user_has_other_facility_membership() checks ALL other memberships (incl. inactive org/fac/membership)
--         and verifies caller org/facility active flags.
--   P1-3: confirm_password_reset_token() and disable_user_mfa() invalidate all open MfaChallenge rows.
--   P1-4: record_mfa_challenge_failure(), complete_mfa_challenge_totp(), and complete_mfa_challenge_recovery()
--         require secret bearer p_challenge_hash (NOT internal challenge_id); read/session RPCs verify
--         active User, FacilityMembership, Organization, and Facility.
--   P1-5: Replace CURRENT_TIMESTAMP comparisons/assignments with (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
--         so TIMESTAMP(3) UTC values stay correct regardless of session timezone.
--   P2-1: Backfill User.mfaGraceStartedAt for facility-scoped ADMINs as well as global ADMINs.
--   P2-2: Lock target User row FOR UPDATE in create_mfa_challenge() and request_password_reset_token()
--         before invalidating prior open rows and inserting the new row.
--   P3:   Explicit NULL/step bounds checks in MFA & reset RPCs.
-- Preserves all function signatures (0 count drift in verify:pg-objects / verify:privileges).

-- P2-1: Backfill grace anchor for facility-scoped ADMINs missed by migration #29.
UPDATE public."User" u
SET "mfaGraceStartedAt" = (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
WHERE u."mfaGraceStartedAt" IS NULL
  AND (
    u."role" = 'ADMIN'
    OR EXISTS (
      SELECT 1
      FROM public."FacilityMembership" fm
      WHERE fm."userId" = u."id"
        AND fm."role" = 'ADMIN'
        AND fm."active" = true
    )
  );

-- P1-2: Any other FacilityMembership (active or inactive org/fac/membership) shares global User credentials.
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

  IF NOT EXISTS (
    SELECT 1
    FROM public."FacilityMembership" fm
    JOIN public."User" actor_u ON actor_u."id" = fm."userId"
    JOIN public."Organization" ao ON ao."id" = fm."organizationId" AND ao."active" = true
    JOIN public."Facility" af ON af."id" = fm."facilityId" AND af."active" = true
    WHERE fm."userId" = v_actor_id
      AND fm."organizationId" = v_org_id
      AND fm."facilityId" = v_fac_id
      AND fm."role" = 'ADMIN'
      AND fm."active" = true
      AND actor_u."active" = true
  ) THEN
    RAISE EXCEPTION 'Active tenant ADMIN caller required' USING ERRCODE = '42501';
  END IF;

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
    WHERE other_fm."userId" = p_target_user_id
      AND other_fm."facilityId" <> v_fac_id
  );
END;
$$;

-- P1-5 + P2-2 + P3: create_mfa_challenge locks User row and uses UTC wall time.
CREATE OR REPLACE FUNCTION public.create_mfa_challenge(
  p_id text,
  p_user_id text,
  p_org_id text,
  p_fac_id text,
  p_role "UserRole",
  p_challenge_hash text,
  p_purpose text,
  p_expires_at timestamp(3)
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamp(3) := (CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
BEGIN
  IF p_purpose IS NULL OR p_purpose NOT IN ('LOGIN_MFA', 'ENROLL_REQUIRED') THEN
    RAISE EXCEPTION 'Invalid MFA challenge purpose' USING ERRCODE = '22023';
  END IF;
  IF p_expires_at IS NULL OR p_expires_at <= v_now THEN
    RAISE EXCEPTION 'MFA challenge expiry must be in the future' USING ERRCODE = '22023';
  END IF;

  PERFORM 1 FROM public."User" u WHERE u."id" = p_user_id FOR UPDATE;

  IF NOT EXISTS (
    SELECT 1
    FROM public."User" u
    JOIN public."FacilityMembership" fm ON fm."userId" = u."id"
    JOIN public."Organization" o ON o."id" = fm."organizationId" AND o."active" = true
    JOIN public."Facility" fac ON fac."id" = fm."facilityId" AND fac."active" = true
    WHERE u."id" = p_user_id
      AND u."active" = true
      AND fm."organizationId" = p_org_id
      AND fm."facilityId" = p_fac_id
      AND fm."role" = p_role
      AND fm."active" = true
  ) THEN
    RAISE EXCEPTION 'Active user membership required for MFA challenge' USING ERRCODE = '42501';
  END IF;

  UPDATE public."MfaChallenge"
  SET "invalidatedAt" = v_now, "updatedAt" = v_now
  WHERE "userId" = p_user_id
    AND "purpose" = p_purpose
    AND "consumedAt" IS NULL
    AND "invalidatedAt" IS NULL;

  INSERT INTO public."MfaChallenge" (
    "id", "userId", "organizationId", "facilityId", "role",
    "challengeHash", "purpose", "attempts", "maxAttempts",
    "expiresAt", "createdAt", "updatedAt"
  ) VALUES (
    p_id, p_user_id, p_org_id, p_fac_id, p_role,
    p_challenge_hash, p_purpose, 0, 5,
    p_expires_at, v_now, v_now
  );
END;
$$;

-- P1-4 + P1-5: read_enroll_mfa_challenge verifies active user, membership, org, facility & UTC expiry.
CREATE OR REPLACE FUNCTION public.read_enroll_mfa_challenge(p_challenge_hash text)
RETURNS TABLE (
  challenge_id text,
  user_id text,
  organization_id text,
  facility_id text,
  role "UserRole"
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamp(3) := (CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
BEGIN
  RETURN QUERY
  SELECT c."id", c."userId", c."organizationId", c."facilityId", c."role"
  FROM public."MfaChallenge" c
  JOIN public."User" u ON u."id" = c."userId" AND u."active" = true
  JOIN public."FacilityMembership" fm
    ON fm."userId" = c."userId"
   AND fm."organizationId" = c."organizationId"
   AND fm."facilityId" = c."facilityId"
   AND fm."role" = c."role"
   AND fm."active" = true
  JOIN public."Organization" o ON o."id" = fm."organizationId" AND o."active" = true
  JOIN public."Facility" fac ON fac."id" = fm."facilityId" AND fac."active" = true
  WHERE c."challengeHash" = p_challenge_hash
    AND c."purpose" = 'ENROLL_REQUIRED'
    AND c."consumedAt" IS NULL
    AND c."invalidatedAt" IS NULL
    AND c."expiresAt" > v_now
    AND c."attempts" < c."maxAttempts";
END;
$$;

-- P1-4 + P1-5: begin_mfa_enrollment checks active org/fac/membership on both challenge & session paths.
CREATE OR REPLACE FUNCTION public.begin_mfa_enrollment(
  p_factor_id text,
  p_user_id text,
  p_encrypted_secret text,
  p_key_version integer,
  p_challenge_hash text DEFAULT NULL
)
RETURNS TABLE (
  factor_id text,
  user_email text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamp(3) := (CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
  v_session_uid text := NULLIF(current_setting('app.current_user_id', true), '');
  v_session_org text := NULLIF(current_setting('app.current_org_id', true), '');
  v_session_fac text := NULLIF(current_setting('app.current_facility_id', true), '');
  v_authorized boolean := false;
  v_email text;
  v_existing public."UserMfaFactor"%ROWTYPE;
BEGIN
  IF p_challenge_hash IS NOT NULL AND p_challenge_hash <> '' THEN
    IF EXISTS (
      SELECT 1
      FROM public."MfaChallenge" c
      JOIN public."User" u ON u."id" = c."userId" AND u."active" = true
      JOIN public."FacilityMembership" fm
        ON fm."userId" = c."userId"
       AND fm."organizationId" = c."organizationId"
       AND fm."facilityId" = c."facilityId"
       AND fm."role" = c."role"
       AND fm."active" = true
      JOIN public."Organization" o ON o."id" = fm."organizationId" AND o."active" = true
      JOIN public."Facility" fac ON fac."id" = fm."facilityId" AND fac."active" = true
      WHERE c."challengeHash" = p_challenge_hash
        AND c."userId" = p_user_id
        AND c."purpose" = 'ENROLL_REQUIRED'
        AND c."consumedAt" IS NULL
        AND c."invalidatedAt" IS NULL
        AND c."expiresAt" > v_now
        AND c."attempts" < c."maxAttempts"
    ) THEN
      v_authorized := true;
    END IF;
  ELSIF v_session_uid IS NOT NULL AND v_session_uid = p_user_id AND v_session_org IS NOT NULL AND v_session_fac IS NOT NULL THEN
    IF EXISTS (
      SELECT 1
      FROM public."User" u
      JOIN public."FacilityMembership" fm
        ON fm."userId" = u."id"
       AND fm."organizationId" = v_session_org
       AND fm."facilityId" = v_session_fac
       AND fm."active" = true
      JOIN public."Organization" o ON o."id" = fm."organizationId" AND o."active" = true
      JOIN public."Facility" fac ON fac."id" = fm."facilityId" AND fac."active" = true
      WHERE u."id" = p_user_id AND u."active" = true
    ) THEN
      v_authorized := true;
    END IF;
  END IF;

  IF NOT v_authorized THEN
    RAISE EXCEPTION 'Unauthorized MFA enrollment attempt' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_existing
  FROM public."UserMfaFactor" f
  WHERE f."userId" = p_user_id
  FOR UPDATE;

  IF FOUND AND v_existing."enabled" = true THEN
    RAISE EXCEPTION 'MFA_ALREADY_ENABLED' USING ERRCODE = 'P0001';
  END IF;

  IF FOUND THEN
    UPDATE public."UserMfaFactor"
    SET "encryptedSecret" = p_encrypted_secret,
        "keyVersion" = p_key_version,
        "enabled" = false,
        "enrolledAt" = NULL,
        "lastUsedStep" = NULL,
        "updatedAt" = v_now
    WHERE "id" = v_existing."id";
    factor_id := v_existing."id";
  ELSE
    INSERT INTO public."UserMfaFactor" (
      "id", "userId", "encryptedSecret", "keyVersion", "enabled", "createdAt", "updatedAt"
    ) VALUES (
      p_factor_id, p_user_id, p_encrypted_secret, p_key_version, false, v_now, v_now
    );
    factor_id := p_factor_id;
  END IF;

  SELECT u."email" INTO v_email FROM public."User" u WHERE u."id" = p_user_id;
  user_email := v_email;
  RETURN NEXT;
END;
$$;

-- P1-4 + P1-5: get_pending_mfa_secret verifies active user & membership on session path and UTC expiry.
CREATE OR REPLACE FUNCTION public.get_pending_mfa_secret(
  p_user_id text,
  p_challenge_hash text DEFAULT NULL
)
RETURNS TABLE (
  factor_id text,
  encrypted_secret text,
  key_version integer,
  challenge_id text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamp(3) := (CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
  v_session_uid text := NULLIF(current_setting('app.current_user_id', true), '');
  v_session_org text := NULLIF(current_setting('app.current_org_id', true), '');
  v_session_fac text := NULLIF(current_setting('app.current_facility_id', true), '');
  v_challenge_id text := NULL;
BEGIN
  IF p_challenge_hash IS NOT NULL AND p_challenge_hash <> '' THEN
    SELECT c."id" INTO v_challenge_id
    FROM public."MfaChallenge" c
    JOIN public."User" u ON u."id" = c."userId" AND u."active" = true
    JOIN public."FacilityMembership" fm
      ON fm."userId" = c."userId"
     AND fm."organizationId" = c."organizationId"
     AND fm."facilityId" = c."facilityId"
     AND fm."role" = c."role"
     AND fm."active" = true
    JOIN public."Organization" o ON o."id" = fm."organizationId" AND o."active" = true
    JOIN public."Facility" fac ON fac."id" = fm."facilityId" AND fac."active" = true
    WHERE c."challengeHash" = p_challenge_hash
      AND c."userId" = p_user_id
      AND c."purpose" = 'ENROLL_REQUIRED'
      AND c."consumedAt" IS NULL
      AND c."invalidatedAt" IS NULL
      AND c."expiresAt" > v_now
      AND c."attempts" < c."maxAttempts";
    IF v_challenge_id IS NULL THEN
      RAISE EXCEPTION 'Invalid or expired MFA enrollment challenge' USING ERRCODE = '42501';
    END IF;
  ELSIF v_session_uid IS NULL OR v_session_uid <> p_user_id OR v_session_org IS NULL OR v_session_fac IS NULL THEN
    RAISE EXCEPTION 'Unauthorized MFA enrollment read' USING ERRCODE = '42501';
  ELSIF NOT EXISTS (
    SELECT 1
    FROM public."User" u
    JOIN public."FacilityMembership" fm
      ON fm."userId" = u."id"
     AND fm."organizationId" = v_session_org
     AND fm."facilityId" = v_session_fac
     AND fm."active" = true
    JOIN public."Organization" o ON o."id" = fm."organizationId" AND o."active" = true
    JOIN public."Facility" fac ON fac."id" = fm."facilityId" AND fac."active" = true
    WHERE u."id" = p_user_id AND u."active" = true
  ) THEN
    RAISE EXCEPTION 'Unauthorized MFA enrollment read' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT f."id", f."encryptedSecret", f."keyVersion", v_challenge_id
  FROM public."UserMfaFactor" f
  WHERE f."userId" = p_user_id
    AND f."enabled" = false;
END;
$$;

-- P1-4 + P1-5 + P3: activate_mfa_enrollment checks p_step >= 0, active membership, UTC, returns active role.
CREATE OR REPLACE FUNCTION public.activate_mfa_enrollment(
  p_user_id text,
  p_factor_id text,
  p_step bigint,
  p_recovery_ids text[],
  p_recovery_hashes text[],
  p_challenge_hash text DEFAULT NULL
)
RETURNS TABLE (
  organization_id text,
  facility_id text,
  role "UserRole",
  user_name text,
  user_email text,
  session_version integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamp(3) := (CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
  v_session_uid text := NULLIF(current_setting('app.current_user_id', true), '');
  v_session_org text := NULLIF(current_setting('app.current_org_id', true), '');
  v_session_fac text := NULLIF(current_setting('app.current_facility_id', true), '');
  v_chal public."MfaChallenge"%ROWTYPE;
  v_factor public."UserMfaFactor"%ROWTYPE;
  v_user public."User"%ROWTYPE;
  v_session_role "UserRole";
  v_len integer := COALESCE(array_length(p_recovery_hashes, 1), 0);
  v_idx integer;
BEGIN
  IF p_step IS NULL OR p_step < 0 THEN
    RAISE EXCEPTION 'Valid non-negative TOTP step required' USING ERRCODE = '22023';
  END IF;
  IF v_len < 1 OR v_len <> COALESCE(array_length(p_recovery_ids, 1), 0) THEN
    RAISE EXCEPTION 'Recovery code arrays must be non-empty and equal length' USING ERRCODE = '22023';
  END IF;

  IF p_challenge_hash IS NOT NULL AND p_challenge_hash <> '' THEN
    SELECT * INTO v_chal
    FROM public."MfaChallenge" c
    WHERE c."challengeHash" = p_challenge_hash
      AND c."userId" = p_user_id
      AND c."purpose" = 'ENROLL_REQUIRED'
    FOR UPDATE;
    IF NOT FOUND
       OR v_chal."consumedAt" IS NOT NULL
       OR v_chal."invalidatedAt" IS NOT NULL
       OR v_chal."expiresAt" <= v_now
       OR v_chal."attempts" >= v_chal."maxAttempts" THEN
      RAISE EXCEPTION 'MFA_CHALLENGE_INVALID' USING ERRCODE = 'P0001';
    END IF;
  ELSIF v_session_uid IS NULL OR v_session_uid <> p_user_id OR v_session_org IS NULL OR v_session_fac IS NULL THEN
    RAISE EXCEPTION 'Unauthorized MFA activation' USING ERRCODE = '42501';
  ELSE
    SELECT fm."role" INTO v_session_role
    FROM public."FacilityMembership" fm
    JOIN public."Organization" o ON o."id" = fm."organizationId" AND o."active" = true
    JOIN public."Facility" fac ON fac."id" = fm."facilityId" AND fac."active" = true
    WHERE fm."userId" = p_user_id
      AND fm."organizationId" = v_session_org
      AND fm."facilityId" = v_session_fac
      AND fm."active" = true;
    IF v_session_role IS NULL THEN
      RAISE EXCEPTION 'Active membership required for MFA activation' USING ERRCODE = '42501';
    END IF;
  END IF;

  SELECT * INTO v_factor
  FROM public."UserMfaFactor" f
  WHERE f."id" = p_factor_id AND f."userId" = p_user_id
  FOR UPDATE;

  IF NOT FOUND OR v_factor."enabled" = true THEN
    RAISE EXCEPTION 'MFA_ALREADY_ENABLED_OR_MISSING' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_user FROM public."User" u WHERE u."id" = p_user_id;
  IF NOT FOUND OR v_user."active" = false THEN
    RAISE EXCEPTION 'Account is inactive' USING ERRCODE = '42501';
  END IF;

  UPDATE public."UserMfaFactor"
  SET "enabled" = true,
      "enrolledAt" = v_now,
      "lastUsedStep" = p_step,
      "disabledAt" = NULL,
      "updatedAt" = v_now
  WHERE "id" = v_factor."id";

  UPDATE public."UserMfaRecoveryCode"
  SET "revokedAt" = v_now
  WHERE "userId" = p_user_id
    AND "usedAt" IS NULL
    AND "revokedAt" IS NULL;

  FOR v_idx IN 1..v_len LOOP
    INSERT INTO public."UserMfaRecoveryCode" (
      "id", "userId", "factorId", "codeHash", "createdAt"
    ) VALUES (
      p_recovery_ids[v_idx], p_user_id, v_factor."id", p_recovery_hashes[v_idx], v_now
    );
  END LOOP;

  IF p_challenge_hash IS NOT NULL AND p_challenge_hash <> '' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public."FacilityMembership" fm
      JOIN public."Organization" o ON o."id" = fm."organizationId" AND o."active" = true
      JOIN public."Facility" fac ON fac."id" = fm."facilityId" AND fac."active" = true
      WHERE fm."userId" = p_user_id
        AND fm."organizationId" = v_chal."organizationId"
        AND fm."facilityId" = v_chal."facilityId"
        AND fm."role" = v_chal."role"
        AND fm."active" = true
    ) THEN
      RAISE EXCEPTION 'Membership revoked during MFA enrollment' USING ERRCODE = '42501';
    END IF;
    UPDATE public."MfaChallenge"
    SET "consumedAt" = v_now, "updatedAt" = v_now
    WHERE "id" = v_chal."id";
    organization_id := v_chal."organizationId";
    facility_id := v_chal."facilityId";
    role := v_chal."role";
  ELSE
    organization_id := v_session_org;
    facility_id := v_session_fac;
    role := v_session_role;
  END IF;

  user_name := v_user."name";
  user_email := v_user."email";
  session_version := v_user."sessionVersion";
  RETURN NEXT;
END;
$$;

-- P1-4 + P1-5: read_mfa_challenge_material filters active user, membership, org, facility & UTC expiry.
CREATE OR REPLACE FUNCTION public.read_mfa_challenge_material(p_challenge_hash text)
RETURNS TABLE (
  challenge_id text,
  user_id text,
  organization_id text,
  facility_id text,
  role "UserRole",
  purpose text,
  attempts integer,
  max_attempts integer,
  factor_id text,
  encrypted_secret text,
  key_version integer,
  last_used_step bigint,
  user_name text,
  user_email text,
  user_active boolean,
  session_version integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamp(3) := (CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
BEGIN
  RETURN QUERY
  SELECT
    c."id",
    c."userId",
    c."organizationId",
    c."facilityId",
    c."role",
    c."purpose",
    c."attempts",
    c."maxAttempts",
    f."id",
    f."encryptedSecret",
    f."keyVersion",
    f."lastUsedStep",
    u."name",
    u."email",
    u."active",
    u."sessionVersion"
  FROM public."MfaChallenge" c
  JOIN public."User" u ON u."id" = c."userId" AND u."active" = true
  JOIN public."FacilityMembership" fm
    ON fm."userId" = c."userId"
   AND fm."organizationId" = c."organizationId"
   AND fm."facilityId" = c."facilityId"
   AND fm."role" = c."role"
   AND fm."active" = true
  JOIN public."Organization" o ON o."id" = fm."organizationId" AND o."active" = true
  JOIN public."Facility" fac ON fac."id" = fm."facilityId" AND fac."active" = true
  JOIN public."UserMfaFactor" f ON f."userId" = c."userId" AND f."enabled" = true
  WHERE c."challengeHash" = p_challenge_hash
    AND c."purpose" = 'LOGIN_MFA'
    AND c."consumedAt" IS NULL
    AND c."invalidatedAt" IS NULL
    AND c."expiresAt" > v_now
    AND c."attempts" < c."maxAttempts";
END;
$$;

-- P1-4 + P1-5: record_mfa_challenge_failure requires bearer p_challenge_hash (NOT internal id).
CREATE OR REPLACE FUNCTION public.record_mfa_challenge_failure(p_challenge_id text)
RETURNS TABLE (
  attempts integer,
  max_attempts integer,
  exhausted boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamp(3) := (CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
  v_chal public."MfaChallenge"%ROWTYPE;
  v_next integer;
BEGIN
  SELECT * INTO v_chal
  FROM public."MfaChallenge" c
  WHERE c."challengeHash" = p_challenge_id
  FOR UPDATE;

  IF NOT FOUND OR v_chal."consumedAt" IS NOT NULL OR v_chal."invalidatedAt" IS NOT NULL THEN
    attempts := COALESCE(v_chal."attempts", 0);
    max_attempts := COALESCE(v_chal."maxAttempts", 5);
    exhausted := true;
    RETURN NEXT;
    RETURN;
  END IF;

  v_next := LEAST(v_chal."attempts" + 1, v_chal."maxAttempts");
  UPDATE public."MfaChallenge"
  SET "attempts" = v_next,
      "invalidatedAt" = CASE WHEN v_next >= v_chal."maxAttempts" THEN v_now ELSE NULL END,
      "updatedAt" = v_now
  WHERE "id" = v_chal."id";

  attempts := v_next;
  max_attempts := v_chal."maxAttempts";
  exhausted := v_next >= v_chal."maxAttempts";
  RETURN NEXT;
END;
$$;

-- P1-4 + P1-5 + P3: complete_mfa_challenge_totp requires bearer p_challenge_hash and UTC expiry.
CREATE OR REPLACE FUNCTION public.complete_mfa_challenge_totp(
  p_challenge_id text,
  p_step bigint
)
RETURNS TABLE (
  user_id text,
  organization_id text,
  facility_id text,
  role "UserRole",
  user_name text,
  user_email text,
  session_version integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamp(3) := (CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
  v_chal public."MfaChallenge"%ROWTYPE;
  v_factor public."UserMfaFactor"%ROWTYPE;
  v_user public."User"%ROWTYPE;
BEGIN
  IF p_step IS NULL OR p_step < 0 THEN
    RAISE EXCEPTION 'Valid non-negative TOTP step required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_chal
  FROM public."MfaChallenge" c
  WHERE c."challengeHash" = p_challenge_id
    AND c."purpose" = 'LOGIN_MFA'
  FOR UPDATE;

  IF NOT FOUND
     OR v_chal."consumedAt" IS NOT NULL
     OR v_chal."invalidatedAt" IS NOT NULL
     OR v_chal."expiresAt" <= v_now
     OR v_chal."attempts" >= v_chal."maxAttempts" THEN
    RAISE EXCEPTION 'MFA_CHALLENGE_INVALID' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_factor
  FROM public."UserMfaFactor" f
  WHERE f."userId" = v_chal."userId" AND f."enabled" = true
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MFA_FACTOR_DISABLED' USING ERRCODE = 'P0001';
  END IF;

  IF v_factor."lastUsedStep" IS NOT NULL AND p_step <= v_factor."lastUsedStep" THEN
    RAISE EXCEPTION 'MFA_CODE_REPLAYED' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_user FROM public."User" u WHERE u."id" = v_chal."userId";
  IF NOT FOUND OR v_user."active" = false THEN
    RAISE EXCEPTION 'ACCOUNT_DISABLED' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public."FacilityMembership" fm
    JOIN public."Organization" o ON o."id" = fm."organizationId" AND o."active" = true
    JOIN public."Facility" fac ON fac."id" = fm."facilityId" AND fac."active" = true
    WHERE fm."userId" = v_chal."userId"
      AND fm."organizationId" = v_chal."organizationId"
      AND fm."facilityId" = v_chal."facilityId"
      AND fm."role" = v_chal."role"
      AND fm."active" = true
  ) THEN
    RAISE EXCEPTION 'MEMBERSHIP_REVOKED' USING ERRCODE = '42501';
  END IF;

  UPDATE public."UserMfaFactor"
  SET "lastUsedStep" = p_step, "updatedAt" = v_now
  WHERE "id" = v_factor."id";

  UPDATE public."MfaChallenge"
  SET "consumedAt" = v_now, "updatedAt" = v_now
  WHERE "id" = v_chal."id";

  user_id := v_user."id";
  organization_id := v_chal."organizationId";
  facility_id := v_chal."facilityId";
  role := v_chal."role";
  user_name := v_user."name";
  user_email := v_user."email";
  session_version := v_user."sessionVersion";
  RETURN NEXT;
END;
$$;

-- P1-4 + P1-5: complete_mfa_challenge_recovery requires bearer p_challenge_hash and UTC expiry.
CREATE OR REPLACE FUNCTION public.complete_mfa_challenge_recovery(
  p_challenge_id text,
  p_code_hash text
)
RETURNS TABLE (
  user_id text,
  organization_id text,
  facility_id text,
  role "UserRole",
  user_name text,
  user_email text,
  session_version integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamp(3) := (CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
  v_chal public."MfaChallenge"%ROWTYPE;
  v_factor public."UserMfaFactor"%ROWTYPE;
  v_rec public."UserMfaRecoveryCode"%ROWTYPE;
  v_user public."User"%ROWTYPE;
BEGIN
  SELECT * INTO v_chal
  FROM public."MfaChallenge" c
  WHERE c."challengeHash" = p_challenge_id
    AND c."purpose" = 'LOGIN_MFA'
  FOR UPDATE;

  IF NOT FOUND
     OR v_chal."consumedAt" IS NOT NULL
     OR v_chal."invalidatedAt" IS NOT NULL
     OR v_chal."expiresAt" <= v_now
     OR v_chal."attempts" >= v_chal."maxAttempts" THEN
    RAISE EXCEPTION 'MFA_CHALLENGE_INVALID' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_factor
  FROM public."UserMfaFactor" f
  WHERE f."userId" = v_chal."userId" AND f."enabled" = true
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MFA_FACTOR_DISABLED' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_rec
  FROM public."UserMfaRecoveryCode" rc
  WHERE rc."userId" = v_chal."userId"
    AND rc."factorId" = v_factor."id"
    AND rc."codeHash" = p_code_hash
    AND rc."usedAt" IS NULL
    AND rc."revokedAt" IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MFA_RECOVERY_INVALID' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_user FROM public."User" u WHERE u."id" = v_chal."userId";
  IF NOT FOUND OR v_user."active" = false THEN
    RAISE EXCEPTION 'ACCOUNT_DISABLED' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public."FacilityMembership" fm
    JOIN public."Organization" o ON o."id" = fm."organizationId" AND o."active" = true
    JOIN public."Facility" fac ON fac."id" = fm."facilityId" AND fac."active" = true
    WHERE fm."userId" = v_chal."userId"
      AND fm."organizationId" = v_chal."organizationId"
      AND fm."facilityId" = v_chal."facilityId"
      AND fm."role" = v_chal."role"
      AND fm."active" = true
  ) THEN
    RAISE EXCEPTION 'MEMBERSHIP_REVOKED' USING ERRCODE = '42501';
  END IF;

  UPDATE public."UserMfaRecoveryCode"
  SET "usedAt" = v_now
  WHERE "id" = v_rec."id";

  UPDATE public."MfaChallenge"
  SET "consumedAt" = v_now, "updatedAt" = v_now
  WHERE "id" = v_chal."id";

  user_id := v_user."id";
  organization_id := v_chal."organizationId";
  facility_id := v_chal."facilityId";
  role := v_chal."role";
  user_name := v_user."name";
  user_email := v_user."email";
  session_version := v_user."sessionVersion";
  RETURN NEXT;
END;
$$;

-- P1-3 + P1-4 + P1-5: disable_user_mfa validates active user/membership, uses UTC, invalidates open MfaChallenge rows.
CREATE OR REPLACE FUNCTION public.disable_user_mfa(
  p_user_id text,
  p_factor_id text,
  p_used_step bigint DEFAULT NULL,
  p_recovery_code_hash text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamp(3) := (CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
  v_session_uid text := NULLIF(current_setting('app.current_user_id', true), '');
  v_session_org text := NULLIF(current_setting('app.current_org_id', true), '');
  v_session_fac text := NULLIF(current_setting('app.current_facility_id', true), '');
  v_factor public."UserMfaFactor"%ROWTYPE;
  v_rec public."UserMfaRecoveryCode"%ROWTYPE;
BEGIN
  IF v_session_uid IS NULL OR v_session_uid <> p_user_id OR v_session_org IS NULL OR v_session_fac IS NULL THEN
    RAISE EXCEPTION 'Unauthorized MFA disable' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public."User" u
    JOIN public."FacilityMembership" fm
      ON fm."userId" = u."id"
     AND fm."organizationId" = v_session_org
     AND fm."facilityId" = v_session_fac
     AND fm."active" = true
    JOIN public."Organization" o ON o."id" = fm."organizationId" AND o."active" = true
    JOIN public."Facility" fac ON fac."id" = fm."facilityId" AND fac."active" = true
    WHERE u."id" = p_user_id AND u."active" = true
  ) THEN
    RAISE EXCEPTION 'Unauthorized MFA disable' USING ERRCODE = '42501';
  END IF;

  IF (p_used_step IS NULL) = (p_recovery_code_hash IS NULL OR p_recovery_code_hash = '') THEN
    RAISE EXCEPTION 'Provide exactly one of TOTP step or recovery code hash' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_factor
  FROM public."UserMfaFactor" f
  WHERE f."id" = p_factor_id AND f."userId" = p_user_id AND f."enabled" = true
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MFA_FACTOR_DISABLED' USING ERRCODE = 'P0001';
  END IF;

  IF p_used_step IS NOT NULL THEN
    IF p_used_step < 0 THEN
      RAISE EXCEPTION 'Valid non-negative TOTP step required' USING ERRCODE = '22023';
    END IF;
    IF v_factor."lastUsedStep" IS NOT NULL AND p_used_step <= v_factor."lastUsedStep" THEN
      RAISE EXCEPTION 'MFA_CODE_REPLAYED' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    SELECT * INTO v_rec
    FROM public."UserMfaRecoveryCode" rc
    WHERE rc."userId" = p_user_id
      AND rc."factorId" = v_factor."id"
      AND rc."codeHash" = p_recovery_code_hash
      AND rc."usedAt" IS NULL
      AND rc."revokedAt" IS NULL
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'MFA_RECOVERY_INVALID' USING ERRCODE = 'P0001';
    END IF;
    UPDATE public."UserMfaRecoveryCode"
    SET "usedAt" = v_now
    WHERE "id" = v_rec."id";
  END IF;

  UPDATE public."UserMfaFactor"
  SET "enabled" = false,
      "disabledAt" = v_now,
      "lastUsedStep" = COALESCE(p_used_step, "lastUsedStep"),
      "updatedAt" = v_now
  WHERE "id" = v_factor."id";

  UPDATE public."UserMfaRecoveryCode"
  SET "revokedAt" = v_now
  WHERE "userId" = p_user_id
    AND "usedAt" IS NULL
    AND "revokedAt" IS NULL;

  UPDATE public."MfaChallenge"
  SET "invalidatedAt" = v_now, "updatedAt" = v_now
  WHERE "userId" = p_user_id
    AND "consumedAt" IS NULL
    AND "invalidatedAt" IS NULL;

  UPDATE public."User"
  SET "sessionVersion" = "sessionVersion" + 1,
      "updatedAt" = v_now
  WHERE "id" = p_user_id;
END;
$$;

-- P1-5 + P2-2 + P3: request_password_reset_token locks User row and uses UTC wall time.
CREATE OR REPLACE FUNCTION public.request_password_reset_token(
  p_id text,
  p_email text,
  p_token_hash text,
  p_request_ip text,
  p_expires_at timestamp(3)
)
RETURNS TABLE (
  user_id text,
  user_name text,
  user_email text,
  primary_org_id text,
  primary_fac_id text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamp(3) := (CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
  v_user public."User"%ROWTYPE;
  v_org_id text;
  v_fac_id text;
BEGIN
  IF p_expires_at IS NULL OR p_expires_at <= v_now THEN
    RAISE EXCEPTION 'Password reset expiry must be in the future' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_user
  FROM public."User" u
  WHERE lower(u."email") = lower(trim(p_email))
    AND u."active" = true
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  UPDATE public."PasswordResetToken"
  SET "invalidatedAt" = v_now, "updatedAt" = v_now
  WHERE "userId" = v_user."id"
    AND "consumedAt" IS NULL
    AND "invalidatedAt" IS NULL;

  INSERT INTO public."PasswordResetToken" (
    "id", "userId", "tokenHash", "requestIp", "attempts", "maxAttempts",
    "expiresAt", "createdAt", "updatedAt"
  ) VALUES (
    p_id, v_user."id", p_token_hash, COALESCE(NULLIF(trim(p_request_ip), ''), 'unknown'),
    0, 5, p_expires_at, v_now, v_now
  );

  SELECT fm."organizationId", fm."facilityId"
    INTO v_org_id, v_fac_id
  FROM public."FacilityMembership" fm
  JOIN public."Organization" o ON o."id" = fm."organizationId" AND o."active" = true
  JOIN public."Facility" f ON f."id" = fm."facilityId" AND f."active" = true
  WHERE fm."userId" = v_user."id"
    AND fm."active" = true
  ORDER BY fm."createdAt" ASC
  LIMIT 1;

  user_id := v_user."id";
  user_name := v_user."name";
  user_email := v_user."email";
  primary_org_id := v_org_id;
  primary_fac_id := v_fac_id;
  RETURN NEXT;
END;
$$;

-- P1-3 + P1-5: confirm_password_reset_token uses UTC and invalidates open MfaChallenge rows.
-- Still NEVER touches UserMfaFactor or UserMfaRecoveryCode (MFA stays enabled).
CREATE OR REPLACE FUNCTION public.confirm_password_reset_token(
  p_token_hash text,
  p_new_password_hash text
)
RETURNS TABLE (
  user_id text,
  user_email text,
  primary_org_id text,
  primary_fac_id text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamp(3) := (CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
  v_tok public."PasswordResetToken"%ROWTYPE;
  v_user public."User"%ROWTYPE;
  v_org_id text;
  v_fac_id text;
BEGIN
  SELECT * INTO v_tok
  FROM public."PasswordResetToken" t
  WHERE t."tokenHash" = p_token_hash
  FOR UPDATE;

  IF NOT FOUND
     OR v_tok."consumedAt" IS NOT NULL
     OR v_tok."invalidatedAt" IS NOT NULL
     OR v_tok."expiresAt" <= v_now
     OR v_tok."attempts" >= v_tok."maxAttempts" THEN
    RAISE EXCEPTION 'PASSWORD_RESET_TOKEN_INVALID' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_user
  FROM public."User" u
  WHERE u."id" = v_tok."userId"
  FOR UPDATE;

  IF NOT FOUND OR v_user."active" = false THEN
    RAISE EXCEPTION 'PASSWORD_RESET_ACCOUNT_DISABLED' USING ERRCODE = '42501';
  END IF;

  UPDATE public."PasswordResetToken"
  SET "consumedAt" = v_now, "updatedAt" = v_now
  WHERE "id" = v_tok."id";

  UPDATE public."PasswordResetToken"
  SET "invalidatedAt" = v_now, "updatedAt" = v_now
  WHERE "userId" = v_user."id"
    AND "id" <> v_tok."id"
    AND "consumedAt" IS NULL
    AND "invalidatedAt" IS NULL;

  UPDATE public."MfaChallenge"
  SET "invalidatedAt" = v_now, "updatedAt" = v_now
  WHERE "userId" = v_user."id"
    AND "consumedAt" IS NULL
    AND "invalidatedAt" IS NULL;

  UPDATE public."User"
  SET "passwordHash" = p_new_password_hash,
      "sessionVersion" = "sessionVersion" + 1,
      "updatedAt" = v_now
  WHERE "id" = v_user."id";

  SELECT fm."organizationId", fm."facilityId"
    INTO v_org_id, v_fac_id
  FROM public."FacilityMembership" fm
  JOIN public."Organization" o ON o."id" = fm."organizationId" AND o."active" = true
  JOIN public."Facility" f ON f."id" = fm."facilityId" AND f."active" = true
  WHERE fm."userId" = v_user."id"
    AND fm."active" = true
  ORDER BY fm."createdAt" ASC
  LIMIT 1;

  user_id := v_user."id";
  user_email := v_user."email";
  primary_org_id := v_org_id;
  primary_fac_id := v_fac_id;
  RETURN NEXT;
END;
$$;
