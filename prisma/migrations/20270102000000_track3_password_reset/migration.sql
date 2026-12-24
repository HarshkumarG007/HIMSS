-- Track 3 / T3.2: Global Self-Service Password Reset Token Table & RPCs (Additive Migration #30)
-- Pre-login global table (NOT tenant-scoped) because multi-org/multi-facility staff share one User
-- credential globally and OtpChallenge enforces NOT NULL tenant columns.
-- Deny-all ENABLE+FORCE RLS with ZERO direct table grants to PUBLIC, hims_app, or hims_audit_reader.
-- Password reset NEVER disables MFA or deletes recovery codes, and bumps User.sessionVersion.

CREATE TABLE "PasswordResetToken" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "tokenHash" VARCHAR(64) NOT NULL,
  "requestIp" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "maxAttempts" INTEGER NOT NULL DEFAULT 5,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "consumedAt" TIMESTAMP(3),
  "invalidatedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "PasswordResetToken_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PassReset_hash_hex" CHECK ("tokenHash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "PassReset_attempts_bounds" CHECK ("attempts" >= 0 AND "maxAttempts" BETWEEN 1 AND 10 AND "attempts" <= "maxAttempts"),
  CONSTRAINT "PassReset_expiry_after_created" CHECK ("expiresAt" > "createdAt"),
  CONSTRAINT "PassReset_single_terminal" CHECK ("consumedAt" IS NULL OR "invalidatedAt" IS NULL)
);

CREATE UNIQUE INDEX "PassReset_hash_key" ON "PasswordResetToken"("tokenHash");
CREATE INDEX "PassReset_user_exp_idx" ON "PasswordResetToken"("userId", "expiresAt");

ALTER TABLE "PasswordResetToken"
  ADD CONSTRAINT "PasswordResetToken_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PasswordResetToken" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PasswordResetToken" FORCE ROW LEVEL SECURITY;
CREATE POLICY "deny_all_passwordresettoken"
  ON "PasswordResetToken"
  FOR ALL
  USING (false)
  WITH CHECK (false);

REVOKE ALL ON TABLE "PasswordResetToken" FROM PUBLIC;

-- Issues a single active password reset token if and only if an active User exists for p_email.
-- Invalidates prior open tokens for that user. Returns 0 rows for unknown/inactive accounts.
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
  v_user public."User"%ROWTYPE;
  v_org_id text;
  v_fac_id text;
BEGIN
  IF p_expires_at <= CURRENT_TIMESTAMP THEN
    RAISE EXCEPTION 'Password reset expiry must be in the future' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_user
  FROM public."User" u
  WHERE lower(u."email") = lower(trim(p_email))
    AND u."active" = true
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  UPDATE public."PasswordResetToken"
  SET "invalidatedAt" = CURRENT_TIMESTAMP, "updatedAt" = CURRENT_TIMESTAMP
  WHERE "userId" = v_user."id"
    AND "consumedAt" IS NULL
    AND "invalidatedAt" IS NULL;

  INSERT INTO public."PasswordResetToken" (
    "id", "userId", "tokenHash", "requestIp", "attempts", "maxAttempts",
    "expiresAt", "createdAt", "updatedAt"
  ) VALUES (
    p_id, v_user."id", p_token_hash, COALESCE(NULLIF(trim(p_request_ip), ''), 'unknown'),
    0, 5, p_expires_at, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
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

-- Atomically consumes a valid single-use reset token, updates passwordHash, invalidates sibling
-- tokens, and increments sessionVersion (revoking all sessions across all orgs/facilities).
-- Explicitly NEVER touches UserMfaFactor, UserMfaRecoveryCode, or MfaChallenge.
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
     OR v_tok."expiresAt" <= CURRENT_TIMESTAMP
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
  SET "consumedAt" = CURRENT_TIMESTAMP, "updatedAt" = CURRENT_TIMESTAMP
  WHERE "id" = v_tok."id";

  UPDATE public."PasswordResetToken"
  SET "invalidatedAt" = CURRENT_TIMESTAMP, "updatedAt" = CURRENT_TIMESTAMP
  WHERE "userId" = v_user."id"
    AND "id" <> v_tok."id"
    AND "consumedAt" IS NULL
    AND "invalidatedAt" IS NULL;

  UPDATE public."User"
  SET "passwordHash" = p_new_password_hash,
      "sessionVersion" = "sessionVersion" + 1,
      "updatedAt" = CURRENT_TIMESTAMP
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

REVOKE ALL ON FUNCTION public.request_password_reset_token(text,text,text,text,timestamp) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.confirm_password_reset_token(text,text) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.request_password_reset_token(text,text,text,text,timestamp) TO "hims_app"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.confirm_password_reset_token(text,text) TO "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.request_password_reset_token(text,text,text,text,timestamp) FROM "hims_audit_reader"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.confirm_password_reset_token(text,text) FROM "hims_audit_reader"';
  END IF;
END $$;
