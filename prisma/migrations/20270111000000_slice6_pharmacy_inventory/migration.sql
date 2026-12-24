-- Slice 6: Pharmacy & Inventory Intelligence
-- (MedicationCatalog, PharmacyBatch, PurchaseOrder, GoodsReceipt, PharmacyDispense)
--
-- Security & Integrity Invariants:
--  1. All 5 tables carry ENABLE + FORCE ROW LEVEL SECURITY failing closed when tenant GUCs are unset.
--  2. GoodsReceipt and PharmacyDispense are strictly append-only (triggers + SELECT/INSERT only).
--  3. Non-negative stock & monetary CHECK constraints prevent negative inventory or paise under concurrency.
--  4. hims_audit_reader holds ZERO grants on all Slice 6 tables.

CREATE TYPE "DrugSchedule" AS ENUM ('NONE', 'H', 'H1', 'X');
CREATE TYPE "PurchaseOrderStatus" AS ENUM ('DRAFT', 'ORDERED', 'RECEIVED', 'CANCELLED');

CREATE TABLE "MedicationCatalog" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "genericName" TEXT NOT NULL,
  "brandName" TEXT,
  "dosageForm" TEXT NOT NULL,
  "strength" TEXT NOT NULL,
  "drugSchedule" "DrugSchedule" NOT NULL DEFAULT 'NONE',
  "gstRateBps" INTEGER NOT NULL DEFAULT 500,
  "mrpPaise" INTEGER NOT NULL,
  "reorderLevel" INTEGER NOT NULL DEFAULT 10,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "MedicationCatalog_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MedCat_gst_bounds" CHECK ("gstRateBps" >= 0 AND "gstRateBps" <= 2800),
  CONSTRAINT "MedCat_mrp_nonneg" CHECK ("mrpPaise" >= 0),
  CONSTRAINT "MedCat_reorder_nonneg" CHECK ("reorderLevel" >= 0),
  CONSTRAINT "MedicationCatalog_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "MedicationCatalog_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "MedicationCatalog_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "MedCat_org_fac_code_key" ON "MedicationCatalog"("organizationId", "facilityId", "code");
CREATE INDEX "MedCat_org_fac_act_name_idx" ON "MedicationCatalog"("organizationId", "facilityId", "active", "genericName");

CREATE TABLE "PharmacyBatch" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "medicationId" TEXT NOT NULL,
  "batchNumber" TEXT NOT NULL,
  "expiryDate" TIMESTAMP(3) NOT NULL,
  "quantityOnHand" INTEGER NOT NULL DEFAULT 0,
  "unitCostPaise" INTEGER NOT NULL,
  "mrpPaise" INTEGER NOT NULL,
  "supplierName" TEXT,
  "recallLocked" BOOLEAN NOT NULL DEFAULT false,
  "recallReason" TEXT,
  "recalledAt" TIMESTAMP(3),
  "recalledById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "PharmacyBatch_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PharmBatch_qty_nonneg" CHECK ("quantityOnHand" >= 0),
  CONSTRAINT "PharmBatch_cost_nonneg" CHECK ("unitCostPaise" >= 0),
  CONSTRAINT "PharmBatch_mrp_nonneg" CHECK ("mrpPaise" >= 0),
  CONSTRAINT "PharmBatch_recall_reason" CHECK (NOT "recallLocked" OR ("recallReason" IS NOT NULL AND char_length(btrim("recallReason")) >= 5)),
  CONSTRAINT "PharmacyBatch_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PharmacyBatch_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PharmacyBatch_medicationId_fkey" FOREIGN KEY ("medicationId") REFERENCES "MedicationCatalog"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PharmacyBatch_recalledById_fkey" FOREIGN KEY ("recalledById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "PharmBatch_org_fac_med_lot_key" ON "PharmacyBatch"("organizationId", "facilityId", "medicationId", "batchNumber");
CREATE INDEX "PharmBatch_fefo_idx" ON "PharmacyBatch"("organizationId", "facilityId", "medicationId", "expiryDate");

