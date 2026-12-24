-- Track 3 / T3.1: Encrypted TOTP STAFF_MFA (Additive Migration #29)
-- Global per-user MFA tables with ENABLE+FORCE RLS deny-all policies and ZERO direct grants
-- to PUBLIC, hims_app, or hims_audit_reader. Access is strictly mediated through narrow,
-- pinned SECURITY DEFINER RPCs. Zero plaintext TOTP secrets or recovery codes ever stored.

ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS "mfaGraceStartedAt" TIMESTAMP(3);

-- Anchor existing ADMIN accounts to NOW() so migration does not lock out active environments.
UPDATE "User"
SET "mfaGraceStartedAt" = CURRENT_TIMESTAMP
WHERE "role" = 'ADMIN'
  AND "mfaGraceStartedAt" IS NULL;

CREATE TABLE "UserMfaFactor" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "encryptedSecret" TEXT NOT NULL,
  "keyVersion" INTEGER NOT NULL DEFAULT 1,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "enrolledAt" TIMESTAMP(3),
  "lastUsedStep" BIGINT,
  "disabledAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "UserMfaFactor_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MfaFactor_secret_v1" CHECK ("encryptedSecret" ~ '^v1:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$'),
  CONSTRAINT "MfaFactor_key_ver_pos" CHECK ("keyVersion" >= 1),
  CONSTRAINT "MfaFactor_enabled_enrolled" CHECK ("enabled" = false OR "enrolledAt" IS NOT NULL)
);

CREATE UNIQUE INDEX "UserMfaFactor_userId_key" ON "UserMfaFactor"("userId");

ALTER TABLE "UserMfaFactor"
  ADD CONSTRAINT "UserMfaFactor_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "UserMfaRecoveryCode" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "factorId" TEXT NOT NULL,
  "codeHash" VARCHAR(64) NOT NULL,
  "usedAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "UserMfaRecoveryCode_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MfaRecov_hash_hex" CHECK ("codeHash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "MfaRecov_single_terminal" CHECK ("usedAt" IS NULL OR "revokedAt" IS NULL)
);

CREATE UNIQUE INDEX "MfaRecov_factor_hash_key" ON "UserMfaRecoveryCode"("factorId", "codeHash");
CREATE INDEX "MfaRecov_user_state_idx" ON "UserMfaRecoveryCode"("userId", "usedAt", "revokedAt");

ALTER TABLE "UserMfaRecoveryCode"
  ADD CONSTRAINT "UserMfaRecoveryCode_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "UserMfaRecoveryCode_factorId_fkey"
    FOREIGN KEY ("factorId") REFERENCES "UserMfaFactor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "MfaChallenge" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "role" "UserRole" NOT NULL,
  "challengeHash" VARCHAR(64) NOT NULL,
  "purpose" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "maxAttempts" INTEGER NOT NULL DEFAULT 5,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "consumedAt" TIMESTAMP(3),
  "invalidatedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "MfaChallenge_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MfaChal_purpose_valid" CHECK ("purpose" IN ('LOGIN_MFA', 'ENROLL_REQUIRED')),
  CONSTRAINT "MfaChal_hash_hex" CHECK ("challengeHash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "MfaChal_attempts_bounds" CHECK ("attempts" >= 0 AND "maxAttempts" BETWEEN 1 AND 10 AND "attempts" <= "maxAttempts"),
  CONSTRAINT "MfaChal_expiry_after_created" CHECK ("expiresAt" > "createdAt"),
  CONSTRAINT "MfaChal_single_terminal" CHECK ("consumedAt" IS NULL OR "invalidatedAt" IS NULL)
);

CREATE UNIQUE INDEX "MfaChal_hash_key" ON "MfaChallenge"("challengeHash");
CREATE INDEX "MfaChal_user_purp_exp_idx" ON "MfaChallenge"("userId", "purpose", "expiresAt");

ALTER TABLE "MfaChallenge"
  ADD CONSTRAINT "MfaChallenge_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Deny-all FORCE RLS: zero direct table access for non-owners; RPCs only.
ALTER TABLE "UserMfaFactor" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "UserMfaFactor" FORCE ROW LEVEL SECURITY;
CREATE POLICY "deny_all_usermfafactor" ON "UserMfaFactor" FOR ALL USING (false) WITH CHECK (false);

