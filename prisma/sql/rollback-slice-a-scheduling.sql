-- Rollback Script for Phase 17 Slice A (OPD Scheduling, Capacity & Facility Switcher)
-- Execute ONLY as neondb_owner / postgres on a dev/staging branch (or approved recovery).
-- Will abort if any SlotInstance already has booked counts > 0.

DO $$
DECLARE
  v_booked int;
BEGIN
  IF to_regclass('public."SlotInstance"') IS NOT NULL THEN
    SELECT COUNT(*) INTO v_booked
    FROM public."SlotInstance"
    WHERE ("onsiteBooked" + "followupBooked" + "remoteBooked" + "sharedBooked") > 0;
    IF v_booked > 0 THEN
      RAISE EXCEPTION 'Refusing Slice A rollback: % SlotInstance rows have active bookings.', v_booked;
    END IF;
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.list_user_facilities(text);

DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'QueueSession', 'SlotInstance', 'ScheduleException',
    'ScheduleTemplate', 'PriorityPolicy', 'Resource', 'Room'
  ] LOOP
    IF to_regclass('public."' || v_table || '"') IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS %I ON %I', 'tenant_isolation_' || lower(v_table), v_table);
      EXECUTE format('ALTER TABLE %I NO FORCE ROW LEVEL SECURITY', v_table);
      EXECUTE format('ALTER TABLE %I DISABLE ROW LEVEL SECURITY', v_table);
    END IF;
  END LOOP;
END $$;

DROP TABLE IF EXISTS "QueueSession";
DROP TABLE IF EXISTS "SlotInstance";
DROP TABLE IF EXISTS "ScheduleException";
DROP TABLE IF EXISTS "ScheduleTemplate";
DROP TABLE IF EXISTS "PriorityPolicy";
DROP TABLE IF EXISTS "Resource";
DROP TABLE IF EXISTS "Room";

ALTER TABLE "Doctor" DROP CONSTRAINT IF EXISTS "Doctor_departmentId_fkey";
ALTER TABLE "Doctor" DROP COLUMN IF EXISTS "departmentId";

DROP TYPE IF EXISTS "QueueSessionStatus";
DROP TYPE IF EXISTS "SlotStatus";
DROP TYPE IF EXISTS "ScheduleExceptionKind";
DROP TYPE IF EXISTS "ResourceKind";
DROP TYPE IF EXISTS "RoomStatus";
