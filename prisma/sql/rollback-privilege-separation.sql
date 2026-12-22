-- Break-Glass Emergency Rollback Script for PostgreSQL Privilege Separation (Stage 2/4 Recovery)
-- Executed ONLY by the database owner on an incident-recovery branch when restricted runtime grants
-- unexpectedly block a runtime workflow. Do NOT use on routine rollouts.
-- Keeps least-privilege boundaries on _prisma_migrations, AuditChainState, and PII/PHI/credential tables.
-- Note: append-only triggers for non-AuditLog tables remain active unless Phase 17.3-B is also rolled back.

DO $$
DECLARE
  tbl record;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT USAGE ON SCHEMA public TO "hims_app"';
    FOR tbl IN
      SELECT tablename
      FROM pg_tables
      WHERE schemaname = 'public'
        AND tablename NOT IN ('_prisma_migrations', 'AuditChainState')
    LOOP
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO "hims_app"', tbl.tablename);
    END LOOP;
    IF to_regclass('public."_prisma_migrations"') IS NOT NULL THEN
      EXECUTE 'REVOKE ALL ON TABLE public."_prisma_migrations" FROM "hims_app"';
    END IF;
    IF to_regclass('public."AuditChainState"') IS NOT NULL THEN
      EXECUTE 'REVOKE ALL ON TABLE public."AuditChainState" FROM "hims_app"';
    END IF;
    EXECUTE 'GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO "hims_app"';
    IF to_regclass('public."AuditLog_seq_seq"') IS NOT NULL THEN
      EXECUTE 'REVOKE UPDATE ON SEQUENCE public."AuditLog_seq_seq" FROM "hims_app"';
      EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE public."AuditLog_seq_seq" TO "hims_app"';
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM "hims_audit_reader"';
    EXECUTE 'GRANT USAGE ON SCHEMA public TO "hims_audit_reader"';
    IF to_regclass('public."AuditLog"') IS NOT NULL THEN
      EXECUTE 'GRANT SELECT ON TABLE public."AuditLog" TO "hims_audit_reader"';
    END IF;
    IF to_regclass('public."AuditExport"') IS NOT NULL THEN
      EXECUTE 'GRANT SELECT ON TABLE public."AuditExport" TO "hims_audit_reader"';
    END IF;
  END IF;
END $$;