ALTER TABLE "UserMfaRecoveryCode" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "UserMfaRecoveryCode" FORCE ROW LEVEL SECURITY;
CREATE POLICY "deny_all_usermfarecoverycode" ON "UserMfaRecoveryCode" FOR ALL USING (false) WITH CHECK (false);

ALTER TABLE "MfaChallenge" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MfaChallenge" FORCE ROW LEVEL SECURITY;
CREATE POLICY "deny_all_mfachallenge" ON "MfaChallenge" FOR ALL USING (false) WITH CHECK (false);

REVOKE ALL ON TABLE "UserMfaFactor", "UserMfaRecoveryCode", "MfaChallenge" FROM PUBLIC;

-- Helper: returns non-secret MFA enrollment status for a user (0 ciphertext, 0 hashes).
CREATE OR REPLACE FUNCTION public.get_user_mfa_status(p_user_id text)
RETURNS TABLE (
  mfa_enabled boolean,
  enrolled_at timestamp(3),
  unused_recovery_count integer,
  mfa_grace_started_at timestamp(3)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN QUERY
  SELECT
    COALESCE(f."enabled", false) AS mfa_enabled,
    f."enrolledAt" AS enrolled_at,
    (
      SELECT count(*)::integer
      FROM public."UserMfaRecoveryCode" rc
      WHERE rc."userId" = u."id"
        AND rc."factorId" = f."id"
        AND rc."usedAt" IS NULL
        AND rc."revokedAt" IS NULL
    ) AS unused_recovery_count,
    u."mfaGraceStartedAt" AS mfa_grace_started_at
  FROM public."User" u
  LEFT JOIN public."UserMfaFactor" f ON f."userId" = u."id"
  WHERE u."id" = p_user_id;
END;
$$;

-- Creates a single-use MFA challenge bound to the verified (user, org, facility, role).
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
BEGIN
  IF p_purpose NOT IN ('LOGIN_MFA', 'ENROLL_REQUIRED') THEN
    RAISE EXCEPTION 'Invalid MFA challenge purpose' USING ERRCODE = '22023';
  END IF;
  IF p_expires_at <= CURRENT_TIMESTAMP THEN
    RAISE EXCEPTION 'MFA challenge expiry must be in the future' USING ERRCODE = '22023';
  END IF;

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
  SET "invalidatedAt" = CURRENT_TIMESTAMP, "updatedAt" = CURRENT_TIMESTAMP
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
    p_expires_at, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  );
END;
$$;

-- Stores/replaces a pending (enabled=false) encrypted TOTP factor for either the authenticated
-- session owner OR a valid ENROLL_REQUIRED challenge holder.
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
  v_session_uid text := NULLIF(current_setting('app.current_user_id', true), '');
  v_authorized boolean := false;
  v_email text;
  v_existing public."UserMfaFactor"%ROWTYPE;
BEGIN
  IF p_challenge_hash IS NOT NULL AND p_challenge_hash <> '' THEN
    IF EXISTS (
      SELECT 1
      FROM public."MfaChallenge" c
      JOIN public."User" u ON u."id" = c."userId" AND u."active" = true
      WHERE c."challengeHash" = p_challenge_hash
        AND c."userId" = p_user_id
        AND c."purpose" = 'ENROLL_REQUIRED'
        AND c."consumedAt" IS NULL
        AND c."invalidatedAt" IS NULL
        AND c."expiresAt" > CURRENT_TIMESTAMP
        AND c."attempts" < c."maxAttempts"
    ) THEN
      v_authorized := true;
    END IF;
  ELSIF v_session_uid IS NOT NULL AND v_session_uid = p_user_id THEN
    IF EXISTS (SELECT 1 FROM public."User" u WHERE u."id" = p_user_id AND u."active" = true) THEN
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
        "updatedAt" = CURRENT_TIMESTAMP
    WHERE "id" = v_existing."id";
    factor_id := v_existing."id";
  ELSE
    INSERT INTO public."UserMfaFactor" (
      "id", "userId", "encryptedSecret", "keyVersion", "enabled", "createdAt", "updatedAt"
    ) VALUES (
      p_factor_id, p_user_id, p_encrypted_secret, p_key_version, false, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    );
    factor_id := p_factor_id;
  END IF;

  SELECT u."email" INTO v_email FROM public."User" u WHERE u."id" = p_user_id;
  user_email := v_email;
  RETURN NEXT;
END;
$$;

-- Reads the pending unenabled encrypted TOTP secret for enrollment confirmation.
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
  v_session_uid text := NULLIF(current_setting('app.current_user_id', true), '');
  v_challenge_id text := NULL;