CREATE TABLE "PurchaseOrder" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "poNumber" TEXT NOT NULL,
  "supplierName" TEXT NOT NULL,
  "status" "PurchaseOrderStatus" NOT NULL DEFAULT 'DRAFT',
  "totalEstimatedPaise" INTEGER NOT NULL DEFAULT 0,
  "notes" TEXT,
  "createdById" TEXT NOT NULL,
  "receivedById" TEXT,
  "receivedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "PurchaseOrder_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PurOrd_total_nonneg" CHECK ("totalEstimatedPaise" >= 0),
  CONSTRAINT "PurchaseOrder_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PurchaseOrder_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PurchaseOrder_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PurchaseOrder_receivedById_fkey" FOREIGN KEY ("receivedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "PurOrd_org_fac_num_key" ON "PurchaseOrder"("organizationId", "facilityId", "poNumber");
CREATE INDEX "PurOrd_org_fac_stat_idx" ON "PurchaseOrder"("organizationId", "facilityId", "status", "createdAt");

CREATE TABLE "GoodsReceipt" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "purchaseOrderId" TEXT,
  "medicationId" TEXT NOT NULL,
  "batchId" TEXT NOT NULL,
  "quantityReceived" INTEGER NOT NULL,
  "unitCostPaise" INTEGER NOT NULL,
  "invoiceNumber" TEXT,
  "receivedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "GoodsReceipt_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "GoodsRec_qty_pos" CHECK ("quantityReceived" > 0),
  CONSTRAINT "GoodsRec_cost_nonneg" CHECK ("unitCostPaise" >= 0),
  CONSTRAINT "GoodsReceipt_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "GoodsReceipt_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "GoodsReceipt_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "PurchaseOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "GoodsReceipt_medicationId_fkey" FOREIGN KEY ("medicationId") REFERENCES "MedicationCatalog"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "GoodsReceipt_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "PharmacyBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "GoodsReceipt_receivedById_fkey" FOREIGN KEY ("receivedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "GoodsRec_org_fac_dt_idx" ON "GoodsReceipt"("organizationId", "facilityId", "createdAt");

CREATE TABLE "PharmacyDispense" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "dispenseNumber" TEXT NOT NULL,
  "patientId" TEXT NOT NULL,
  "consultationId" TEXT,
  "prescriptionRef" TEXT,
  "medicationId" TEXT NOT NULL,
  "batchId" TEXT NOT NULL,
  "quantityDispensed" INTEGER NOT NULL,
  "unitMrpPaise" INTEGER NOT NULL,
  "lineTotalPaise" INTEGER NOT NULL,
  "allergyConflictAcked" BOOLEAN NOT NULL DEFAULT false,
  "allergyConflictReason" TEXT,
  "dispensedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "PharmacyDispense_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PharmDisp_qty_pos" CHECK ("quantityDispensed" > 0),
  CONSTRAINT "PharmDisp_price_nonneg" CHECK ("unitMrpPaise" >= 0 AND "lineTotalPaise" >= 0),
  CONSTRAINT "PharmDisp_ack_reason" CHECK (NOT "allergyConflictAcked" OR ("allergyConflictReason" IS NOT NULL AND char_length(btrim("allergyConflictReason")) >= 5)),
  CONSTRAINT "PharmacyDispense_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PharmacyDispense_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PharmacyDispense_patientId_fkey" FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PharmacyDispense_medicationId_fkey" FOREIGN KEY ("medicationId") REFERENCES "MedicationCatalog"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PharmacyDispense_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "PharmacyBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "PharmacyDispense_dispensedById_fkey" FOREIGN KEY ("dispensedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "PharmDisp_org_fac_num_key" ON "PharmacyDispense"("organizationId", "facilityId", "dispenseNumber");
CREATE INDEX "PharmDisp_org_fac_pat_idx" ON "PharmacyDispense"("organizationId", "facilityId", "patientId", "createdAt");

-- Enable + force RLS and fail-closed tenant isolation policies
DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY['MedicationCatalog', 'PharmacyBatch', 'PurchaseOrder', 'GoodsReceipt', 'PharmacyDispense'] LOOP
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

-- Strict append-only triggers on GoodsReceipt & PharmacyDispense
CREATE TRIGGER trg_goodsreceipt_immutable
  BEFORE UPDATE OR DELETE ON public."GoodsReceipt"
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_append_only_mutation();

CREATE TRIGGER trg_pharmacydispense_immutable
  BEFORE UPDATE OR DELETE ON public."PharmacyDispense"
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_append_only_mutation();

-- Conditional least-privilege grants
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON TABLE public."MedicationCatalog", public."PharmacyBatch", public."PurchaseOrder" TO "hims_app"';
    EXECUTE 'GRANT SELECT, INSERT ON TABLE public."GoodsReceipt", public."PharmacyDispense" TO "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON TABLE public."MedicationCatalog", public."PharmacyBatch", public."PurchaseOrder", public."GoodsReceipt", public."PharmacyDispense" FROM "hims_audit_reader"';
  END IF;
END $$;
