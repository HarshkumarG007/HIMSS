-- R4: Allow external auditor role `hims_audit_reader` to inspect export checkpoints cleanly (read-only).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'GRANT SELECT ON "AuditExport" TO "hims_audit_reader"';
  END IF;
END $$;
