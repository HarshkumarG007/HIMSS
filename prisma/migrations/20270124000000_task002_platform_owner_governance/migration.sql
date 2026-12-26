-- TASK 002: Platform Owner Security & Zero-Trust Feature Governance
-- Strictly non-clinical control plane. Zero PHI columns. Zero foreign keys to
-- Patient, Consultation, MentalHealthNote, Bill, or hospital User tables.
-- Isolated by dedicated transaction-local GUC `app.platform_principal_id`.
-- NOT applied to Neon production or himss2-dev by this migration file alone.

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
  CONSTRAINT "PlatOwner_fail_nonneg" CHECK ("failedLoginCount" >= 0)
);
CREATE UNIQUE INDEX "PlatformOwner_email_key" ON "PlatformOwner"("email");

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
  CONSTRAINT "PlatFeat_prod_requires_gate" CHECK (
    "prodEnabled" = false OR (
      "releaseGateApproved" = true
      AND "killSwitchActive" = false
      AND ("clinicalValidationRequired" = false OR ("clinicalApprovalRef" IS NOT NULL AND char_length(btrim("clinicalApprovalRef")) >= 5))
      AND ("regulatoryGateRequired" = false OR ("regulatoryApprovalRef" IS NOT NULL AND char_length(btrim("regulatoryApprovalRef")) >= 5))
    )
  ),
  CONSTRAINT "PlatFeat_pilot_requires_clear_kill" CHECK ("pilotEnabled" = false OR "killSwitchActive" = false)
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
  CONSTRAINT "PlatAppr_no_self_approval" CHECK ("approverPrincipalId" IS NULL OR "approverPrincipalId" <> "requesterPrincipalId"),
  CONSTRAINT "PlatAppr_reason_len" CHECK (char_length(btrim("reason")) >= 5),
  CONSTRAINT "PlatAppr_exp_after_created" CHECK ("expiresAt" > "createdAt")
);
CREATE INDEX "PlatAppr_status_exp_idx" ON "PlatformApprovalRequest"("status", "expiresAt");
CREATE INDEX "PlatAppr_req_status_idx" ON "PlatformApprovalRequest"("requesterPrincipalId", "status");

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
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlatformAuditEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PlatformAuditEvent_principalId_fkey" FOREIGN KEY ("principalId") REFERENCES "PlatformOwner"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "PlatAudit_prev_hex" CHECK ("prevHash" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "PlatAudit_hash_hex" CHECK ("recordHash" ~ '^[a-f0-9]{64}$')
);
CREATE UNIQUE INDEX "PlatformAuditEvent_seq_key" ON "PlatformAuditEvent"("seq");
CREATE INDEX "PlatAudit_dt_id_idx" ON "PlatformAuditEvent"("createdAt", "id");
CREATE INDEX "PlatAudit_action_dt_idx" ON "PlatformAuditEvent"("action", "outcome", "createdAt");

-- Append-only immutability trigger on PlatformAuditEvent
CREATE TRIGGER "trg_platform_audit_event_immutable"
  BEFORE UPDATE OR DELETE ON "PlatformAuditEvent"
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_append_only_mutation();

-- ENABLE + FORCE ROW LEVEL SECURITY strictly bound to app.platform_principal_id
-- Hospital requests setting app.current_org_id / app.current_facility_id see ZERO rows.
DO $$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY[
    'PlatformOwner',
    'PlatformSession',
    'PlatformFeaturePolicy',
    'PlatformGlobalLockdown',
    'PlatformApprovalRequest',
    'PlatformAuditEvent'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_tbl);
  END LOOP;
END $$;

CREATE POLICY "plat_owner_scoped" ON "PlatformOwner"
  USING (nullif(current_setting('app.platform_principal_id', true), '') IS NOT NULL)
  WITH CHECK (nullif(current_setting('app.platform_principal_id', true), '') IS NOT NULL);

CREATE POLICY "plat_session_scoped" ON "PlatformSession"
  USING (nullif(current_setting('app.platform_principal_id', true), '') IS NOT NULL)
  WITH CHECK (nullif(current_setting('app.platform_principal_id', true), '') IS NOT NULL);

