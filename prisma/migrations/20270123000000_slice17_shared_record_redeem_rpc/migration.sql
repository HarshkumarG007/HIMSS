-- Slice 17 Follow-Up (#51): Narrow SECURITY DEFINER RPC for token-hash-only
-- redemption of SharedHealthRecordGrant records.
--
-- Security & Privacy Invariants:
--  1. Validates exact 64-char lowercase hex SHA-256 hash format before lookup.
--  2. Enforces status = 'ACTIVE', revokedAt IS NULL, expiresAt > CURRENT_TIMESTAMP,
--     mentalHealthExcluded = true, active Facility, and active Organization inside DB.
--  3. Returns ONLY grant metadata + tenant IDs (zero PHI returned from RPC, zero recipientLabel).
--  4. Pinned search_path = public, pg_temp; EXECUTE granted strictly to hims_app (zero to PUBLIC/hims_audit_reader).

CREATE OR REPLACE FUNCTION public.resolve_shared_record_grant_by_hash(p_access_code_hash text)
RETURNS TABLE (
  grant_id text,
  organization_id text,
  facility_id text,
  facility_code text,
  facility_name text,
  patient_id text,
  grant_ref text,
  recipient_kind "RecordShareRecipientKind",
  allowed_scopes_json jsonb,
  mental_health_excluded boolean,
  expires_at timestamp(3),
  access_code_hash varchar(64)
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT
    g."id" AS grant_id,
    g."organizationId" AS organization_id,
    g."facilityId" AS facility_id,
    f."code" AS facility_code,
    f."name" AS facility_name,
    g."patientId" AS patient_id,
    g."grantRef" AS grant_ref,
    g."recipientKind" AS recipient_kind,
    g."allowedScopesJson" AS allowed_scopes_json,
    g."mentalHealthExcluded" AS mental_health_excluded,
    g."expiresAt" AS expires_at,
    g."accessCodeHash" AS access_code_hash
  FROM public."SharedHealthRecordGrant" g
  JOIN public."Organization" o ON o."id" = g."organizationId" AND o."active" = true
  JOIN public."Facility" f ON f."id" = g."facilityId" AND f."active" = true
  WHERE p_access_code_hash ~ '^[a-f0-9]{64}$'
    AND g."accessCodeHash" = p_access_code_hash
    AND g."status" = 'ACTIVE'
    AND g."revokedAt" IS NULL
    AND g."expiresAt" > CURRENT_TIMESTAMP
    AND g."mentalHealthExcluded" = true
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.resolve_shared_record_grant_by_hash(text) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.resolve_shared_record_grant_by_hash(text) TO "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.resolve_shared_record_grant_by_hash(text) FROM "hims_audit_reader"';
  END IF;
END $$;
