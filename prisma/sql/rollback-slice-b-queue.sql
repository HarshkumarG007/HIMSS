-- Rollback Script for Phase 17 Slice B (Atomic OPD Token Engine & Hybrid Queue)
-- Execute ONLY as neondb_owner / postgres on a dev/staging branch.
-- Refuses execution if any QueueToken rows exist.

DO $$
DECLARE
  v_tok_count int;
  v_null_creators int;
BEGIN
  IF to_regclass('public."QueueToken"') IS NOT NULL THEN
    SELECT COUNT(*) INTO v_tok_count FROM public."QueueToken";
    IF v_tok_count > 0 THEN
      RAISE EXCEPTION 'Refusing Slice B rollback: % QueueToken rows exist.', v_tok_count;
    END IF;
  END IF;
  SELECT COUNT(*) INTO v_null_creators FROM public."Appointment" WHERE "createdById" IS NULL;
  IF v_null_creators > 0 THEN
    RAISE EXCEPTION 'Refusing Slice B rollback: % Appointment rows have NULL createdById.', v_null_creators;
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.resolve_active_facility_by_code(text);
DROP FUNCTION IF EXISTS public.resolve_queue_token_by_code(text);
DROP FUNCTION IF EXISTS public.resolve_kiosk_device(text);

DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['QueueEvent', 'QueueToken', 'KioskDevice'] LOOP
    IF to_regclass('public."' || v_table || '"') IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'tenant_isolation_' || lower(v_table), v_table);
      EXECUTE format('ALTER TABLE %I NO FORCE ROW LEVEL SECURITY', v_table);
      EXECUTE format('ALTER TABLE %I DISABLE ROW LEVEL SECURITY', v_table);
    END IF;
  END LOOP;
END $$;

DROP TABLE IF EXISTS "QueueEvent";
DROP TABLE IF EXISTS "QueueToken";

DROP INDEX IF EXISTS "uniq_active_patient_slot";
DROP INDEX IF EXISTS "uniq_doctor_active_appointment_slot";
CREATE UNIQUE INDEX "uniq_doctor_active_appointment_slot"
  ON "Appointment"("doctorId", "scheduledAt")
  WHERE "status" IN ('BOOKED', 'CONFIRMED', 'CHECKED_IN');

DROP INDEX IF EXISTS "Appointment_slotId_idx";
DROP INDEX IF EXISTS "Appointment_fac_idem_key";

ALTER TABLE "Appointment"
  DROP CONSTRAINT IF EXISTS "Appt_idem_hash_pair",
  DROP CONSTRAINT IF EXISTS "Appt_actor_provenance",
  DROP CONSTRAINT IF EXISTS "Appointment_kioskDeviceId_fkey",
  DROP CONSTRAINT IF EXISTS "Appointment_slotId_fkey",
  DROP CONSTRAINT IF EXISTS "Appointment_departmentId_fkey",
  DROP COLUMN IF EXISTS "requestHash",
  DROP COLUMN IF EXISTS "idempotencyKey",
  DROP COLUMN IF EXISTS "guestRefHash",
  DROP COLUMN IF EXISTS "visitType",
  DROP COLUMN IF EXISTS "channel",
  DROP COLUMN IF EXISTS "kioskDeviceId",
  DROP COLUMN IF EXISTS "slotId",
  DROP COLUMN IF EXISTS "departmentId",
  ALTER COLUMN "createdById" SET NOT NULL;

DROP TABLE IF EXISTS "KioskDevice";

DROP TYPE IF EXISTS "QueueEventType";
DROP TYPE IF EXISTS "QueuePriorityBand";
DROP TYPE IF EXISTS "QueueTokenStatus";
DROP TYPE IF EXISTS "VisitType";
DROP TYPE IF EXISTS "AppointmentChannel";