CREATE POLICY "plat_feature_policy_scoped" ON "PlatformFeaturePolicy"
  USING (nullif(current_setting('app.platform_principal_id', true), '') IS NOT NULL)
  WITH CHECK (nullif(current_setting('app.platform_principal_id', true), '') IS NOT NULL);

CREATE POLICY "plat_lockdown_scoped" ON "PlatformGlobalLockdown"
  USING (nullif(current_setting('app.platform_principal_id', true), '') IS NOT NULL)
  WITH CHECK (nullif(current_setting('app.platform_principal_id', true), '') IS NOT NULL);

CREATE POLICY "plat_approval_scoped" ON "PlatformApprovalRequest"
  USING (nullif(current_setting('app.platform_principal_id', true), '') IS NOT NULL)
  WITH CHECK (nullif(current_setting('app.platform_principal_id', true), '') IS NOT NULL);

CREATE POLICY "plat_audit_scoped" ON "PlatformAuditEvent"
  USING (nullif(current_setting('app.platform_principal_id', true), '') IS NOT NULL)
  WITH CHECK (nullif(current_setting('app.platform_principal_id', true), '') IS NOT NULL);

-- Narrow SECURITY DEFINER RPCs (pinned search_path = public, pg_temp; zero PUBLIC/audit_reader access)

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
    o."id",
    o."email",
    o."displayName",
    o."passwordHash",
    o."role",
    o."status",
    o."sessionVersion",
    o."totpSecretEnc",
    o."totpKeyVersion",
    o."totpLastStep",
    o."mfaEnrolledAt",
    o."recoveryCodesJson",
    o."passkeyCredentialJson",
    o."failedLoginCount",
    o."lockedUntil"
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
    s."id",
    o."id",
    o."email",
    o."displayName",
    o."role",
    o."status",
    o."sessionVersion",
    o."mfaEnrolledAt",
    jsonb_array_length(o."passkeyCredentialJson")::integer,
    s."stepUpVerifiedAt",
    s."expiresAt"
  FROM public."PlatformSession" s
  JOIN public."PlatformOwner" o ON o."id" = s."principalId"
  WHERE p_token_hash ~ '^[a-f0-9]{64}$'
    AND s."tokenHash" = p_token_hash
    AND s."revokedAt" IS NULL
    AND s."expiresAt" > CURRENT_TIMESTAMP
    AND o."status" = 'ACTIVE'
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
    p."featureKey",
    p."title",
    p."domain",
    p."clinicalValidationRequired",
    p."regulatoryGateRequired",
    p."releaseGateApproved",
    p."devEnabled",
    p."demoEnabled",
    p."pilotEnabled",
    p."prodEnabled",
    p."killSwitchActive",
    p."allowedOrgIdsJson",
    p."allowedRolesJson",
    p."reviewExpiresAt",
    p."clinicalApprovalRef",
    p."regulatoryApprovalRef",
    COALESCE(l."active", true),
    l."reason"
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
DECLARE
  v_prev_hash text;
  v_rec_hash text;
BEGIN
  SELECT COALESCE(
    (SELECT "recordHash" FROM public."PlatformAuditEvent" ORDER BY "seq" DESC LIMIT 1),
    repeat('0', 64)
  ) INTO v_prev_hash;

  v_rec_hash := encode(
    pg_catalog.sha256(
      convert_to(
        v_prev_hash || '|' || p_action || '|' || p_target_type || '|' || COALESCE(p_target_id, '') || '|' || p_outcome::text || '|' || COALESCE(p_reason, ''),
        'UTF8'
      )
    ),
    'hex'
  );

  INSERT INTO public."PlatformAuditEvent" (
    "id", "principalId", "action", "targetType", "targetId", "outcome", "reason", "detailsJson", "prevHash", "recordHash"
  ) VALUES (
    p_id, NULL, left(p_action, 96), left(p_target_type, 64), left(p_target_id, 128), p_outcome, p_reason, COALESCE(p_details_json, '{}'::jsonb), v_prev_hash, v_rec_hash
  );
END;
$$;

