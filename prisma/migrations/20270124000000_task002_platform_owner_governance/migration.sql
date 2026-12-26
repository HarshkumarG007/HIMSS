-- TASK 002 / 002.1: Platform Owner Security & Zero-Trust Feature Governance (Migration #52)
-- Strictly non-clinical control plane. Zero PHI columns. Zero foreign keys to
-- Patient, Consultation, MentalHealthNote, Bill, or hospital User tables.
-- Isolated by dedicated PostgreSQL login role `hims_platform` + active-principal RLS GUCs.
-- NOTE: Because FORCE ROW LEVEL SECURITY applies to table owners, the migration owner executing
-- SECURITY DEFINER RPCs/triggers must hold BYPASSRLS or superuser (true on Neon `neondb_owner`).
-- NOT applied to Neon production (16) or himss2-dev (51) by this file alone.

CREATE TYPE "PlatformRole" AS ENUM ('PLATFORM_OWNER', 'PLATFORM_SECURITY_APPROVER');
CREATE TYPE "PlatformPrincipalStatus" AS ENUM ('ACTIVE', 'LOCKED', 'DISABLED');
CREATE TYPE "PlatformApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'EXECUTED');
CREATE TYPE "PlatformAuditOutcome" AS ENUM ('ALLOWED', 'DENIED', 'LOCKED');

CREATE TABLE "PlatformOwner" (
  "id" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "displayName" TEXT NOT NULL,
  "passwordHash" TEXT NOT NULL,
  "role" "PlatformRole" NOT NULL DEFAULT 'PLATFORM_OWNER',
  "status" "PlatformPrincipalStatus" NOT NULL DEFAULT 'ACTIVE',
  "sessionVersion" INTEGER NOT NULL DEFAULT 1,
  "totpSecretEnc" TEXT,
  "totpKeyVersion" INTEGER NOT NULL DEFAULT 2,
  "totpLastStep" BIGINT,
  "mfaEnrolledAt" TIMESTAMP(3),
  "recoveryCodesJson" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "passkeyCredentialJson" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "failedLoginCount" INTEGER NOT NULL DEFAULT 0,
  "lockedUntil" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PlatformOwner_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PlatOwner_email_lower" CHECK ("email" = lower("email") AND char_length("email") >= 5),
  CONSTRAINT "PlatOwner_sess_ver_pos" CHECK ("sessionVersion" >= 1),
  CONSTRAINT "PlatOwner_fail_nonneg" CHECK ("failedLoginCount" >= 0),
  CONSTRAINT "PlatOwner_recovery_arr" CHECK (jsonb_typeof("recoveryCodesJson") = 'array'),
  CONSTRAINT "PlatOwner_passkey_arr" CHECK (jsonb_typeof("passkeyCredentialJson") = 'array')
);
CREATE UNIQUE INDEX "PlatformOwner_email_key" ON "PlatformOwner"("email");

CREATE TABLE "PlatformMfaChallenge" (
  "id" TEXT NOT NULL,
  "tokenHash" VARCHAR(64) NOT NULL,
  "principalId" TEXT NOT NULL,
  "purpose" VARCHAR(32) NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "maxAttempts" INTEGER NOT NULL DEFAULT 5,
  "consumedAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlatformMfaChallenge_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PlatformMfaChallenge_principalId_fkey" FOREIGN KEY ("principalId") REFERENCES "PlatformOwner"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PlatMfaChal_purpose_valid" CHECK ("purpose" IN ('LOGIN', 'STEP_UP', 'PASSKEY_LOGIN')),
  CONSTRAINT "PlatMfaChal_hash_hex" CHECK ("tokenHash" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "PlatMfaChal_attempts_bounds" CHECK ("attempts" >= 0 AND "maxAttempts" BETWEEN 1 AND 10 AND "attempts" <= "maxAttempts"),
  CONSTRAINT "PlatMfaChal_exp_after_created" CHECK ("expiresAt" > "createdAt")
);
CREATE UNIQUE INDEX "PlatformMfaChallenge_tokenHash_key" ON "PlatformMfaChallenge"("tokenHash");
CREATE INDEX "PlatMfaChal_principal_exp_idx" ON "PlatformMfaChallenge"("principalId", "expiresAt");

CREATE TABLE "PlatformSession" (
  "id" TEXT NOT NULL,
  "principalId" TEXT NOT NULL,
  "tokenHash" VARCHAR(64) NOT NULL,
  "deviceLabel" TEXT NOT NULL DEFAULT 'Browser Session',
  "userAgentHash" VARCHAR(64),
  "ipHash" VARCHAR(64),
  "stepUpVerifiedAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlatformSession_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PlatformSession_principalId_fkey" FOREIGN KEY ("principalId") REFERENCES "PlatformOwner"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PlatSess_hash_hex" CHECK ("tokenHash" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "PlatSess_exp_after_created" CHECK ("expiresAt" > "createdAt")
);
CREATE UNIQUE INDEX "PlatformSession_tokenHash_key" ON "PlatformSession"("tokenHash");
CREATE INDEX "PlatSess_principal_active_idx" ON "PlatformSession"("principalId", "revokedAt", "expiresAt");

CREATE TABLE "PlatformFeaturePolicy" (
  "featureKey" VARCHAR(64) NOT NULL,
  "title" TEXT NOT NULL,
  "domain" TEXT NOT NULL,
  "clinicalValidationRequired" BOOLEAN NOT NULL DEFAULT true,
  "regulatoryGateRequired" BOOLEAN NOT NULL DEFAULT true,
  "releaseGateApproved" BOOLEAN NOT NULL DEFAULT false,
  "devEnabled" BOOLEAN NOT NULL DEFAULT false,
  "demoEnabled" BOOLEAN NOT NULL DEFAULT false,
  "pilotEnabled" BOOLEAN NOT NULL DEFAULT false,
  "prodEnabled" BOOLEAN NOT NULL DEFAULT false,
  "killSwitchActive" BOOLEAN NOT NULL DEFAULT false,
  "allowedOrgIdsJson" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "allowedRolesJson" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "reviewExpiresAt" TIMESTAMP(3),
  "clinicalApprovalRef" TEXT,
  "regulatoryApprovalRef" TEXT,
  "updatedByPrincipalId" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PlatformFeaturePolicy_pkey" PRIMARY KEY ("featureKey"),
  CONSTRAINT "PlatformFeaturePolicy_updatedByPrincipalId_fkey" FOREIGN KEY ("updatedByPrincipalId") REFERENCES "PlatformOwner"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "PlatFeat_key_format" CHECK ("featureKey" ~ '^[a-z][a-z0-9_]{2,63}$'),
  CONSTRAINT "PlatFeat_version_pos" CHECK ("version" >= 1),
  CONSTRAINT "PlatFeat_orgs_arr" CHECK (jsonb_typeof("allowedOrgIdsJson") = 'array'),
  CONSTRAINT "PlatFeat_roles_arr" CHECK (jsonb_typeof("allowedRolesJson") = 'array'),
  CONSTRAINT "PlatFeat_prod_requires_gate" CHECK (
    "prodEnabled" = false OR (
      "releaseGateApproved" = true
      AND "killSwitchActive" = false
      AND "reviewExpiresAt" IS NOT NULL
      AND jsonb_array_length("allowedOrgIdsJson") > 0
      AND jsonb_array_length("allowedRolesJson") > 0
      AND ("clinicalValidationRequired" = false OR ("clinicalApprovalRef" IS NOT NULL AND char_length(btrim("clinicalApprovalRef")) >= 5))
      AND ("regulatoryGateRequired" = false OR ("regulatoryApprovalRef" IS NOT NULL AND char_length(btrim("regulatoryApprovalRef")) >= 5))
    )
  ),
  CONSTRAINT "PlatFeat_pilot_requires_clear_kill" CHECK (
    "pilotEnabled" = false OR (
      "killSwitchActive" = false
      AND "releaseGateApproved" = true
      AND "reviewExpiresAt" IS NOT NULL
      AND jsonb_array_length("allowedOrgIdsJson") > 0
      AND jsonb_array_length("allowedRolesJson") > 0
      AND ("clinicalValidationRequired" = false OR ("clinicalApprovalRef" IS NOT NULL AND char_length(btrim("clinicalApprovalRef")) >= 5))
      AND ("regulatoryGateRequired" = false OR ("regulatoryApprovalRef" IS NOT NULL AND char_length(btrim("regulatoryApprovalRef")) >= 5))
    )
  )
);

CREATE TABLE "PlatformGlobalLockdown" (
  "id" INTEGER NOT NULL DEFAULT 1,
  "active" BOOLEAN NOT NULL DEFAULT false,
  "reason" TEXT,
  "activatedById" TEXT,
  "activatedAt" TIMESTAMP(3),
  "version" INTEGER NOT NULL DEFAULT 1,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PlatformGlobalLockdown_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PlatformGlobalLockdown_activatedById_fkey" FOREIGN KEY ("activatedById") REFERENCES "PlatformOwner"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "PlatLock_singleton" CHECK ("id" = 1),
  CONSTRAINT "PlatLock_version_pos" CHECK ("version" >= 1),
  CONSTRAINT "PlatLock_reason_when_active" CHECK ("active" = false OR ("reason" IS NOT NULL AND char_length(btrim("reason")) >= 5))
);

CREATE TABLE "PlatformApprovalRequest" (
  "id" TEXT NOT NULL,
  "actionType" VARCHAR(64) NOT NULL,
  "targetFeatureKey" VARCHAR(64),
  "payloadJson" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "reason" TEXT NOT NULL,
  "status" "PlatformApprovalStatus" NOT NULL DEFAULT 'PENDING',
  "requesterPrincipalId" TEXT NOT NULL,
  "approverPrincipalId" TEXT,
  "decisionNote" TEXT,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "decidedAt" TIMESTAMP(3),
  "executedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlatformApprovalRequest_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PlatformApprovalRequest_requesterPrincipalId_fkey" FOREIGN KEY ("requesterPrincipalId") REFERENCES "PlatformOwner"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PlatformApprovalRequest_approverPrincipalId_fkey" FOREIGN KEY ("approverPrincipalId") REFERENCES "PlatformOwner"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PlatAppr_action_valid" CHECK ("actionType" IN (
    'RELEASE_GATE_ENABLE_PROD',
    'RELEASE_GLOBAL_LOCKDOWN',
    'ASSIGN_CLINICAL_APPROVAL_REF',
    'ASSIGN_REGULATORY_APPROVAL_REF'
  )),
  CONSTRAINT "PlatAppr_no_self_approval" CHECK ("approverPrincipalId" IS NULL OR "approverPrincipalId" <> "requesterPrincipalId"),
  CONSTRAINT "PlatAppr_decided_fields" CHECK (
    "status" NOT IN ('APPROVED', 'REJECTED', 'EXECUTED')
    OR ("approverPrincipalId" IS NOT NULL AND "decidedAt" IS NOT NULL AND "decisionNote" IS NOT NULL AND char_length(btrim("decisionNote")) >= 5)
  ),
  CONSTRAINT "PlatAppr_executed_fields" CHECK ("status" <> 'EXECUTED' OR "executedAt" IS NOT NULL),
  CONSTRAINT "PlatAppr_payload_obj" CHECK (jsonb_typeof("payloadJson") = 'object'),
  CONSTRAINT "PlatAppr_reason_len" CHECK (char_length(btrim("reason")) >= 5),
  CONSTRAINT "PlatAppr_exp_after_created" CHECK ("expiresAt" > "createdAt")
);
CREATE INDEX "PlatAppr_status_exp_idx" ON "PlatformApprovalRequest"("status", "expiresAt");
CREATE INDEX "PlatAppr_req_status_idx" ON "PlatformApprovalRequest"("requesterPrincipalId", "status");

CREATE TABLE "PlatformAuditChainState" (
  "id" INTEGER NOT NULL DEFAULT 1,
  "lastSeq" BIGINT NOT NULL DEFAULT 0,
  "highWaterSeq" BIGINT NOT NULL DEFAULT 0,
  "lastHash" VARCHAR(64) NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PlatformAuditChainState_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PlatAuditChain_singleton" CHECK ("id" = 1),
  CONSTRAINT "PlatAuditChain_hwm_ge_last" CHECK ("highWaterSeq" >= "lastSeq" AND "highWaterSeq" >= 0),
  CONSTRAINT "PlatAuditChain_hash_hex" CHECK ("lastHash" ~ '^[a-f0-9]{64}$')
);

CREATE TABLE "PlatformAuditEvent" (
  "id" TEXT NOT NULL,
  "seq" BIGSERIAL NOT NULL,
  "principalId" TEXT,
  "action" VARCHAR(96) NOT NULL,
  "targetType" VARCHAR(64) NOT NULL,
  "targetId" VARCHAR(128),
  "outcome" "PlatformAuditOutcome" NOT NULL,
  "reason" TEXT,
  "detailsJson" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "prevHash" VARCHAR(64) NOT NULL,
  "recordHash" VARCHAR(64) NOT NULL,
  "hashVersion" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlatformAuditEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PlatformAuditEvent_principalId_fkey" FOREIGN KEY ("principalId") REFERENCES "PlatformOwner"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "PlatAudit_details_obj" CHECK (jsonb_typeof("detailsJson") = 'object'),
  CONSTRAINT "PlatAudit_prev_hex" CHECK ("prevHash" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "PlatAudit_hash_hex" CHECK ("recordHash" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "PlatAudit_hash_version_valid" CHECK ("hashVersion" = 1)
);
CREATE UNIQUE INDEX "PlatformAuditEvent_seq_key" ON "PlatformAuditEvent"("seq");
CREATE INDEX "PlatAudit_dt_id_idx" ON "PlatformAuditEvent"("createdAt", "id");
CREATE INDEX "PlatAudit_action_dt_idx" ON "PlatformAuditEvent"("action", "outcome", "createdAt");

-- Guard trigger on PlatformAuditChainState
CREATE OR REPLACE FUNCTION public.guard_platform_audit_chain_state()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'PlatformAuditChainState cannot be deleted (role %)', current_user USING ERRCODE = '42501';
  END IF;
  IF NEW."id" <> OLD."id" THEN
    RAISE EXCEPTION 'PlatformAuditChainState.id is immutable' USING ERRCODE = '42501';
  END IF;
  IF NEW."highWaterSeq" < OLD."highWaterSeq" THEN
    RAISE EXCEPTION 'PlatformAuditChainState.highWaterSeq cannot rewind (% -> %)', OLD."highWaterSeq", NEW."highWaterSeq"
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "trg_platform_audit_chain_state_guard"
  BEFORE UPDATE OR DELETE ON "PlatformAuditChainState"
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_platform_audit_chain_state();

-- Serialized BEFORE INSERT SHA-256 sealing trigger (mirrors AuditLog v2; locks singleton FOR UPDATE)
CREATE OR REPLACE FUNCTION public.platform_audit_seal_chain()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_prev_seq bigint;
  v_high_water bigint;
  v_prev_hash text;
  v_max_existing bigint;
  v_seq_name text;
  v_seq_last bigint := 0;
  v_seq_called boolean := false;
  v_next_seq bigint;
  v_payload text;
  v_preimage text;
  v_hash text;
BEGIN
  NEW."createdAt" := COALESCE(NEW."createdAt", (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'))::timestamp(3);
  NEW."hashVersion" := 1;
  NEW."action" := left(NEW."action", 96);
  NEW."targetType" := left(NEW."targetType", 64);
  NEW."targetId" := left(NEW."targetId", 128);
  NEW."detailsJson" := COALESCE(NEW."detailsJson", '{}'::jsonb);

  SELECT "lastSeq", "highWaterSeq", "lastHash"
    INTO v_prev_seq, v_high_water, v_prev_hash
  FROM public."PlatformAuditChainState"
  WHERE "id" = 1
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public."PlatformAuditChainState" ("id", "lastSeq", "highWaterSeq", "lastHash", "updatedAt")
    VALUES (1, 0, 0, repeat('0', 64), CURRENT_TIMESTAMP)
    ON CONFLICT ("id") DO NOTHING;

    SELECT "lastSeq", "highWaterSeq", "lastHash"
      INTO v_prev_seq, v_high_water, v_prev_hash
    FROM public."PlatformAuditChainState"
    WHERE "id" = 1
    FOR UPDATE;
  END IF;

  SELECT COALESCE(MAX("seq"), 0) INTO v_max_existing FROM public."PlatformAuditEvent";
  v_next_seq := GREATEST(v_prev_seq, v_high_water, v_max_existing) + 1;
  NEW."seq" := v_next_seq;

  v_seq_name := pg_catalog.pg_get_serial_sequence('public."PlatformAuditEvent"', 'seq');
  IF v_seq_name IS NOT NULL THEN
    EXECUTE format('SELECT last_value, is_called FROM %s', v_seq_name) INTO v_seq_last, v_seq_called;
    IF NOT v_seq_called OR v_seq_last < v_next_seq THEN
      PERFORM pg_catalog.setval(v_seq_name, v_next_seq, true);
    END IF;
  END IF;

  v_payload := public.canonicalize_jsonb(
    jsonb_build_object(
      'action', NEW."action",
      'createdAt', to_char(NEW."createdAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'detailsJson', NEW."detailsJson",
      'id', NEW."id",
      'outcome', NEW."outcome"::text,
      'principalId', NEW."principalId",
      'reason', NEW."reason",
      'targetId', NEW."targetId",
      'targetType', NEW."targetType"
    )
  );
  v_preimage := format('HOS-PLATFORM-AUDIT-v1|%s|%s|%s', NEW."seq", v_payload, v_prev_hash);
  v_hash := encode(pg_catalog.sha256(convert_to(v_preimage, 'UTF8')), 'hex');

  NEW."prevHash" := v_prev_hash;
  NEW."recordHash" := v_hash;

  UPDATE public."PlatformAuditChainState"
  SET "lastSeq" = NEW."seq",
      "highWaterSeq" = GREATEST(v_high_water, NEW."seq"),
      "lastHash" = v_hash,
      "updatedAt" = CURRENT_TIMESTAMP
  WHERE "id" = 1;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "trg_platform_audit_event_seal_chain"
  BEFORE INSERT ON "PlatformAuditEvent"
  FOR EACH ROW
  EXECUTE FUNCTION public.platform_audit_seal_chain();

-- Append-only immutability trigger on PlatformAuditEvent
CREATE TRIGGER "trg_platform_audit_event_immutable"
  BEFORE UPDATE OR DELETE ON "PlatformAuditEvent"
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_append_only_mutation();

-- Lifecycle trigger on PlatformApprovalRequest (strict PENDING -> APPROVED/REJECTED/EXPIRED, APPROVED -> EXECUTED once)
CREATE OR REPLACE FUNCTION public.enforce_platform_approval_lifecycle()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW."id" <> OLD."id"
     OR NEW."actionType" <> OLD."actionType"
     OR NEW."requesterPrincipalId" <> OLD."requesterPrincipalId"
     OR NEW."targetFeatureKey" IS DISTINCT FROM OLD."targetFeatureKey"
     OR NEW."payloadJson" IS DISTINCT FROM OLD."payloadJson"
     OR NEW."reason" <> OLD."reason"
     OR NEW."createdAt" <> OLD."createdAt"
     OR NEW."expiresAt" <> OLD."expiresAt" THEN
    RAISE EXCEPTION 'PlatformApprovalRequest immutable fields cannot be modified' USING ERRCODE = '23514';
  END IF;

  IF OLD."status" = 'PENDING' AND NEW."status" IN ('APPROVED', 'REJECTED', 'EXPIRED') THEN
    RETURN NEW;
  END IF;
  IF OLD."status" = 'APPROVED' AND NEW."status" = 'EXECUTED' THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Invalid PlatformApprovalRequest status transition: % -> %', OLD."status", NEW."status"
    USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER "trg_platform_approval_lifecycle"
  BEFORE UPDATE ON "PlatformApprovalRequest"
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_platform_approval_lifecycle();

-- Active-principal / role helper RPCs (avoid RLS recursion on PlatformOwner)
CREATE OR REPLACE FUNCTION public.is_active_platform_principal(p_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN p_id IS NULL OR p_id = '' THEN false
    ELSE EXISTS (
      SELECT 1 FROM public."PlatformOwner" o
      WHERE o."id" = p_id AND o."status" = 'ACTIVE'
    )
  END;
$$;

CREATE OR REPLACE FUNCTION public.is_platform_owner(p_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN p_id IS NULL OR p_id = '' THEN false
    ELSE EXISTS (
      SELECT 1 FROM public."PlatformOwner" o
      WHERE o."id" = p_id AND o."status" = 'ACTIVE' AND o."role" = 'PLATFORM_OWNER'
    )
  END;
$$;

-- ENABLE + FORCE ROW LEVEL SECURITY across ALL 8 platform tables
-- PlatformMfaChallenge and PlatformAuditChainState have ZERO policies & ZERO runtime grants (RPC/trigger only).
DO $$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY[
    'PlatformOwner',
    'PlatformMfaChallenge',
    'PlatformSession',
    'PlatformFeaturePolicy',
    'PlatformGlobalLockdown',
    'PlatformApprovalRequest',
    'PlatformAuditChainState',
    'PlatformAuditEvent'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_tbl);
  END LOOP;
END $$;

CREATE POLICY "plat_owner_select" ON "PlatformOwner"
  FOR SELECT
  USING (public.is_active_platform_principal(nullif(current_setting('app.platform_principal_id', true), '')));

CREATE POLICY "plat_owner_write" ON "PlatformOwner"
  FOR UPDATE
  USING (public.is_platform_owner(nullif(current_setting('app.platform_principal_id', true), '')))
  WITH CHECK (public.is_platform_owner(nullif(current_setting('app.platform_principal_id', true), '')));

CREATE POLICY "plat_owner_insert" ON "PlatformOwner"
  FOR INSERT
  WITH CHECK (public.is_platform_owner(nullif(current_setting('app.platform_principal_id', true), '')));

CREATE POLICY "plat_session_scoped" ON "PlatformSession"
  USING (
    public.is_active_platform_principal(nullif(current_setting('app.platform_principal_id', true), ''))
    AND (
      "principalId" = nullif(current_setting('app.platform_principal_id', true), '')
      OR public.is_platform_owner(nullif(current_setting('app.platform_principal_id', true), ''))
    )
  )
  WITH CHECK (
    public.is_active_platform_principal(nullif(current_setting('app.platform_principal_id', true), ''))
    AND (
      "principalId" = nullif(current_setting('app.platform_principal_id', true), '')
      OR public.is_platform_owner(nullif(current_setting('app.platform_principal_id', true), ''))
    )
  );

CREATE POLICY "plat_feature_policy_select" ON "PlatformFeaturePolicy"
  FOR SELECT
  USING (public.is_active_platform_principal(nullif(current_setting('app.platform_principal_id', true), '')));

CREATE POLICY "plat_feature_policy_insert" ON "PlatformFeaturePolicy"
  FOR INSERT
  WITH CHECK (public.is_platform_owner(nullif(current_setting('app.platform_principal_id', true), '')));

CREATE POLICY "plat_feature_policy_update" ON "PlatformFeaturePolicy"
  FOR UPDATE
  USING (public.is_platform_owner(nullif(current_setting('app.platform_principal_id', true), '')))
  WITH CHECK (public.is_platform_owner(nullif(current_setting('app.platform_principal_id', true), '')));

CREATE POLICY "plat_lockdown_select" ON "PlatformGlobalLockdown"
  FOR SELECT
  USING (public.is_active_platform_principal(nullif(current_setting('app.platform_principal_id', true), '')));

CREATE POLICY "plat_lockdown_insert" ON "PlatformGlobalLockdown"
  FOR INSERT
  WITH CHECK (public.is_platform_owner(nullif(current_setting('app.platform_principal_id', true), '')));

CREATE POLICY "plat_lockdown_update" ON "PlatformGlobalLockdown"
  FOR UPDATE
  USING (public.is_platform_owner(nullif(current_setting('app.platform_principal_id', true), '')))
  WITH CHECK (public.is_platform_owner(nullif(current_setting('app.platform_principal_id', true), '')));

CREATE POLICY "plat_approval_scoped" ON "PlatformApprovalRequest"
  USING (public.is_active_platform_principal(nullif(current_setting('app.platform_principal_id', true), '')))
  WITH CHECK (public.is_active_platform_principal(nullif(current_setting('app.platform_principal_id', true), '')));

CREATE POLICY "plat_audit_scoped" ON "PlatformAuditEvent"
  USING (public.is_active_platform_principal(nullif(current_setting('app.platform_principal_id', true), '')))
  WITH CHECK (public.is_active_platform_principal(nullif(current_setting('app.platform_principal_id', true), '')));

-- Narrow SECURITY DEFINER RPCs (pinned search_path = public, pg_temp)

CREATE OR REPLACE FUNCTION public.lookup_platform_owner_by_email(p_email text)
RETURNS TABLE (
  id text,
  email text,
  display_name text,
  password_hash text,
  role "PlatformRole",
  status "PlatformPrincipalStatus",
  session_version integer,
  totp_secret_enc text,
  totp_key_version integer,
  totp_last_step bigint,
  mfa_enrolled_at timestamp(3),
  recovery_codes_json jsonb,
  passkey_credential_json jsonb,
  failed_login_count integer,
  locked_until timestamp(3)
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    o."id", o."email", o."displayName", o."passwordHash", o."role", o."status",
    o."sessionVersion", o."totpSecretEnc", o."totpKeyVersion", o."totpLastStep",
    o."mfaEnrolledAt", o."recoveryCodesJson", o."passkeyCredentialJson",
    o."failedLoginCount", o."lockedUntil"
  FROM public."PlatformOwner" o
  WHERE o."email" = lower(btrim(p_email))
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.read_platform_session_by_hash(p_token_hash text)
RETURNS TABLE (
  session_id text,
  principal_id text,
  email text,
  display_name text,
  role "PlatformRole",
  status "PlatformPrincipalStatus",
  session_version integer,
  mfa_enrolled_at timestamp(3),
  passkey_count integer,
  step_up_verified_at timestamp(3),
  expires_at timestamp(3)
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    s."id", o."id", o."email", o."displayName", o."role", o."status",
    o."sessionVersion", o."mfaEnrolledAt",
    CASE WHEN jsonb_typeof(o."passkeyCredentialJson") = 'array' THEN jsonb_array_length(o."passkeyCredentialJson")::integer ELSE 0 END,
    s."stepUpVerifiedAt", s."expiresAt"
  FROM public."PlatformSession" s
  JOIN public."PlatformOwner" o ON o."id" = s."principalId"
  WHERE p_token_hash ~ '^[a-f0-9]{64}$'
    AND s."tokenHash" = p_token_hash
    AND s."revokedAt" IS NULL
    AND s."expiresAt" > CURRENT_TIMESTAMP
    AND o."status" = 'ACTIVE'
    AND (o."lockedUntil" IS NULL OR o."lockedUntil" <= CURRENT_TIMESTAMP)
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.evaluate_platform_feature_gate(p_feature_key text)
RETURNS TABLE (
  feature_key varchar(64),
  title text,
  domain text,
  clinical_validation_required boolean,
  regulatory_gate_required boolean,
  release_gate_approved boolean,
  dev_enabled boolean,
  demo_enabled boolean,
  pilot_enabled boolean,
  prod_enabled boolean,
  kill_switch_active boolean,
  allowed_org_ids_json jsonb,
  allowed_roles_json jsonb,
  review_expires_at timestamp(3),
  clinical_approval_ref text,
  regulatory_approval_ref text,
  global_lockdown_active boolean,
  global_lockdown_reason text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    p."featureKey", p."title", p."domain",
    p."clinicalValidationRequired", p."regulatoryGateRequired", p."releaseGateApproved",
    p."devEnabled", p."demoEnabled", p."pilotEnabled", p."prodEnabled",
    p."killSwitchActive", p."allowedOrgIdsJson", p."allowedRolesJson",
    p."reviewExpiresAt", p."clinicalApprovalRef", p."regulatoryApprovalRef",
    COALESCE(l."active", true), l."reason"
  FROM public."PlatformFeaturePolicy" p
  LEFT JOIN public."PlatformGlobalLockdown" l ON l."id" = 1
  WHERE p."featureKey" = p_feature_key
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.record_platform_anonymous_audit(
  p_id text,
  p_action text,
  p_target_type text,
  p_target_id text,
  p_outcome "PlatformAuditOutcome",
  p_reason text,
  p_details_json jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  -- Hash chaining, seq, canonical JSONB, and truncation are enforced by trg_platform_audit_event_seal_chain.
  INSERT INTO public."PlatformAuditEvent" (
    "id", "principalId", "action", "targetType", "targetId", "outcome", "reason", "detailsJson", "prevHash", "recordHash"
  ) VALUES (
    p_id, NULL, p_action, p_target_type, p_target_id, p_outcome, p_reason, COALESCE(p_details_json, '{}'::jsonb), repeat('0', 64), repeat('0', 64)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.record_platform_owner_auth_failure(
  p_principal_id text,
  p_max_fails integer,
  p_lock_minutes integer
)
RETURNS TABLE (failed_count integer, locked_until timestamp(3), became_locked boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_owner public."PlatformOwner"%ROWTYPE;
  v_next_fails integer;
  v_lock timestamp(3);
  v_became boolean := false;
BEGIN
  SELECT * INTO v_owner FROM public."PlatformOwner" WHERE "id" = p_principal_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- Reset counter once prior cooldown has expired (prevents permanent 1-typo re-lockout DoS).
  IF v_owner."lockedUntil" IS NOT NULL AND v_owner."lockedUntil" <= CURRENT_TIMESTAMP THEN
    v_next_fails := 1;
  ELSE
    v_next_fails := v_owner."failedLoginCount" + 1;
  END IF;

  IF v_next_fails >= GREATEST(1, p_max_fails) THEN
    v_lock := (CURRENT_TIMESTAMP + make_interval(mins => GREATEST(1, p_lock_minutes)))::timestamp(3);
    v_became := true;
  ELSE
    v_lock := CASE WHEN v_owner."lockedUntil" > CURRENT_TIMESTAMP THEN v_owner."lockedUntil" ELSE NULL END;
  END IF;

  UPDATE public."PlatformOwner"
  SET "failedLoginCount" = v_next_fails,
      "lockedUntil" = v_lock,
      "updatedAt" = CURRENT_TIMESTAMP
  WHERE "id" = p_principal_id;

  RETURN QUERY SELECT v_next_fails, v_lock, v_became;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_platform_mfa_challenge(
  p_id text,
  p_token_hash text,
  p_principal_id text,
  p_purpose text,
  p_expires_at timestamp(3)
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public."PlatformMfaChallenge" ("id", "tokenHash", "principalId", "purpose", "expiresAt")
  VALUES (p_id, p_token_hash, p_principal_id, p_purpose, p_expires_at);
END;
$$;

CREATE OR REPLACE FUNCTION public.reserve_platform_mfa_challenge_attempt(p_token_hash text)
RETURNS TABLE (
  status text,
  challenge_id text,
  principal_id text,
  owner_email text,
  owner_display_name text,
  owner_role "PlatformRole",
  owner_status "PlatformPrincipalStatus",
  session_version integer,
  totp_secret_enc text,
  totp_key_version integer,
  totp_last_step bigint,
  mfa_enrolled_at timestamp(3),
  recovery_codes_json jsonb,
  locked_until timestamp(3),
  attempts integer,
  max_attempts integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ch public."PlatformMfaChallenge"%ROWTYPE;
  v_o public."PlatformOwner"%ROWTYPE;
BEGIN
  SELECT * INTO v_ch
  FROM public."PlatformMfaChallenge"
  WHERE p_token_hash ~ '^[a-f0-9]{64}$'
    AND "tokenHash" = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 'NOT_FOUND'::text, NULL::text, NULL::text, NULL::text, NULL::text,
      NULL::"PlatformRole", NULL::"PlatformPrincipalStatus", NULL::integer, NULL::text,
      NULL::integer, NULL::bigint, NULL::timestamp(3), NULL::jsonb, NULL::timestamp(3), 0, 0;
    RETURN;
  END IF;

  IF v_ch."purpose" <> 'LOGIN' THEN
    RETURN QUERY SELECT 'INVALID_PURPOSE'::text, v_ch."id", v_ch."principalId", NULL::text, NULL::text,
      NULL::"PlatformRole", NULL::"PlatformPrincipalStatus", NULL::integer, NULL::text,
      NULL::integer, NULL::bigint, NULL::timestamp(3), NULL::jsonb, NULL::timestamp(3), v_ch."attempts", v_ch."maxAttempts";
    RETURN;
  END IF;

  IF v_ch."consumedAt" IS NOT NULL THEN
    RETURN QUERY SELECT 'CONSUMED'::text, v_ch."id", v_ch."principalId", NULL::text, NULL::text,
      NULL::"PlatformRole", NULL::"PlatformPrincipalStatus", NULL::integer, NULL::text,
      NULL::integer, NULL::bigint, NULL::timestamp(3), NULL::jsonb, NULL::timestamp(3), v_ch."attempts", v_ch."maxAttempts";
    RETURN;
  END IF;

  IF v_ch."expiresAt" <= CURRENT_TIMESTAMP THEN
    RETURN QUERY SELECT 'EXPIRED'::text, v_ch."id", v_ch."principalId", NULL::text, NULL::text,
      NULL::"PlatformRole", NULL::"PlatformPrincipalStatus", NULL::integer, NULL::text,
      NULL::integer, NULL::bigint, NULL::timestamp(3), NULL::jsonb, NULL::timestamp(3), v_ch."attempts", v_ch."maxAttempts";
    RETURN;
  END IF;

  SELECT * INTO v_o FROM public."PlatformOwner" WHERE "id" = v_ch."principalId" FOR UPDATE;
  IF NOT FOUND OR v_o."status" <> 'ACTIVE' THEN
    RETURN QUERY SELECT 'OWNER_INACTIVE'::text, v_ch."id", v_ch."principalId", NULL::text, NULL::text,
      NULL::"PlatformRole", NULL::"PlatformPrincipalStatus", NULL::integer, NULL::text,
      NULL::integer, NULL::bigint, NULL::timestamp(3), NULL::jsonb, NULL::timestamp(3), v_ch."attempts", v_ch."maxAttempts";
    RETURN;
  END IF;

  IF v_o."lockedUntil" IS NOT NULL AND v_o."lockedUntil" > CURRENT_TIMESTAMP THEN
    RETURN QUERY SELECT 'LOCKED'::text, v_ch."id", v_o."id", v_o."email", v_o."displayName",
      v_o."role", v_o."status", v_o."sessionVersion", NULL::text,
      v_o."totpKeyVersion", v_o."totpLastStep", v_o."mfaEnrolledAt", '[]'::jsonb, v_o."lockedUntil", v_ch."attempts", v_ch."maxAttempts";
    RETURN;
  END IF;

  IF v_ch."attempts" >= v_ch."maxAttempts" THEN
    RETURN QUERY SELECT 'EXHAUSTED'::text, v_ch."id", v_o."id", v_o."email", v_o."displayName",
      v_o."role", v_o."status", v_o."sessionVersion", NULL::text,
      v_o."totpKeyVersion", v_o."totpLastStep", v_o."mfaEnrolledAt", '[]'::jsonb, v_o."lockedUntil", v_ch."attempts", v_ch."maxAttempts";
    RETURN;
  END IF;

  UPDATE public."PlatformMfaChallenge" AS c
  SET "attempts" = c."attempts" + 1
  WHERE c."id" = v_ch."id"
  RETURNING * INTO v_ch;

  RETURN QUERY SELECT 'OK'::text, v_ch."id", v_o."id", v_o."email", v_o."displayName",
    v_o."role", v_o."status", v_o."sessionVersion", v_o."totpSecretEnc",
    v_o."totpKeyVersion", v_o."totpLastStep", v_o."mfaEnrolledAt", v_o."recoveryCodesJson",
    v_o."lockedUntil", v_ch."attempts", v_ch."maxAttempts";
END;
$$;

CREATE OR REPLACE FUNCTION public.consume_platform_mfa_challenge_totp(
  p_token_hash text,
  p_new_step bigint
)
RETURNS TABLE (
  ok boolean,
  reason text,
  principal_id text,
  email text,
  display_name text,
  role "PlatformRole",
  session_version integer,
  passkey_count integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ch public."PlatformMfaChallenge"%ROWTYPE;
  v_o public."PlatformOwner"%ROWTYPE;
BEGIN
  SELECT * INTO v_ch FROM public."PlatformMfaChallenge" WHERE "tokenHash" = p_token_hash FOR UPDATE;
  IF NOT FOUND OR v_ch."purpose" <> 'LOGIN' OR v_ch."consumedAt" IS NOT NULL OR v_ch."expiresAt" <= CURRENT_TIMESTAMP THEN
    RETURN QUERY SELECT false, 'CHALLENGE_INVALID'::text, NULL::text, NULL::text, NULL::text, NULL::"PlatformRole", 0, 0;
    RETURN;
  END IF;

  SELECT * INTO v_o FROM public."PlatformOwner" WHERE "id" = v_ch."principalId" FOR UPDATE;
  IF NOT FOUND OR v_o."status" <> 'ACTIVE' OR (v_o."lockedUntil" IS NOT NULL AND v_o."lockedUntil" > CURRENT_TIMESTAMP) THEN
    RETURN QUERY SELECT false, 'OWNER_LOCKED_OR_INACTIVE'::text, NULL::text, NULL::text, NULL::text, NULL::"PlatformRole", 0, 0;
    RETURN;
  END IF;

  IF v_o."totpLastStep" IS NOT NULL AND v_o."totpLastStep" >= p_new_step THEN
    RETURN QUERY SELECT false, 'TOTP_REPLAY'::text, NULL::text, NULL::text, NULL::text, NULL::"PlatformRole", 0, 0;
    RETURN;
  END IF;

  UPDATE public."PlatformMfaChallenge" SET "consumedAt" = CURRENT_TIMESTAMP WHERE "id" = v_ch."id";
  UPDATE public."PlatformOwner"
  SET "totpLastStep" = p_new_step,
      "failedLoginCount" = 0,
      "lockedUntil" = NULL,
      "updatedAt" = CURRENT_TIMESTAMP
  WHERE "id" = v_o."id";

  RETURN QUERY SELECT true, NULL::text, v_o."id", v_o."email", v_o."displayName", v_o."role", v_o."sessionVersion",
    CASE WHEN jsonb_typeof(v_o."passkeyCredentialJson") = 'array' THEN jsonb_array_length(v_o."passkeyCredentialJson")::integer ELSE 0 END;
END;
$$;

CREATE OR REPLACE FUNCTION public.consume_platform_mfa_challenge_recovery(
  p_token_hash text,
  p_matched_code_hash text
)
RETURNS TABLE (
  ok boolean,
  reason text,
  principal_id text,
  email text,
  display_name text,
  role "PlatformRole",
  session_version integer,
  passkey_count integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ch public."PlatformMfaChallenge"%ROWTYPE;
  v_o public."PlatformOwner"%ROWTYPE;
  v_found boolean := false;
  v_updated_codes jsonb;
BEGIN
  SELECT * INTO v_ch FROM public."PlatformMfaChallenge" WHERE "tokenHash" = p_token_hash FOR UPDATE;
  IF NOT FOUND OR v_ch."purpose" <> 'LOGIN' OR v_ch."consumedAt" IS NOT NULL OR v_ch."expiresAt" <= CURRENT_TIMESTAMP THEN
    RETURN QUERY SELECT false, 'CHALLENGE_INVALID'::text, NULL::text, NULL::text, NULL::text, NULL::"PlatformRole", 0, 0;
    RETURN;
  END IF;

  SELECT * INTO v_o FROM public."PlatformOwner" WHERE "id" = v_ch."principalId" FOR UPDATE;
  IF NOT FOUND OR v_o."status" <> 'ACTIVE' OR (v_o."lockedUntil" IS NOT NULL AND v_o."lockedUntil" > CURRENT_TIMESTAMP) THEN
    RETURN QUERY SELECT false, 'OWNER_LOCKED_OR_INACTIVE'::text, NULL::text, NULL::text, NULL::text, NULL::"PlatformRole", 0, 0;
    RETURN;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM jsonb_array_elements(COALESCE(v_o."recoveryCodesJson", '[]'::jsonb)) elem
    WHERE elem->>'hash' = p_matched_code_hash AND elem->>'usedAt' IS NULL
  ) INTO v_found;

  IF NOT v_found THEN
    RETURN QUERY SELECT false, 'RECOVERY_CODE_USED'::text, NULL::text, NULL::text, NULL::text, NULL::"PlatformRole", 0, 0;
    RETURN;
  END IF;

  SELECT jsonb_agg(
    CASE
      WHEN elem->>'hash' = p_matched_code_hash AND elem->>'usedAt' IS NULL
        THEN jsonb_set(elem, '{usedAt}', to_jsonb(to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))
      ELSE elem
    END
  )
  INTO v_updated_codes
  FROM jsonb_array_elements(COALESCE(v_o."recoveryCodesJson", '[]'::jsonb)) elem;

  UPDATE public."PlatformMfaChallenge" SET "consumedAt" = CURRENT_TIMESTAMP WHERE "id" = v_ch."id";
  UPDATE public."PlatformOwner"
  SET "recoveryCodesJson" = COALESCE(v_updated_codes, '[]'::jsonb),
      "failedLoginCount" = 0,
      "lockedUntil" = NULL,
      "sessionVersion" = "sessionVersion" + 1,
      "updatedAt" = CURRENT_TIMESTAMP
  WHERE "id" = v_o."id"
  RETURNING * INTO v_o;

  -- Recovery code login revokes ALL prior active sessions for this principal.
  UPDATE public."PlatformSession"
  SET "revokedAt" = CURRENT_TIMESTAMP
  WHERE "principalId" = v_o."id" AND "revokedAt" IS NULL;

  RETURN QUERY SELECT true, NULL::text, v_o."id", v_o."email", v_o."displayName", v_o."role", v_o."sessionVersion",
    CASE WHEN jsonb_typeof(v_o."passkeyCredentialJson") = 'array' THEN jsonb_array_length(v_o."passkeyCredentialJson")::integer ELSE 0 END;
END;
$$;

CREATE OR REPLACE FUNCTION public.platform_owner_verify_step_up_totp(
  p_principal_id text,
  p_session_id text,
  p_new_step bigint
)
RETURNS TABLE (ok boolean, reason text, step_up_at timestamp(3))
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_o public."PlatformOwner"%ROWTYPE;
  v_s public."PlatformSession"%ROWTYPE;
  v_now timestamp(3) := (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::timestamp(3);
BEGIN
  SELECT * INTO v_o FROM public."PlatformOwner" WHERE "id" = p_principal_id FOR UPDATE;
  IF NOT FOUND OR v_o."status" <> 'ACTIVE' THEN
    RETURN QUERY SELECT false, 'OWNER_INACTIVE'::text, NULL::timestamp(3);
    RETURN;
  END IF;
  IF v_o."lockedUntil" IS NOT NULL AND v_o."lockedUntil" > CURRENT_TIMESTAMP THEN
    RETURN QUERY SELECT false, 'LOCKED'::text, NULL::timestamp(3);
    RETURN;
  END IF;
  IF v_o."totpLastStep" IS NOT NULL AND v_o."totpLastStep" >= p_new_step THEN
    RETURN QUERY SELECT false, 'TOTP_REPLAY'::text, NULL::timestamp(3);
    RETURN;
  END IF;

  SELECT * INTO v_s FROM public."PlatformSession"
  WHERE "id" = p_session_id AND "principalId" = p_principal_id AND "revokedAt" IS NULL AND "expiresAt" > CURRENT_TIMESTAMP
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 'SESSION_INVALID'::text, NULL::timestamp(3);
    RETURN;
  END IF;

  UPDATE public."PlatformOwner"
  SET "totpLastStep" = p_new_step,
      "failedLoginCount" = 0,
      "lockedUntil" = NULL,
      "updatedAt" = CURRENT_TIMESTAMP
  WHERE "id" = p_principal_id;

  UPDATE public."PlatformSession"
  SET "stepUpVerifiedAt" = v_now
  WHERE "id" = p_session_id;

  RETURN QUERY SELECT true, NULL::text, v_now;
END;
$$;

CREATE OR REPLACE FUNCTION public.reserve_platform_passkey_challenge(p_token_hash text)
RETURNS TABLE (
  status text,
  challenge_id text,
  principal_id text,
  owner_email text,
  owner_display_name text,
  owner_role "PlatformRole",
  session_version integer,
  passkey_credential_json jsonb,
  locked_until timestamp(3),
  attempts integer,
  max_attempts integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ch public."PlatformMfaChallenge"%ROWTYPE;
  v_o public."PlatformOwner"%ROWTYPE;
BEGIN
  SELECT * INTO v_ch
  FROM public."PlatformMfaChallenge"
  WHERE p_token_hash ~ '^[a-f0-9]{64}$'
    AND "tokenHash" = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 'NOT_FOUND'::text, NULL::text, NULL::text, NULL::text, NULL::text,
      NULL::"PlatformRole", NULL::integer, '[]'::jsonb, NULL::timestamp(3), 0, 0;
    RETURN;
  END IF;

  IF v_ch."purpose" <> 'PASSKEY_LOGIN' THEN
    RETURN QUERY SELECT 'INVALID_PURPOSE'::text, v_ch."id", v_ch."principalId", NULL::text, NULL::text,
      NULL::"PlatformRole", NULL::integer, '[]'::jsonb, NULL::timestamp(3), v_ch."attempts", v_ch."maxAttempts";
    RETURN;
  END IF;

  IF v_ch."consumedAt" IS NOT NULL THEN
    RETURN QUERY SELECT 'CONSUMED'::text, v_ch."id", v_ch."principalId", NULL::text, NULL::text,
      NULL::"PlatformRole", NULL::integer, '[]'::jsonb, NULL::timestamp(3), v_ch."attempts", v_ch."maxAttempts";
    RETURN;
  END IF;

  IF v_ch."expiresAt" <= CURRENT_TIMESTAMP THEN
    RETURN QUERY SELECT 'EXPIRED'::text, v_ch."id", v_ch."principalId", NULL::text, NULL::text,
      NULL::"PlatformRole", NULL::integer, '[]'::jsonb, NULL::timestamp(3), v_ch."attempts", v_ch."maxAttempts";
    RETURN;
  END IF;

  SELECT * INTO v_o FROM public."PlatformOwner" WHERE "id" = v_ch."principalId" FOR UPDATE;
  IF NOT FOUND OR v_o."status" <> 'ACTIVE' THEN
    RETURN QUERY SELECT 'OWNER_INACTIVE'::text, v_ch."id", v_ch."principalId", NULL::text, NULL::text,
      NULL::"PlatformRole", NULL::integer, '[]'::jsonb, NULL::timestamp(3), v_ch."attempts", v_ch."maxAttempts";
    RETURN;
  END IF;

  IF v_o."lockedUntil" IS NOT NULL AND v_o."lockedUntil" > CURRENT_TIMESTAMP THEN
    RETURN QUERY SELECT 'LOCKED'::text, v_ch."id", v_o."id", v_o."email", v_o."displayName",
      v_o."role", v_o."sessionVersion", '[]'::jsonb, v_o."lockedUntil", v_ch."attempts", v_ch."maxAttempts";
    RETURN;
  END IF;

  IF v_ch."attempts" >= v_ch."maxAttempts" THEN
    RETURN QUERY SELECT 'EXHAUSTED'::text, v_ch."id", v_o."id", v_o."email", v_o."displayName",
      v_o."role", v_o."sessionVersion", '[]'::jsonb, v_o."lockedUntil", v_ch."attempts", v_ch."maxAttempts";
    RETURN;
  END IF;

  UPDATE public."PlatformMfaChallenge" AS c
  SET "attempts" = c."attempts" + 1
  WHERE c."id" = v_ch."id"
  RETURNING * INTO v_ch;

  RETURN QUERY SELECT 'OK'::text, v_ch."id", v_o."id", v_o."email", v_o."displayName",
    v_o."role", v_o."sessionVersion",
    CASE WHEN jsonb_typeof(v_o."passkeyCredentialJson") = 'array' THEN v_o."passkeyCredentialJson" ELSE '[]'::jsonb END,
    v_o."lockedUntil", v_ch."attempts", v_ch."maxAttempts";
END;
$$;

CREATE OR REPLACE FUNCTION public.consume_platform_passkey_login(
  p_token_hash text,
  p_credential_id text,
  p_new_sign_count bigint
)
RETURNS TABLE (
  ok boolean,
  reason text,
  principal_id text,
  email text,
  display_name text,
  role "PlatformRole",
  session_version integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ch public."PlatformMfaChallenge"%ROWTYPE;
  v_o public."PlatformOwner"%ROWTYPE;
  v_cred_ok boolean := false;
  v_updated_creds jsonb;
BEGIN
  IF p_new_sign_count < 0 OR p_new_sign_count > 4294967295 THEN
    RETURN QUERY SELECT false, 'INVALID_SIGN_COUNT'::text, NULL::text, NULL::text, NULL::text, NULL::"PlatformRole", 0;
    RETURN;
  END IF;

  SELECT * INTO v_ch FROM public."PlatformMfaChallenge" WHERE "tokenHash" = p_token_hash FOR UPDATE;
  IF NOT FOUND OR v_ch."purpose" <> 'PASSKEY_LOGIN' OR v_ch."consumedAt" IS NOT NULL OR v_ch."expiresAt" <= CURRENT_TIMESTAMP THEN
    RETURN QUERY SELECT false, 'CHALLENGE_INVALID'::text, NULL::text, NULL::text, NULL::text, NULL::"PlatformRole", 0;
    RETURN;
  END IF;

  SELECT * INTO v_o FROM public."PlatformOwner" WHERE "id" = v_ch."principalId" FOR UPDATE;
  IF NOT FOUND OR v_o."status" <> 'ACTIVE' OR (v_o."lockedUntil" IS NOT NULL AND v_o."lockedUntil" > CURRENT_TIMESTAMP) THEN
    RETURN QUERY SELECT false, 'OWNER_LOCKED_OR_INACTIVE'::text, NULL::text, NULL::text, NULL::text, NULL::"PlatformRole", 0;
    RETURN;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(v_o."passkeyCredentialJson") = 'array' THEN v_o."passkeyCredentialJson" ELSE '[]'::jsonb END
    ) elem
    WHERE elem->>'credentialId' = p_credential_id
      AND (
        COALESCE((elem->>'signCount')::bigint, 0) = 0
        OR p_new_sign_count > COALESCE((elem->>'signCount')::bigint, 0)
      )
  ) INTO v_cred_ok;

  IF NOT v_cred_ok THEN
    RETURN QUERY SELECT false, 'PASSKEY_REPLAY_OR_NOT_OWNED'::text, NULL::text, NULL::text, NULL::text, NULL::"PlatformRole", 0;
    RETURN;
  END IF;

  SELECT jsonb_agg(
    CASE
      WHEN elem->>'credentialId' = p_credential_id
        THEN jsonb_set(elem, '{signCount}', to_jsonb(GREATEST(COALESCE((elem->>'signCount')::bigint, 0), p_new_sign_count)))
      ELSE elem
    END
  )
  INTO v_updated_creds
  FROM jsonb_array_elements(v_o."passkeyCredentialJson") elem;

  UPDATE public."PlatformMfaChallenge" SET "consumedAt" = CURRENT_TIMESTAMP WHERE "id" = v_ch."id";
  UPDATE public."PlatformOwner"
  SET "passkeyCredentialJson" = COALESCE(v_updated_creds, '[]'::jsonb),
      "failedLoginCount" = 0,
      "lockedUntil" = NULL,
      "updatedAt" = CURRENT_TIMESTAMP
  WHERE "id" = v_o."id";

  RETURN QUERY SELECT true, NULL::text, v_o."id", v_o."email", v_o."displayName", v_o."role", v_o."sessionVersion";
END;
$$;

-- Strip PUBLIC access on all platform functions & triggers
REVOKE ALL ON FUNCTION public.guard_platform_audit_chain_state() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.platform_audit_seal_chain() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.enforce_platform_approval_lifecycle() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_active_platform_principal(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_platform_owner(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lookup_platform_owner_by_email(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.read_platform_session_by_hash(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.evaluate_platform_feature_gate(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_platform_anonymous_audit(text, text, text, text, "PlatformAuditOutcome", text, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_platform_owner_auth_failure(text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_platform_mfa_challenge(text, text, text, text, timestamp) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reserve_platform_mfa_challenge_attempt(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.consume_platform_mfa_challenge_totp(text, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.consume_platform_mfa_challenge_recovery(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.reserve_platform_passkey_challenge(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.consume_platform_passkey_login(text, text, bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.platform_owner_verify_step_up_totp(text, text, bigint) FROM PUBLIC;

-- Strict role separation:
--   hims_app          -> EXECUTE evaluate_platform_feature_gate(text) ONLY (ZERO Platform* table grants!)
--   hims_platform     -> ONLY Platform* tables (except PlatformMfaChallenge/PlatformAuditChainState = 0 grants) + platform RPCs
--   hims_audit_reader -> ZERO access
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'REVOKE ALL ON TABLE "PlatformOwner", "PlatformMfaChallenge", "PlatformSession", "PlatformFeaturePolicy", "PlatformGlobalLockdown", "PlatformApprovalRequest", "PlatformAuditChainState", "PlatformAuditEvent" FROM "hims_app"';
    EXECUTE 'REVOKE ALL ON SEQUENCE public."PlatformAuditEvent_seq_seq" FROM "hims_app"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.evaluate_platform_feature_gate(text) TO "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_platform') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON "PlatformOwner", "PlatformSession", "PlatformFeaturePolicy", "PlatformGlobalLockdown", "PlatformApprovalRequest" TO "hims_platform"';
    EXECUTE 'GRANT SELECT, INSERT ON "PlatformAuditEvent" TO "hims_platform"';
    EXECUTE 'REVOKE ALL ON TABLE "PlatformMfaChallenge", "PlatformAuditChainState" FROM "hims_platform"';
    EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE public."PlatformAuditEvent_seq_seq" TO "hims_platform"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.is_active_platform_principal(text) TO "hims_platform"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.is_platform_owner(text) TO "hims_platform"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.lookup_platform_owner_by_email(text) TO "hims_platform"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.read_platform_session_by_hash(text) TO "hims_platform"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.evaluate_platform_feature_gate(text) TO "hims_platform"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.record_platform_anonymous_audit(text, text, text, text, "PlatformAuditOutcome", text, jsonb) TO "hims_platform"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.record_platform_owner_auth_failure(text, integer, integer) TO "hims_platform"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.create_platform_mfa_challenge(text, text, text, text, timestamp) TO "hims_platform"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.reserve_platform_mfa_challenge_attempt(text) TO "hims_platform"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.consume_platform_mfa_challenge_totp(text, bigint) TO "hims_platform"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.consume_platform_mfa_challenge_recovery(text, text) TO "hims_platform"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.reserve_platform_passkey_challenge(text) TO "hims_platform"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.consume_platform_passkey_login(text, text, bigint) TO "hims_platform"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.platform_owner_verify_step_up_totp(text, text, bigint) TO "hims_platform"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON TABLE "PlatformOwner", "PlatformMfaChallenge", "PlatformSession", "PlatformFeaturePolicy", "PlatformGlobalLockdown", "PlatformApprovalRequest", "PlatformAuditChainState", "PlatformAuditEvent" FROM "hims_audit_reader"';
  END IF;
END $$;

-- Seed singleton PlatformAuditChainState + PlatformGlobalLockdown (inactive) + all 17 innovation areas (strictly DENY-BY-DEFAULT)
INSERT INTO "PlatformAuditChainState" ("id", "lastSeq", "highWaterSeq", "lastHash", "updatedAt")
VALUES (1, 0, 0, repeat('0', 64), CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "PlatformGlobalLockdown" ("id", "active", "reason", "version", "updatedAt")
VALUES (1, false, NULL, 1, CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "PlatformFeaturePolicy" (
  "featureKey", "title", "domain",
  "clinicalValidationRequired", "regulatoryGateRequired", "releaseGateApproved",
  "devEnabled", "demoEnabled", "pilotEnabled", "prodEnabled", "killSwitchActive",
  "version", "updatedAt"
) VALUES
  ('clinical_safety_engine',    'Clinical Safety Engine & Alerts',          'Pillar 01', true,  true,  false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('digital_nursing_emar',      'Digital Nursing & Closed-Loop eMAR',       'Pillar 02', true,  true,  false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('pharmacy_supply_chain',     'Pharmacy & Medication Supply Chain',       'Pillar 03', true,  true,  false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('lis_laboratory',            'Full Laboratory Information System (LIS)', 'Pillar 04', true,  true,  false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('ai_documentation_copilot',  'AI Medical Documentation Copilot',         'Pillar 05', true,  true,  false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('abdm_fhir_interoperability','ABDM & FHIR R4 Interoperability',         'Pillar 06', false, true,  false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('smart_hospital_ops',        'Smart Hospital Operations & Forecasting',  'Pillar 07', false, false, false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('telemedicine_rpm',          'Telemedicine & Remote Patient Monitoring', 'Pillar 08', true,  true,  false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('revenue_insurance_pmjay',   'Revenue, Insurance & PM-JAY Intelligence', 'Pillar 09', false, true,  false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('patient_family_companion',  'Patient & Family Digital Companion',       'Pillar 10', false, true,  false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('emergency_disaster_coord',  'Emergency Triage & Disaster Coordination', 'Pillar 11', true,  true,  false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('population_health_ncd',     'Population Health & NCD Registries',       'Pillar 12', true,  true,  false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('universal_health_timeline', 'Universal Patient Health Timeline',        'Breakthrough A', true,  true, false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('hospital_resource_exchange','Hospital-to-Hospital Resource Exchange',   'Breakthrough B', false, true, false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('ai_ops_agent',              'AI Hospital Operations Agent',             'Breakthrough C', false, true, false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('clinical_knowledge_engine', 'Clinical Knowledge & Evidence Engine',     'Breakthrough D', true,  true, false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('low_connectivity_india',    'Low-Connectivity India Offline Access',    'Breakthrough E', false, true, false, false, false, false, false, false, 1, CURRENT_TIMESTAMP)
ON CONFLICT ("featureKey") DO NOTHING;
