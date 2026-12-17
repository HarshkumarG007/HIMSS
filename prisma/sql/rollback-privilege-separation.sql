-- Emergency Rollback Script for PostgreSQL Privilege Separation (Stage 2/4 Recovery)
-- Executed ONLY by the database owner if restricted runtime grants unexpectedly block a runtime workflow.
-- Restores schema public usage and operational CRUD grants while preserving trg_audit_log_immutable.

DO $$
BEGIN
  EXECUTE 'GRANT USAGE ON SCHEMA public TO PUBLIC';

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "hims_app"';
    EXECUTE 'GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO "hims_app"';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'GRANT SELECT ON ALL TABLES IN SCHEMA public TO "hims_audit_reader"';
  END IF;
END $$;
