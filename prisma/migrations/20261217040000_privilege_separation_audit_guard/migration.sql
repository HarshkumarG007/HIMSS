-- Milestone 02 (Stage 2): Database Privilege Separation & Audit Trigger Hardening
-- 1. Hardens prevent_audit_log_mutation() so hims.allow_audit_purge = 'on' is honored
--    exclusively for the table owner / superuser role (never a restricted runtime role).
-- 2. Revokes implicit PUBLIC grants on schema public, tables, sequences, and functions.

CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
DECLARE
  table_owner_oid oid;
BEGIN
  SELECT relowner
    INTO table_owner_oid
  FROM pg_class
  WHERE oid = TG_RELID;

  IF TG_OP = 'DELETE'
     AND current_setting('hims.allow_audit_purge', true) = 'on'
     AND (
       (table_owner_oid IS NOT NULL AND pg_has_role(current_user, table_owner_oid, 'MEMBER'))
       OR EXISTS (
         SELECT 1
         FROM pg_roles
         WHERE rolname = current_user
           AND rolsuper
       )
     ) THEN
    RETURN OLD;
  END IF;

  RAISE EXCEPTION 'AuditLog is append-only; % operation rejected for role %', TG_OP, current_user;
END;
$$ LANGUAGE plpgsql;

REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
