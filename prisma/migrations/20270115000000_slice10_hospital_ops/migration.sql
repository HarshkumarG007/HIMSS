-- Slice 10: Advanced Hospital Operations (OT Scheduling, Blood Bank, Ambulance Dispatch)
CREATE TYPE "OtBookingStatus" AS ENUM ('SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');
CREATE TYPE "BloodGroup" AS ENUM ('A_POS', 'A_NEG', 'B_POS', 'B_NEG', 'AB_POS', 'AB_NEG', 'O_POS', 'O_NEG');
CREATE TYPE "BloodComponent" AS ENUM ('WHOLE', 'PRBC', 'FFP', 'PLATELETS');
CREATE TYPE "BloodUnitStatus" AS ENUM ('AVAILABLE', 'RESERVED', 'ISSUED', 'DISCARDED', 'EXPIRED');
CREATE TYPE "AmbulanceStatus" AS ENUM ('AVAILABLE', 'DISPATCHED', 'MAINTENANCE');
CREATE TYPE "DispatchStatus" AS ENUM ('DISPATCHED', 'ARRIVED', 'COMPLETED', 'CANCELLED');

CREATE TABLE "OtBooking" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "otRoom" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "surgeonId" TEXT NOT NULL,
  "procedureName" TEXT NOT NULL,
  "scheduledStart" TIMESTAMP(3) NOT NULL,
  "scheduledEnd" TIMESTAMP(3) NOT NULL,
  "status" "OtBookingStatus" NOT NULL DEFAULT 'SCHEDULED',
  "whoChecklistPassed" BOOLEAN NOT NULL DEFAULT false,
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OtBooking_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OtBook_end_after_start" CHECK ("scheduledEnd" > "scheduledStart"),
  CONSTRAINT "OtBooking_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "OtBooking_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "OtBooking_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "OtBooking_surgeonId_fkey" FOREIGN KEY ("surgeonId") REFERENCES "Doctor"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "OtBook_org_fac_room_idx" ON "OtBooking"("organizationId", "facilityId", "otRoom", "scheduledStart");

CREATE TABLE "BloodUnit" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "bagNumber" TEXT NOT NULL,
  "bloodGroup" "BloodGroup" NOT NULL,
  "component" "BloodComponent" NOT NULL,
  "expiryDate" TIMESTAMP(3) NOT NULL,
  "status" "BloodUnitStatus" NOT NULL DEFAULT 'AVAILABLE',
  "reservedForPatientId" TEXT,
  "issuedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BloodUnit_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BloodUnit_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "BloodUnit_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "BloodUnit_reservedForPatientId_fkey" FOREIGN KEY ("reservedForPatientId") REFERENCES "Patient"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "BloodUnit_org_fac_bag_key" ON "BloodUnit"("organizationId", "facilityId", "bagNumber");
CREATE INDEX "BloodUnit_org_fac_stat_grp_idx" ON "BloodUnit"("organizationId", "facilityId", "status", "bloodGroup");

CREATE TABLE "AmbulanceUnit" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "vehicleNumber" TEXT NOT NULL,
  "driverName" TEXT NOT NULL,
  "contactPhone" TEXT NOT NULL,
  "status" "AmbulanceStatus" NOT NULL DEFAULT 'AVAILABLE',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AmbulanceUnit_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AmbulanceUnit_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AmbulanceUnit_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "AmbUnit_org_fac_veh_key" ON "AmbulanceUnit"("organizationId", "facilityId", "vehicleNumber");

CREATE TABLE "AmbulanceDispatch" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "dispatchNumber" TEXT NOT NULL,
  "ambulanceId" TEXT NOT NULL,
  "patientId" TEXT,
  "destination" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "status" "DispatchStatus" NOT NULL DEFAULT 'DISPATCHED',
  "dispatchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AmbulanceDispatch_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AmbulanceDispatch_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AmbulanceDispatch_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AmbulanceDispatch_ambulanceId_fkey" FOREIGN KEY ("ambulanceId") REFERENCES "AmbulanceUnit"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "AmbulanceDispatch_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "AmbDisp_org_fac_num_key" ON "AmbulanceDispatch"("organizationId", "facilityId", "dispatchNumber");
CREATE INDEX "AmbDisp_org_fac_stat_idx" ON "AmbulanceDispatch"("organizationId", "facilityId", "status", "dispatchedAt");

DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY['OtBooking', 'BloodUnit', 'AmbulanceUnit', 'AmbulanceDispatch'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL USING ("organizationId" = NULLIF(current_setting(''app.current_org_id'', true), '''') AND "facilityId" = NULLIF(current_setting(''app.current_facility_id'', true), '''')) WITH CHECK ("organizationId" = NULLIF(current_setting(''app.current_org_id'', true), '''') AND "facilityId" = NULLIF(current_setting(''app.current_facility_id'', true), ''''))',
      'tenant_iso_' || lower(v_tbl),
      v_tbl
    );
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', v_tbl);
  END LOOP;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON TABLE public."OtBooking", public."BloodUnit", public."AmbulanceUnit", public."AmbulanceDispatch" TO "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON TABLE public."OtBooking", public."BloodUnit", public."AmbulanceUnit", public."AmbulanceDispatch" FROM "hims_audit_reader"';
  END IF;
END $$;