BEGIN
  IF p_challenge_hash IS NOT NULL AND p_challenge_hash <> '' THEN
    SELECT c."id" INTO v_challenge_id
    FROM public."MfaChallenge" c
    JOIN public."User" u ON u."id" = c."userId" AND u."active" = true
    WHERE c."challengeHash" = p_challenge_hash
      AND c."userId" = p_user_id
      AND c."purpose" = 'ENROLL_REQUIRED'
      AND c."consumedAt" IS NULL
      AND c."invalidatedAt" IS NULL
      AND c."expiresAt" > CURRENT_TIMESTAMP
      AND c."attempts" < c."maxAttempts";
    IF v_challenge_id IS NULL THEN
      RAISE EXCEPTION 'Invalid or expired MFA enrollment challenge' USING ERRCODE = '42501';
    END IF;
  ELSIF v_session_uid IS NULL OR v_session_uid <> p_user_id THEN
    RAISE EXCEPTION 'Unauthorized MFA enrollment read' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT f."id", f."encryptedSecret", f."keyVersion", v_challenge_id
  FROM public."UserMfaFactor" f
  WHERE f."userId" = p_user_id
    AND f."enabled" = false;
END;
$$;

-- Atomically activates a pending MFA factor, stores hashed single-use recovery codes,
-- and consumes any ENROLL_REQUIRED challenge.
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
  v_session_uid text := NULLIF(current_setting('app.current_user_id', true), '');
  v_chal public."MfaChallenge"%ROWTYPE;
  v_factor public."UserMfaFactor"%ROWTYPE;
  v_user public."User"%ROWTYPE;
  v_len integer := COALESCE(array_length(p_recovery_hashes, 1), 0);
  v_idx integer;