-- Least-privilege function & table grants (zero to PUBLIC / hims_audit_reader)
REVOKE ALL ON FUNCTION public.lookup_platform_owner_by_email(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.read_platform_session_by_hash(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.evaluate_platform_feature_gate(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_platform_anonymous_audit(text, text, text, text, "PlatformAuditOutcome", text, jsonb) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON "PlatformOwner", "PlatformSession", "PlatformFeaturePolicy", "PlatformGlobalLockdown", "PlatformApprovalRequest" TO "hims_app"';
    EXECUTE 'GRANT SELECT, INSERT ON "PlatformAuditEvent" TO "hims_app"';
    EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE public."PlatformAuditEvent_seq_seq" TO "hims_app"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.lookup_platform_owner_by_email(text) TO "hims_app"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.read_platform_session_by_hash(text) TO "hims_app"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.evaluate_platform_feature_gate(text) TO "hims_app"';
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.record_platform_anonymous_audit(text, text, text, text, "PlatformAuditOutcome", text, jsonb) TO "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON TABLE "PlatformOwner", "PlatformSession", "PlatformFeaturePolicy", "PlatformGlobalLockdown", "PlatformApprovalRequest", "PlatformAuditEvent" FROM "hims_audit_reader"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.lookup_platform_owner_by_email(text) FROM "hims_audit_reader"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.read_platform_session_by_hash(text) FROM "hims_audit_reader"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.evaluate_platform_feature_gate(text) FROM "hims_audit_reader"';
    EXECUTE 'REVOKE ALL ON FUNCTION public.record_platform_anonymous_audit(text, text, text, text, "PlatformAuditOutcome", text, jsonb) FROM "hims_audit_reader"';
  END IF;
END $$;

-- Seed singleton Global Lockdown (inactive) + all 17 innovation areas (strictly DENY-BY-DEFAULT in demo/pilot/prod!)
INSERT INTO "PlatformGlobalLockdown" ("id", "active", "reason", "version", "updatedAt")
VALUES (1, false, NULL, 1, CURRENT_TIMESTAMP)
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "PlatformFeaturePolicy" (
  "featureKey", "title", "domain",
  "clinicalValidationRequired", "regulatoryGateRequired", "releaseGateApproved",
  "devEnabled", "demoEnabled", "pilotEnabled", "prodEnabled", "killSwitchActive",
  "version", "updatedAt"
) VALUES
  ('clinical_safety_engine',   'Clinical Safety Engine & Alerts',          'Pillar 01', true,  true,  false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('digital_nursing_emar',     'Digital Nursing & Closed-Loop eMAR',       'Pillar 02', true,  true,  false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('pharmacy_supply_chain',    'Pharmacy & Medication Supply Chain',       'Pillar 03', true,  true,  false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('lis_laboratory',           'Full Laboratory Information System (LIS)', 'Pillar 04', true,  true,  false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('ai_documentation_copilot', 'AI Medical Documentation Copilot',         'Pillar 05', true,  true,  false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('abdm_fhir_interoperability','ABDM & FHIR R4 Interoperability',         'Pillar 06', false, true,  false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('smart_hospital_ops',       'Smart Hospital Operations & Forecasting',  'Pillar 07', false, false, false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('telemedicine_rpm',         'Telemedicine & Remote Patient Monitoring', 'Pillar 08', true,  true,  false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('revenue_insurance_pmjay',  'Revenue, Insurance & PM-JAY Intelligence', 'Pillar 09', false, true,  false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('patient_family_companion', 'Patient & Family Digital Companion',       'Pillar 10', false, true,  false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('emergency_disaster_coord', 'Emergency Triage & Disaster Coordination', 'Pillar 11', true,  true,  false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('population_health_ncd',    'Population Health & NCD Registries',       'Pillar 12', true,  true,  false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('universal_health_timeline','Universal Patient Health Timeline',        'Breakthrough A', true,  true, false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('hospital_resource_exchange','Hospital-to-Hospital Resource Exchange',  'Breakthrough B', false, true, false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('ai_ops_agent',             'AI Hospital Operations Agent',             'Breakthrough C', false, true, false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('clinical_knowledge_engine','Clinical Knowledge & Evidence Engine',     'Breakthrough D', true,  true, false, false, false, false, false, false, 1, CURRENT_TIMESTAMP),
  ('low_connectivity_india',   'Low-Connectivity India Offline Access',    'Breakthrough E', false, true, false, false, false, false, false, false, 1, CURRENT_TIMESTAMP)
ON CONFLICT ("featureKey") DO NOTHING;
