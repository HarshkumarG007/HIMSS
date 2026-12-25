-- Slice 16B-3 & 16B-4: EmergencyTransfer pre-arrival handoff (around 108/112)
-- and Bed cleaning turnaround lifecycle timestamps.
--
-- Security & Integrity Invariants:
--  1. EmergencyTransfer enforces ENABLE + FORCE ROW LEVEL SECURITY failing closed without tenant GUCs.
--  2. Scoped unique idempotencyKey + requestHash prevents duplicate transfer handoffs.
--  3. RECEIVED_ACKNOWLEDGED / ARRIVED require acknowledger, timestamp, and >=5-char note.
--  4. DB lifecycle trigger blocks version rollback and mutating/reopening ARRIVED or CANCELLED rows.
--  5. hims_app holds SELECT, INSERT, UPDATE only (no DELETE). hims_audit_reader holds ZERO grants.

-- 1. Bed cleaning turnaround columns
ALTER TABLE public."Bed"
  ADD COLUMN "lastDirtyAt" TIMESTAMP(3),
  ADD COLUMN "cleaningStartedAt" TIMESTAMP(3),
  ADD COLUMN "lastCleanedAt" TIMESTAMP(3),
  ADD COLUMN "lastTurnaroundMinutes" INTEGER;

ALTER TABLE public."Bed"
  ADD CONSTRAINT "Bed_turnaround_nonneg"
    CHECK ("lastTurnaroundMinutes" IS NULL OR "lastTurnaroundMinutes" >= 0);

-- 2. EmergencyTransfer enum & table
CREATE TYPE "EmergencyTransferStatus" AS ENUM (
  'REQUESTED',
  'IN_TRANSIT',
  'RECEIVED_ACKNOWLEDGED',
  'ARRIVED',
  'CANCELLED'
);

CREATE TABLE public."EmergencyTransfer" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "receivingFacilityId" TEXT,
  "patientId" TEXT NOT NULL,
  "ambulanceDispatchId" TEXT,
  "transferNumber" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "requestHash" VARCHAR(64) NOT NULL,
  "destinationLabel" TEXT NOT NULL,
  "emsReferenceCode" TEXT,
  "etaMinutes" INTEGER,
  "bedReady" BOOLEAN NOT NULL DEFAULT false,
  "specialistReady" BOOLEAN NOT NULL DEFAULT false,
  "stabilizationChecklistJson" JSONB NOT NULL,
  "clinicalHandoffSummary" TEXT NOT NULL,
  "status" "EmergencyTransferStatus" NOT NULL DEFAULT 'REQUESTED',
  "version" INTEGER NOT NULL DEFAULT 1,
  "requestedById" TEXT NOT NULL,
  "acknowledgedById" TEXT,
  "acknowledgedAt" TIMESTAMP(3),
  "acknowledgementNote" TEXT,
  "arrivedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "EmergencyTransfer_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EmergTrans_idem_len" CHECK (char_length(btrim("idempotencyKey")) >= 8),
  CONSTRAINT "EmergTrans_version_pos" CHECK ("version" >= 1),
  CONSTRAINT "EmergTrans_eta_bounds" CHECK ("etaMinutes" IS NULL OR ("etaMinutes" >= 0 AND "etaMinutes" <= 1440)),
  CONSTRAINT "EmergTrans_ack_gate" CHECK (
    "status" NOT IN ('RECEIVED_ACKNOWLEDGED', 'ARRIVED')
    OR (
      "acknowledgedById" IS NOT NULL
      AND "acknowledgedAt" IS NOT NULL
      AND "acknowledgementNote" IS NOT NULL
      AND char_length(btrim("acknowledgementNote")) >= 5
    )
  ),
  CONSTRAINT "EmergencyTransfer_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "EmergencyTransfer_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES public."Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "EmergencyTransfer_receivingFacilityId_fkey" FOREIGN KEY ("receivingFacilityId") REFERENCES public."Facility"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "EmergencyTransfer_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES public."Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "EmergencyTransfer_ambulanceDispatchId_fkey" FOREIGN KEY ("ambulanceDispatchId") REFERENCES public."AmbulanceDispatch"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "EmergencyTransfer_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES public."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "EmergencyTransfer_acknowledgedById_fkey" FOREIGN KEY ("acknowledgedById") REFERENCES public."User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "EmergTrans_org_fac_num_key" ON public."EmergencyTransfer"("organizationId", "facilityId", "transferNumber");
CREATE UNIQUE INDEX "EmergTrans_org_fac_idem_key" ON public."EmergencyTransfer"("organizationId", "facilityId", "idempotencyKey");
CREATE INDEX "EmergTrans_org_fac_stat_idx" ON public."EmergencyTransfer"("organizationId", "facilityId", "status", "createdAt");

ALTER TABLE public."EmergencyTransfer" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."EmergencyTransfer" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_iso_emergencytransfer"
  ON public."EmergencyTransfer"
  FOR ALL
  USING (
    "organizationId" = NULLIF(current_setting('app.current_org_id', true), '')
    AND "facilityId" = NULLIF(current_setting('app.current_facility_id', true), '')
  )
  WITH CHECK (
    "organizationId" = NULLIF(current_setting('app.current_org_id', true), '')
    AND "facilityId" = NULLIF(current_setting('app.current_facility_id', true), '')
  );
REVOKE ALL ON TABLE public."EmergencyTransfer" FROM PUBLIC;

-- 3. DB-enforced lifecycle & monotonic version guard on EmergencyTransfer
CREATE OR REPLACE FUNCTION public.enforce_emergency_transfer_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."version" < OLD."version" THEN
    RAISE EXCEPTION 'ABORT: EmergencyTransfer version cannot decrease (% -> %).', OLD."version", NEW."version";
  END IF;
  IF OLD."status" IN ('ARRIVED', 'CANCELLED') THEN
    RAISE EXCEPTION 'ABORT: Terminal EmergencyTransfer (%) in status % cannot be modified or reopened to %.', OLD."id", OLD."status", NEW."status";
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_emergencytransfer_lifecycle
  BEFORE UPDATE ON public."EmergencyTransfer"
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_emergency_transfer_lifecycle();

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON TABLE public."EmergencyTransfer" TO "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON TABLE public."EmergencyTransfer" FROM "hims_audit_reader"';
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.enforce_emergency_transfer_lifecycle() FROM PUBLIC;