BEGIN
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
       OR v_chal."expiresAt" <= CURRENT_TIMESTAMP
       OR v_chal."attempts" >= v_chal."maxAttempts" THEN
      RAISE EXCEPTION 'MFA_CHALLENGE_INVALID' USING ERRCODE = 'P0001';
    END IF;
  ELSIF v_session_uid IS NULL OR v_session_uid <> p_user_id THEN
    RAISE EXCEPTION 'Unauthorized MFA activation' USING ERRCODE = '42501';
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
      "enrolledAt" = CURRENT_TIMESTAMP,
      "lastUsedStep" = p_step,
      "disabledAt" = NULL,
      "updatedAt" = CURRENT_TIMESTAMP
  WHERE "id" = v_factor."id";

  UPDATE public."UserMfaRecoveryCode"
  SET "revokedAt" = CURRENT_TIMESTAMP
  WHERE "userId" = p_user_id
    AND "usedAt" IS NULL
    AND "revokedAt" IS NULL;

  FOR v_idx IN 1..v_len LOOP
    INSERT INTO public."UserMfaRecoveryCode" (
      "id", "userId", "factorId", "codeHash", "createdAt"
    ) VALUES (
      p_recovery_ids[v_idx], p_user_id, v_factor."id", p_recovery_hashes[v_idx], CURRENT_TIMESTAMP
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
    SET "consumedAt" = CURRENT_TIMESTAMP, "updatedAt" = CURRENT_TIMESTAMP
    WHERE "id" = v_chal."id";
    organization_id := v_chal."organizationId";
    facility_id := v_chal."facilityId";
    role := v_chal."role";
  ELSE
    organization_id := NULLIF(current_setting('app.current_org_id', true), '');
    facility_id := NULLIF(current_setting('app.current_facility_id', true), '');
    role := v_user."role";
  END IF;

  user_name := v_user."name";
  user_email := v_user."email";
  session_version := v_user."sessionVersion";
  RETURN NEXT;
END;
$$;

-- Reads active LOGIN_MFA challenge + encrypted factor material for Node-side verification.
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
  JOIN public."User" u ON u."id" = c."userId"
  JOIN public."UserMfaFactor" f ON f."userId" = c."userId" AND f."enabled" = true
  WHERE c."challengeHash" = p_challenge_hash
    AND c."purpose" = 'LOGIN_MFA'
    AND c."consumedAt" IS NULL
    AND c."invalidatedAt" IS NULL
    AND c."expiresAt" > CURRENT_TIMESTAMP
    AND c."attempts" < c."maxAttempts";
END;
$$;

-- Increments attempt count in its own committed transaction (immune to 401/429 rollbacks).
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
  v_chal public."MfaChallenge"%ROWTYPE;
  v_next integer;
BEGIN
  SELECT * INTO v_chal
  FROM public."MfaChallenge" c
  WHERE c."id" = p_challenge_id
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
      "invalidatedAt" = CASE WHEN v_next >= v_chal."maxAttempts" THEN CURRENT_TIMESTAMP ELSE NULL END,
      "updatedAt" = CURRENT_TIMESTAMP
  WHERE "id" = v_chal."id";

  attempts := v_next;
  max_attempts := v_chal."maxAttempts";
  exhausted := v_next >= v_chal."maxAttempts";
  RETURN NEXT;
END;
$$;

-- Atomically locks challenge + factor, checks non-replay lastUsedStep, consumes challenge.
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
  v_chal public."MfaChallenge"%ROWTYPE;
  v_factor public."UserMfaFactor"%ROWTYPE;
  v_user public."User"%ROWTYPE;
BEGIN
  SELECT * INTO v_chal
  FROM public."MfaChallenge" c
  WHERE c."id" = p_challenge_id
    AND c."purpose" = 'LOGIN_MFA'
  FOR UPDATE;

  IF NOT FOUND
     OR v_chal."consumedAt" IS NOT NULL
     OR v_chal."invalidatedAt" IS NOT NULL
     OR v_chal."expiresAt" <= CURRENT_TIMESTAMP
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
  SET "lastUsedStep" = p_step, "updatedAt" = CURRENT_TIMESTAMP
  WHERE "id" = v_factor."id";

  UPDATE public."MfaChallenge"
  SET "consumedAt" = CURRENT_TIMESTAMP, "updatedAt" = CURRENT_TIMESTAMP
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

-- Atomically locks challenge + recovery code row, marks recovery code used, consumes challenge.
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
  v_chal public."MfaChallenge"%ROWTYPE;
  v_factor public."UserMfaFactor"%ROWTYPE;
  v_rec public."UserMfaRecoveryCode"%ROWTYPE;
  v_user public."User"%ROWTYPE;
BEGIN
  SELECT * INTO v_chal
  FROM public."MfaChallenge" c
  WHERE c."id" = p_challenge_id
    AND c."purpose" = 'LOGIN_MFA'
  FOR UPDATE;

  IF NOT FOUND
     OR v_chal."consumedAt" IS NOT NULL
     OR v_chal."invalidatedAt" IS NOT NULL
     OR v_chal."expiresAt" <= CURRENT_TIMESTAMP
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
  SET "usedAt" = CURRENT_TIMESTAMP
  WHERE "id" = v_rec."id";

  UPDATE public."MfaChallenge"
  SET "consumedAt" = CURRENT_TIMESTAMP, "updatedAt" = CURRENT_TIMESTAMP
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

-- Reads password hash + encrypted factor strictly for the authenticated session owner to disable MFA.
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
BEGIN
  IF v_session_uid IS NULL OR v_session_uid <> p_user_id THEN
    RAISE EXCEPTION 'Unauthorized MFA disable read' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    f."id",
    f."encryptedSecret",
    f."keyVersion",
    f."lastUsedStep",
    u."passwordHash",
    f."enabled"
  FROM public."User" u
  JOIN public."UserMfaFactor" f ON f."userId" = u."id"
  WHERE u."id" = p_user_id
    AND u."active" = true;
END;
$$;

-- Disables MFA atomically after TOTP or recovery verification, revokes unused recovery codes,
-- and bumps sessionVersion so all active sessions must re-authenticate.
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
  v_session_uid text := NULLIF(current_setting('app.current_user_id', true), '');
  v_factor public."UserMfaFactor"%ROWTYPE;
  v_rec public."UserMfaRecoveryCode"%ROWTYPE;
BEGIN
  IF v_session_uid IS NULL OR v_session_uid <> p_user_id THEN
    RAISE EXCEPTION 'Unauthorized MFA disable' USING ERRCODE = '42501';
  END IF;

  IF p_used_step IS NULL AND (p_recovery_code_hash IS NULL OR p_recovery_code_hash = '') THEN
    RAISE EXCEPTION 'TOTP step or recovery code hash required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_factor
  FROM public."UserMfaFactor" f
  WHERE f."id" = p_factor_id AND f."userId" = p_user_id AND f."enabled" = true
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'MFA_FACTOR_DISABLED' USING ERRCODE = 'P0001';
  END IF;

  IF p_used_step IS NOT NULL THEN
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
    SET "usedAt" = CURRENT_TIMESTAMP
    WHERE "id" = v_rec."id";
  END IF;

  UPDATE public."UserMfaFactor"
  SET "enabled" = false,
      "disabledAt" = CURRENT_TIMESTAMP,
      "lastUsedStep" = COALESCE(p_used_step, "lastUsedStep"),
      "updatedAt" = CURRENT_TIMESTAMP
  WHERE "id" = v_factor."id";

  UPDATE public."UserMfaRecoveryCode"
  SET "revokedAt" = CURRENT_TIMESTAMP
  WHERE "userId" = p_user_id
    AND "usedAt" IS NULL
    AND "revokedAt" IS NULL;

  UPDATE public."User"
  SET "sessionVersion" = "sessionVersion" + 1,
      "updatedAt" = CURRENT_TIMESTAMP
  WHERE "id" = p_user_id;
END;
$$;

-- Reads non-secret metadata for an active ENROLL_REQUIRED challenge (never returns secrets/passwords).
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
BEGIN
  RETURN QUERY
  SELECT c."id", c."userId", c."organizationId", c."facilityId", c."role"
  FROM public."MfaChallenge" c
  JOIN public."User" u ON u."id" = c."userId" AND u."active" = true
  WHERE c."challengeHash" = p_challenge_hash
    AND c."purpose" = 'ENROLL_REQUIRED'
    AND c."consumedAt" IS NULL
    AND c."invalidatedAt" IS NULL
    AND c."expiresAt" > CURRENT_TIMESTAMP
    AND c."attempts" < c."maxAttempts";
END;
$$;

-- Lock down all 12 MFA SECURITY DEFINER helpers: hims_app EXECUTE only, zero PUBLIC/hims_audit_reader.
REVOKE ALL ON FUNCTION public.get_user_mfa_status(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.read_enroll_mfa_challenge(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_mfa_challenge(text,text,text,text,"UserRole",text,text,timestamp) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.begin_mfa_enrollment(text,text,text,integer,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_pending_mfa_secret(text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.activate_mfa_enrollment(text,text,bigint,text[],text[],text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.read_mfa_challenge_material(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_mfa_challenge_failure(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.complete_mfa_challenge_totp(text,bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.complete_mfa_challenge_recovery(text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_user_mfa_secret_for_disable(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.disable_user_mfa(text,text,bigint,text) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.get_user_mfa_status(text) TO "hims_app"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.read_enroll_mfa_challenge(text) TO "hims_app"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.create_mfa_challenge(text,text,text,text,"UserRole",text,text,timestamp) TO "hims_app"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.begin_mfa_enrollment(text,text,text,integer,text) TO "hims_app"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.get_pending_mfa_secret(text,text) TO "hims_app"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.activate_mfa_enrollment(text,text,bigint,text[],text[],text) TO "hims_app"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.read_mfa_challenge_material(text) TO "hims_app"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.record_mfa_challenge_failure(text) TO "hims_app"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.complete_mfa_challenge_totp(text,bigint) TO "hims_app"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.complete_mfa_challenge_recovery(text,text) TO "hims_app"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.get_user_mfa_secret_for_disable(text) TO "hims_app"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.disable_user_mfa(text,text,bigint,text) TO "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.get_user_mfa_status(text) FROM "hims_audit_reader"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.read_enroll_mfa_challenge(text) FROM "hims_audit_reader"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.create_mfa_challenge(text,text,text,text,"UserRole",text,text,timestamp) FROM "hims_audit_reader"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.begin_mfa_enrollment(text,text,text,integer,text) FROM "hims_audit_reader"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.get_pending_mfa_secret(text,text) FROM "hims_audit_reader"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.activate_mfa_enrollment(text,text,bigint,text[],text[],text) FROM "hims_audit_reader"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.read_mfa_challenge_material(text) FROM "hims_audit_reader"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.record_mfa_challenge_failure(text) FROM "hims_audit_reader"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.complete_mfa_challenge_totp(text,bigint) FROM "hims_audit_reader"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.complete_mfa_challenge_recovery(text,text) FROM "hims_audit_reader"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.get_user_mfa_secret_for_disable(text) FROM "hims_audit_reader"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.disable_user_mfa(text,text,bigint,text) FROM "hims_audit_reader"';
  END IF;
END $$;
