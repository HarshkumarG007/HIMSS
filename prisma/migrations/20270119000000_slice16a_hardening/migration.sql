-- Slice 16A Hardening (#47): Additive database-integrity migration for Slice 16A.
-- Does NOT modify already-committed Migration #46.
--
-- Guarantees enforced inside PostgreSQL:
--  1. ClinicalAlert idempotencyKey + requestHash + scoped UNIQUE index (prevents duplicate alerts).
--  2. ClinicalAlert version >= 1 for optimistic concurrency CAS updates.
--  3. ClinicalAlert lifecycle trigger blocks closed->open, escalated->open, and version rollback.
--  4. MedicationReconciliation version + supersedesMedRecId amendment chain + trigger blocking UPDATE/DELETE when OLD.status = 'SIGNED'.
--  5. Append-only ClinicalAlertEvent table with ENABLE + FORCE RLS, immutable trigger, SELECT/INSERT only for hims_app, zero grants for hims_audit_reader.

CREATE TYPE "ClinicalAlertEventType" AS ENUM ('CREATED', 'ESCALATED', 'ACKNOWLEDGED', 'DISMISSED');

-- 1. ClinicalAlert idempotency & version columns
ALTER TABLE public."ClinicalAlert"
  ADD COLUMN "idempotencyKey" TEXT,
  ADD COLUMN "requestHash" VARCHAR(64),
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE public."ClinicalAlert"
  ADD CONSTRAINT "ClinAlert_version_pos" CHECK ("version" >= 1),
  ADD CONSTRAINT "ClinAlert_idem_len" CHECK ("idempotencyKey" IS NULL OR char_length(btrim("idempotencyKey")) >= 8);

CREATE UNIQUE INDEX "ClinAlert_org_fac_idem_key"
  ON public."ClinicalAlert"("organizationId", "facilityId", "idempotencyKey");

-- 2. MedicationReconciliation versioned amendment chain
ALTER TABLE public."MedicationReconciliation"
  ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "supersedesMedRecId" TEXT;

ALTER TABLE public."MedicationReconciliation"
  ADD CONSTRAINT "MedRec_version_pos" CHECK ("version" >= 1),
  ADD CONSTRAINT "MedicationReconciliation_supersedesMedRecId_fkey"
    FOREIGN KEY ("supersedesMedRecId") REFERENCES public."MedicationReconciliation"("id")
    ON DELETE RESTRICT ON UPDATE CASCADE;

-- 3. Append-only ClinicalAlertEvent table
CREATE TABLE public."ClinicalAlertEvent" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "alertId" TEXT NOT NULL,
  "eventType" "ClinicalAlertEventType" NOT NULL,
  "fromStatus" "ClinicalAlertStatus",
  "toStatus" "ClinicalAlertStatus" NOT NULL,
  "note" TEXT,
  "metadataJson" JSONB,
  "actorUserId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "ClinicalAlertEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ClinicalAlertEvent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public."Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ClinicalAlertEvent_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES public."Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ClinicalAlertEvent_alertId_fkey" FOREIGN KEY ("alertId") REFERENCES public."ClinicalAlert"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "ClinicalAlertEvent_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES public."User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "ClinAlertEvt_org_fac_alert_idx"
  ON public."ClinicalAlertEvent"("organizationId", "facilityId", "alertId", "createdAt");

ALTER TABLE public."ClinicalAlertEvent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."ClinicalAlertEvent" FORCE ROW LEVEL SECURITY;
CREATE POLICY "tenant_iso_clinicalalertevent"
  ON public."ClinicalAlertEvent"
  FOR ALL
  USING (
    "organizationId" = NULLIF(current_setting('app.current_org_id', true), '')
    AND "facilityId" = NULLIF(current_setting('app.current_facility_id', true), '')
  )
  WITH CHECK (
    "organizationId" = NULLIF(current_setting('app.current_org_id', true), '')
    AND "facilityId" = NULLIF(current_setting('app.current_facility_id', true), '')
  );
REVOKE ALL ON TABLE public."ClinicalAlertEvent" FROM PUBLIC;

-- 4. DB-enforced immutability trigger on SIGNED MedicationReconciliation
CREATE OR REPLACE FUNCTION public.prevent_signed_medrec_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD."status" = 'SIGNED' THEN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'ABORT: Signed MedicationReconciliation (%) is immutable and cannot be deleted.', OLD."id";
    END IF;
    RAISE EXCEPTION 'ABORT: Signed MedicationReconciliation (%) is immutable; create a new amendment version instead.', OLD."id";
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_medrec_signed_immutable
  BEFORE UPDATE OR DELETE ON public."MedicationReconciliation"
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_signed_medrec_mutation();

-- 5. DB-enforced lifecycle transition & monotonic version guard on ClinicalAlert
CREATE OR REPLACE FUNCTION public.enforce_clinical_alert_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."version" < OLD."version" THEN
    RAISE EXCEPTION 'ABORT: ClinicalAlert version cannot decrease (% -> %).', OLD."version", NEW."version";
  END IF;
  IF OLD."status" IN ('ACKNOWLEDGED', 'DISMISSED') THEN
    RAISE EXCEPTION 'ABORT: Closed ClinicalAlert (%) in status % cannot be modified or reopened to %.', OLD."id", OLD."status", NEW."status";
  END IF;
  IF OLD."status" = 'ESCALATED' AND NEW."status" = 'OPEN' THEN
    RAISE EXCEPTION 'ABORT: Escalated ClinicalAlert (%) cannot revert to OPEN.', OLD."id";
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_clinicalalert_lifecycle
  BEFORE UPDATE ON public."ClinicalAlert"
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_clinical_alert_lifecycle();

-- 6. Strict append-only trigger on ClinicalAlertEvent
CREATE TRIGGER trg_clinicalalertevent_immutable
  BEFORE UPDATE OR DELETE ON public."ClinicalAlertEvent"
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_append_only_mutation();

-- 7. Conditional least-privilege grants
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT SELECT, INSERT ON TABLE public."ClinicalAlertEvent" TO "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON TABLE public."ClinicalAlertEvent" FROM "hims_audit_reader"';
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.prevent_signed_medrec_mutation() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.enforce_clinical_alert_lifecycle() FROM PUBLIC;
