-- Rollback Slice 17 Follow-Up (#51): drop narrow share-grant redemption RPC.
-- Leaves SharedHealthRecordGrant table and existing grants untouched.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls)
  ) THEN
    RAISE EXCEPTION 'ABORT: rollback-slice17-redeem-rpc.sql requires a BYPASSRLS/superuser role.';
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.resolve_shared_record_grant_by_hash(text);
