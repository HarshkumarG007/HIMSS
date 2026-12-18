-- Milestone 02 (Stage 2): Idempotent Least-Privilege PostgreSQL Hardening Script
-- Executed as the database owner / migration operator (e.g., neondb_owner on Neon, postgres on CI).
-- Prerequisites: Roles `hims_app` and `hims_audit_reader` must already exist
-- (provisioned via Neon create_postgres_role on Neon branches, or local test script on localhost/CI).

DO $$
DECLARE
  v_owner text;
BEGIN
  SELECT pg_get_userbyid(c.relowner)
    INTO v_owner
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname = 'AuditLog'
    AND c.relkind = 'r';

  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'Table public."AuditLog" not found; run prisma migrate deploy first';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    RAISE EXCEPTION 'Role "hims_app" does not exist; provision it via Neon before applying privileges';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    RAISE EXCEPTION 'Role "hims_audit_reader" does not exist; provision it via Neon before applying privileges';
  END IF;

  -- Enforce least-privilege cluster flags (assert rather than ALTER for managed cloud roles)
  IF EXISTS (
    SELECT 1
    FROM pg_roles
    WHERE rolname IN ('hims_app', 'hims_audit_reader')
      AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication OR NOT rolcanlogin)
  ) THEN
    RAISE EXCEPTION 'Restricted role holds unexpected superuser/elevated cluster flags or lacks LOGIN';
  END IF;

  -- Strip all inherited PUBLIC grants and blanket role defaults in schema public
  EXECUTE 'REVOKE ALL ON SCHEMA public FROM PUBLIC, "hims_app", "hims_audit_reader"';
  EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, "hims_app", "hims_audit_reader"';
  EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, "hims_app", "hims_audit_reader"';
  EXECUTE 'REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, "hims_app", "hims_audit_reader"';
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO "hims_app"', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO "hims_audit_reader"', current_database());

  -- Lock future default privileges for the migration owner (fail-closed for future tables)
  EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC, "hims_app", "hims_audit_reader"', v_owner);
  EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC, "hims_app", "hims_audit_reader"', v_owner);
  EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM PUBLIC, "hims_app", "hims_audit_reader"', v_owner);

  -- Schema USAGE only (strictly NO CREATE privilege on public)
  EXECUTE 'GRANT USAGE ON SCHEMA public TO "hims_app"';
  EXECUTE 'GRANT USAGE ON SCHEMA public TO "hims_audit_reader"';

  -- 1) hims_app: Read + Insert + Update (NO DELETE, NO TRUNCATE) on operational/clinical/counter tables
  EXECUTE 'GRANT SELECT, INSERT, UPDATE ON
    "User",
    "Patient",
    "Doctor",
    "Appointment",
    "Ward",
    "Bed",
    "Admission",
    "Bill",
    "UhidCounter",
    "BillCounter"
  TO "hims_app"';

  -- 2) hims_app: Read + Insert + Update + Delete strictly on pre-discharge line items & rate-limit buckets
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON
    "BillItem",
    "LoginAttempt"
  TO "hims_app"';

  -- 3) hims_app: Strict append-only (SELECT + INSERT ONLY; ZERO UPDATE/DELETE/TRUNCATE) on financial/clinical/audit ledgers
  EXECUTE 'GRANT SELECT, INSERT ON
    "AuditLog",
    "Payment",
    "Consultation",
    "PrescriptionItem",
    "Discharge"
  TO "hims_app"';

  -- _prisma_migrations stays completely inaccessible (0 grants) to both runtime & audit_reader

  -- 4) hims_app: Lock-free sequence allocation ONLY (USAGE/SELECT for nextval/currval; ZERO UPDATE/setval)
  IF NOT EXISTS (SELECT 1 FROM pg_sequences WHERE schemaname = 'public' AND sequencename = 'uhid_seq')
     OR NOT EXISTS (SELECT 1 FROM pg_sequences WHERE schemaname = 'public' AND sequencename = 'bill_seq') THEN
    RAISE EXCEPTION 'Required sequences ("uhid_seq", "bill_seq") missing; run prisma migrate deploy first';
  END IF;
  EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE "uhid_seq", "bill_seq" TO "hims_app"';

  -- 5) hims_audit_reader: Read-only SELECT strictly on AuditLog (0 PII/PHI/credential tables, 0 sequences, 0 mutations)
  EXECUTE 'GRANT SELECT ON "AuditLog" TO "hims_audit_reader"';
END $$;
