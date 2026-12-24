-- Track 3.6 — Independent Auth, MFA & Cryptography Review Remediations (Additive Migration #32)
-- Fixes verified findings from docs/audit/18_TRACK3_AUTH_MFA_INDEPENDENT_REVIEW.md:
--   F-01 (P1): Atomic reserve_mfa_challenge_attempt() RPC (locks User -> MfaChallenge FOR UPDATE and
--              reserves attempt slot BEFORE secret material leaves Postgres); completion RPCs allow
--              attempts <= maxAttempts so a valid reserved 5th attempt succeeds while 6+ are blocked.
--   F-03 (P2): activate_mfa_enrollment() increments User.sessionVersion (invalidating all pre-MFA
--              password-only cookies); load_session_user_context() returns mfa_enabled and
--              mfa_grace_started_at for live per-request enforcement.
--   F-04 (P2): invalidate_user_auth_artifacts() lets admin updateUser() invalidate open
--              PasswordResetToken & MfaChallenge rows under FORCE RLS.
--   F-05 (P2): Widen MfaFactor_secret_v1 CHECK constraint to accept both legacy v1: and new v2:
--              (HKDF + AAD-bound AES-256-GCM) envelopes without breaking existing enrolled factors.
--   F-08 (P3): Enforce deterministic global lock ordering across ALL auth/MFA/reset RPCs:
--                User -> PasswordResetToken -> MfaChallenge -> UserMfaFactor -> UserMfaRecoveryCode
--   F-10.1 (P3): get_user_mfa_secret_for_disable() enforces active membership, org, and facility.
--   F-10.8 (P3): Legacy parameter name p_challenge_id on challenge RPCs matches challengeHash
--                (retained solely for SQL signature compatibility; never pass internal MfaChallenge.id).

-- F-05: Backwards-compatible v1 + v2 AES-256-GCM envelope constraint (preserves existing v1 rows).
ALTER TABLE public."UserMfaFactor" DROP CONSTRAINT IF EXISTS "MfaFactor_secret_v1";
ALTER TABLE public."UserMfaFactor"
  ADD CONSTRAINT "MfaFactor_secret_v1"
  CHECK ("encryptedSecret" ~ '^v[12]:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$');

-- F-03: load_session_user_context now returns mfa_enabled and mfa_grace_started_at for live session gating.
DROP FUNCTION IF EXISTS public.load_session_user_context(text, text, text);
CREATE FUNCTION public.load_session_user_context(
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
  doctor_id text,
  mfa_enabled boolean,
  mfa_grace_started_at timestamp(3)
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
    CASE WHEN fm."role" = 'DOCTOR' THEN d."id" ELSE NULL END AS doctor_id,
    COALESCE(mf."enabled", false) AS mfa_enabled,
    u."mfaGraceStartedAt" AS mfa_grace_started_at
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
  LEFT JOIN public."UserMfaFactor" mf
    ON mf."userId" = u."id"
   AND mf."enabled" = true
  WHERE u."id" = p_user_id
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.load_session_user_context(text, text, text) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.load_session_user_context(text, text, text) FROM "hims_audit_reader"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.load_session_user_context(text, text, text) TO "hims_app"';
  END IF;
END $$;

-- F-01 + F-08: Atomic MFA challenge attempt reservation (prevents concurrent brute-force past maxAttempts=5).
CREATE OR REPLACE FUNCTION public.reserve_mfa_challenge_attempt(
  p_challenge_hash text,
  p_expected_purpose text
)
RETURNS TABLE (
  reserved boolean,
  exhausted boolean,
  attempts integer,
  max_attempts integer,
  challenge_id text,
  user_id text,
  organization_id text,
  facility_id text,
  role "UserRole",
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
  v_user_id text;
  v_user public."User"%ROWTYPE;
  v_chal public."MfaChallenge"%ROWTYPE;
  v_factor public."UserMfaFactor"%ROWTYPE;
  v_next integer;
BEGIN
  reserved := false;
  exhausted := false;
  attempts := 0;
  max_attempts := 5;

  IF p_expected_purpose IS NULL OR p_expected_purpose NOT IN ('LOGIN_MFA', 'ENROLL_REQUIRED') THEN
    RAISE EXCEPTION 'Invalid MFA challenge purpose' USING ERRCODE = '22023';
  END IF;

  IF p_challenge_hash IS NULL OR p_challenge_hash = '' THEN
    RETURN NEXT;
    RETURN;
  END IF;

  -- Non-locking lookup solely to honor canonical lock order: User -> MfaChallenge -> UserMfaFactor
  SELECT c."userId" INTO v_user_id
  FROM public."MfaChallenge" c
  WHERE c."challengeHash" = p_challenge_hash
    AND c."purpose" = p_expected_purpose;

  IF v_user_id IS NULL THEN
    RETURN NEXT;
    RETURN;
  END IF;

  SELECT * INTO v_user FROM public."User" u WHERE u."id" = v_user_id FOR UPDATE;
  IF NOT FOUND OR v_user."active" = false THEN
    RETURN NEXT;
    RETURN;
  END IF;

  SELECT * INTO v_chal
  FROM public."MfaChallenge" c
  WHERE c."challengeHash" = p_challenge_hash
    AND c."userId" = v_user_id
    AND c."purpose" = p_expected_purpose
  FOR UPDATE;

  IF NOT FOUND
     OR v_chal."consumedAt" IS NOT NULL
     OR v_chal."expiresAt" <= v_now THEN
    RETURN NEXT;
    RETURN;
  END IF;

  attempts := v_chal."attempts";
  max_attempts := v_chal."maxAttempts";

  IF v_chal."attempts" >= v_chal."maxAttempts" THEN
    exhausted := true;
    RETURN NEXT;
    RETURN;
  END IF;

  IF v_chal."invalidatedAt" IS NOT NULL THEN
    RETURN NEXT;
    RETURN;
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
    RETURN NEXT;
    RETURN;
  END IF;

  IF p_expected_purpose = 'LOGIN_MFA' THEN
    SELECT * INTO v_factor
    FROM public."UserMfaFactor" f
    WHERE f."userId" = v_chal."userId" AND f."enabled" = true;
    IF NOT FOUND THEN
      RETURN NEXT;
      RETURN;
    END IF;
  ELSE
    SELECT * INTO v_factor
    FROM public."UserMfaFactor" f
    WHERE f."userId" = v_chal."userId" AND f."enabled" = false;
    IF NOT FOUND THEN
      -- Do not burn an attempt slot before enrollment has even been started.
      challenge_id := v_chal."id";
      user_id := v_chal."userId";
      organization_id := v_chal."organizationId";
      facility_id := v_chal."facilityId";
      role := v_chal."role";
      user_name := v_user."name";
      user_email := v_user."email";
      user_active := v_user."active";
      session_version := v_user."sessionVersion";
      RETURN NEXT;
      RETURN;
    END IF;
  END IF;

  -- Atomically reserve attempt slot BEFORE returning secret material to Node.js.
  v_next := v_chal."attempts" + 1;
  UPDATE public."MfaChallenge"
  SET "attempts" = v_next,
      "updatedAt" = v_now
  WHERE "id" = v_chal."id";

  reserved := true;
  exhausted := false;
  attempts := v_next;
  max_attempts := v_chal."maxAttempts";
  challenge_id := v_chal."id";
  user_id := v_chal."userId";
  organization_id := v_chal."organizationId";
  facility_id := v_chal."facilityId";
  role := v_chal."role";
  factor_id := v_factor."id";
  encrypted_secret := v_factor."encryptedSecret";
  key_version := v_factor."keyVersion";
  last_used_step := v_factor."lastUsedStep";
  user_name := v_user."name";
  user_email := v_user."email";
  user_active := v_user."active";
  session_version := v_user."sessionVersion";
  RETURN NEXT;
END;
$$;
REVOKE ALL ON FUNCTION public.reserve_mfa_challenge_attempt(text, text) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.reserve_mfa_challenge_attempt(text, text) FROM "hims_audit_reader"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.reserve_mfa_challenge_attempt(text, text) TO "hims_app"';
  END IF;
END $$;

-- F-04 + F-08: Admin updateUser() invalidation helper for open reset tokens & MFA challenges under FORCE RLS.
CREATE OR REPLACE FUNCTION public.invalidate_user_auth_artifacts(
  p_target_user_id text,
  p_invalidate_challenges boolean,
  p_invalidate_resets boolean,
  p_facility_scoped boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamp(3) := (CURRENT_TIMESTAMP AT TIME ZONE 'UTC');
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

  -- Canonical lock order: User -> PasswordResetToken -> MfaChallenge
  PERFORM 1 FROM public."User" u WHERE u."id" = p_target_user_id FOR UPDATE;

  IF p_invalidate_resets AND NOT COALESCE(p_facility_scoped, false) THEN
    UPDATE public."PasswordResetToken"
    SET "invalidatedAt" = v_now, "updatedAt" = v_now
    WHERE "userId" = p_target_user_id
      AND "consumedAt" IS NULL
      AND "invalidatedAt" IS NULL;
  END IF;

  IF p_invalidate_challenges THEN
    IF COALESCE(p_facility_scoped, false) THEN
      UPDATE public."MfaChallenge"
      SET "invalidatedAt" = v_now, "updatedAt" = v_now
      WHERE "userId" = p_target_user_id
        AND "organizationId" = v_org_id
        AND "facilityId" = v_fac_id
        AND "consumedAt" IS NULL
        AND "invalidatedAt" IS NULL;
    ELSE
      UPDATE public."MfaChallenge"
      SET "invalidatedAt" = v_now, "updatedAt" = v_now
      WHERE "userId" = p_target_user_id
        AND "consumedAt" IS NULL
        AND "invalidatedAt" IS NULL;
    END IF;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.invalidate_user_auth_artifacts(text, boolean, boolean, boolean) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.invalidate_user_auth_artifacts(text, boolean, boolean, boolean) FROM "hims_audit_reader"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.invalidate_user_auth_artifacts(text, boolean, boolean, boolean) TO "hims_app"';
  END IF;
END $$;

-- R-02 + F-08: begin_mfa_enrollment locks User first and rejects mismatched factor_id on concurrent
-- first-time enrollment so v2 AAD binding (v2|keyVersion|userId|factorId) can never be corrupted.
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

  PERFORM 1 FROM public."User" u WHERE u."id" = p_user_id FOR UPDATE;

  SELECT * INTO v_existing
  FROM public."UserMfaFactor" f
  WHERE f."userId" = p_user_id
  FOR UPDATE;

  IF FOUND AND v_existing."enabled" = true THEN
    RAISE EXCEPTION 'MFA_ALREADY_ENABLED' USING ERRCODE = 'P0001';
  END IF;

  IF FOUND THEN
    IF v_existing."id" <> p_factor_id THEN
      RAISE EXCEPTION 'MFA_ENROLLMENT_CONFLICT' USING ERRCODE = 'P0001';
    END IF;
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

-- F-01 + F-03 + F-08: activate_mfa_enrollment locks User first, allows attempts <= maxAttempts,
-- and increments User.sessionVersion to immediately revoke pre-MFA password-only sessions.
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
  v_new_ver integer;
  v_len integer := COALESCE(array_length(p_recovery_hashes, 1), 0);
  v_idx integer;
BEGIN
  IF p_step IS NULL OR p_step < 0 THEN
    RAISE EXCEPTION 'Valid non-negative TOTP step required' USING ERRCODE = '22023';
  END IF;
  IF v_len < 1 OR v_len <> COALESCE(array_length(p_recovery_ids, 1), 0) THEN
    RAISE EXCEPTION 'Recovery code arrays must be non-empty and equal length' USING ERRCODE = '22023';
  END IF;

  -- Canonical lock order: User -> MfaChallenge -> UserMfaFactor -> UserMfaRecoveryCode
  SELECT * INTO v_user FROM public."User" u WHERE u."id" = p_user_id FOR UPDATE;
  IF NOT FOUND OR v_user."active" = false THEN
    RAISE EXCEPTION 'Account is inactive' USING ERRCODE = '42501';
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
       OR v_chal."attempts" > v_chal."maxAttempts" THEN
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

  -- Invalidate all other open MFA challenges and revoke pre-MFA password-only sessions (F-03).
  UPDATE public."MfaChallenge"
  SET "consumedAt" = CASE WHEN p_challenge_hash IS NOT NULL AND p_challenge_hash <> '' AND "id" = v_chal."id" THEN v_now ELSE "consumedAt" END,
      "invalidatedAt" = CASE WHEN p_challenge_hash IS NULL OR p_challenge_hash = '' OR "id" <> v_chal."id" THEN v_now ELSE "invalidatedAt" END,
      "updatedAt" = v_now
  WHERE "userId" = p_user_id
    AND "consumedAt" IS NULL
    AND "invalidatedAt" IS NULL;

  UPDATE public."User"
  SET "sessionVersion" = "sessionVersion" + 1,
      "updatedAt" = v_now
  WHERE "id" = p_user_id
  RETURNING "sessionVersion" INTO v_new_ver;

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
  session_version := v_new_ver;
  RETURN NEXT;
END;
$$;

-- F-08 + F-10.8: Legacy param name p_challenge_id matches MfaChallenge.challengeHash (bearer proof).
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
  v_user_id text;
  v_chal public."MfaChallenge"%ROWTYPE;
  v_next integer;
BEGIN
  SELECT c."userId" INTO v_user_id
  FROM public."MfaChallenge" c
  WHERE c."challengeHash" = p_challenge_id;

  IF v_user_id IS NULL THEN
    attempts := 0;
    max_attempts := 5;
    exhausted := true;
    RETURN NEXT;
    RETURN;
  END IF;

  PERFORM 1 FROM public."User" u WHERE u."id" = v_user_id FOR UPDATE;

  SELECT * INTO v_chal
  FROM public."MfaChallenge" c
  WHERE c."challengeHash" = p_challenge_id
    AND c."userId" = v_user_id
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

-- F-01 + F-08 + F-10.8: complete_mfa_challenge_totp locks User -> MfaChallenge -> UserMfaFactor
-- and allows attempts <= maxAttempts so a valid reserved 5th attempt succeeds.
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
  v_user_id text;
  v_chal public."MfaChallenge"%ROWTYPE;
  v_factor public."UserMfaFactor"%ROWTYPE;
  v_user public."User"%ROWTYPE;
BEGIN
  IF p_step IS NULL OR p_step < 0 THEN
    RAISE EXCEPTION 'Valid non-negative TOTP step required' USING ERRCODE = '22023';
  END IF;

  SELECT c."userId" INTO v_user_id
  FROM public."MfaChallenge" c
  WHERE c."challengeHash" = p_challenge_id
    AND c."purpose" = 'LOGIN_MFA';

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'MFA_CHALLENGE_INVALID' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_user FROM public."User" u WHERE u."id" = v_user_id FOR UPDATE;
  IF NOT FOUND OR v_user."active" = false THEN
    RAISE EXCEPTION 'ACCOUNT_DISABLED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_chal
  FROM public."MfaChallenge" c
  WHERE c."challengeHash" = p_challenge_id
    AND c."userId" = v_user_id
    AND c."purpose" = 'LOGIN_MFA'
  FOR UPDATE;

  IF NOT FOUND
     OR v_chal."consumedAt" IS NOT NULL
     OR v_chal."invalidatedAt" IS NOT NULL
     OR v_chal."expiresAt" <= v_now
     OR v_chal."attempts" > v_chal."maxAttempts" THEN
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

-- F-01 + F-08 + F-10.8: complete_mfa_challenge_recovery locks User -> MfaChallenge -> UserMfaFactor -> UserMfaRecoveryCode.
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
  v_user_id text;
  v_chal public."MfaChallenge"%ROWTYPE;
  v_factor public."UserMfaFactor"%ROWTYPE;
  v_rec public."UserMfaRecoveryCode"%ROWTYPE;
  v_user public."User"%ROWTYPE;
BEGIN
  SELECT c."userId" INTO v_user_id
  FROM public."MfaChallenge" c
  WHERE c."challengeHash" = p_challenge_id
    AND c."purpose" = 'LOGIN_MFA';

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'MFA_CHALLENGE_INVALID' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_user FROM public."User" u WHERE u."id" = v_user_id FOR UPDATE;
  IF NOT FOUND OR v_user."active" = false THEN
    RAISE EXCEPTION 'ACCOUNT_DISABLED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_chal
  FROM public."MfaChallenge" c
  WHERE c."challengeHash" = p_challenge_id
    AND c."userId" = v_user_id
    AND c."purpose" = 'LOGIN_MFA'
  FOR UPDATE;

  IF NOT FOUND
     OR v_chal."consumedAt" IS NOT NULL
     OR v_chal."invalidatedAt" IS NOT NULL
     OR v_chal."expiresAt" <= v_now
     OR v_chal."attempts" > v_chal."maxAttempts" THEN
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

-- F-10.1: get_user_mfa_secret_for_disable checks active membership, org, and facility.
CREATE OR REPLACE FUNCTION public.get_user_mfa_secret_for_disable(p_user_id text)
RETURNS TABLE (
  factor_id text,
  encrypted_secret text,
  key_version integer,
  last_used_step bigint,
  password_hash text,
  enabled boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_session_uid text := NULLIF(current_setting('app.current_user_id', true), '');
  v_session_org text := NULLIF(current_setting('app.current_org_id', true), '');
  v_session_fac text := NULLIF(current_setting('app.current_facility_id', true), '');
BEGIN
  IF v_session_uid IS NULL OR v_session_uid <> p_user_id OR v_session_org IS NULL OR v_session_fac IS NULL THEN
    RAISE EXCEPTION 'Unauthorized MFA disable read' USING ERRCODE = '42501';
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
    RAISE EXCEPTION 'Unauthorized MFA disable read' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT f."id", f."encryptedSecret", f."keyVersion", f."lastUsedStep", u."passwordHash", f."enabled"
  FROM public."User" u
  JOIN public."UserMfaFactor" f ON f."userId" = u."id"
  WHERE u."id" = p_user_id
    AND u."active" = true;
END;
$$;

-- F-08: disable_user_mfa locks User -> MfaChallenge -> UserMfaFactor -> UserMfaRecoveryCode.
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

  -- Canonical lock order: User -> MfaChallenge -> UserMfaFactor -> UserMfaRecoveryCode
  PERFORM 1 FROM public."User" u WHERE u."id" = p_user_id FOR UPDATE;

  UPDATE public."MfaChallenge"
  SET "invalidatedAt" = v_now, "updatedAt" = v_now
  WHERE "userId" = p_user_id
    AND "consumedAt" IS NULL
    AND "invalidatedAt" IS NULL;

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

  UPDATE public."User"
  SET "sessionVersion" = "sessionVersion" + 1,
      "updatedAt" = v_now
  WHERE "id" = p_user_id;
END;
$$;

-- F-08: confirm_password_reset_token locks User -> PasswordResetToken -> MfaChallenge.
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
  v_user_id text;
  v_tok public."PasswordResetToken"%ROWTYPE;
  v_user public."User"%ROWTYPE;
  v_org_id text;
  v_fac_id text;
BEGIN
  SELECT t."userId" INTO v_user_id
  FROM public."PasswordResetToken" t
  WHERE t."tokenHash" = p_token_hash;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'PASSWORD_RESET_TOKEN_INVALID' USING ERRCODE = 'P0001';
  END IF;

  -- Canonical lock order: User -> PasswordResetToken -> MfaChallenge
  SELECT * INTO v_user
  FROM public."User" u
  WHERE u."id" = v_user_id
  FOR UPDATE;

  IF NOT FOUND OR v_user."active" = false THEN
    RAISE EXCEPTION 'PASSWORD_RESET_ACCOUNT_DISABLED' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_tok
  FROM public."PasswordResetToken" t
  WHERE t."tokenHash" = p_token_hash
    AND t."userId" = v_user_id
  FOR UPDATE;

  IF NOT FOUND
     OR v_tok."consumedAt" IS NOT NULL
     OR v_tok."invalidatedAt" IS NOT NULL
     OR v_tok."expiresAt" <= v_now
     OR v_tok."attempts" >= v_tok."maxAttempts" THEN
    RAISE EXCEPTION 'PASSWORD_RESET_TOKEN_INVALID' USING ERRCODE = 'P0001';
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
