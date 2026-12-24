-- Slice 8: Tariff Rate Master, TPA/Insurance Claims & Shift Cash-Drawer Handover
CREATE TYPE "InsuranceClaimStatus" AS ENUM ('PRE_AUTH', 'SUBMITTED', 'QUERY_RAISED', 'APPROVED', 'REJECTED', 'SETTLED');
CREATE TYPE "CashShiftStatus" AS ENUM ('OPEN', 'CLOSED');

CREATE TABLE "TariffItem" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "category" "BillItemCategory" NOT NULL,
  "description" TEXT NOT NULL,
  "hsnSacCode" TEXT,
  "unitPricePaise" INTEGER NOT NULL,
  "gstRateBps" INTEGER NOT NULL DEFAULT 500,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TariffItem_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Tariff_price_nonneg" CHECK ("unitPricePaise" >= 0),
  CONSTRAINT "Tariff_gst_bounds" CHECK ("gstRateBps" >= 0 AND "gstRateBps" <= 2800),
  CONSTRAINT "TariffItem_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "TariffItem_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "TariffItem_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "Tariff_org_fac_code_key" ON "TariffItem"("organizationId", "facilityId", "code");
CREATE INDEX "Tariff_org_fac_act_cat_idx" ON "TariffItem"("organizationId", "facilityId", "active", "category");

CREATE TABLE "InsuranceClaim" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "claimNumber" TEXT NOT NULL,
  "billId" TEXT NOT NULL,
  "tpaName" TEXT NOT NULL,
  "schemeName" TEXT,
  "policyNumber" TEXT NOT NULL,
  "status" "InsuranceClaimStatus" NOT NULL DEFAULT 'PRE_AUTH',
  "requestedPaise" INTEGER NOT NULL,
  "approvedPaise" INTEGER NOT NULL DEFAULT 0,
  "settledPaise" INTEGER NOT NULL DEFAULT 0,
  "remarks" TEXT,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "InsuranceClaim_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "InsClaim_amt_nonneg" CHECK ("requestedPaise" >= 0 AND "approvedPaise" >= 0 AND "settledPaise" >= 0),
  CONSTRAINT "InsuranceClaim_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "InsuranceClaim_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "InsuranceClaim_billId_fkey" FOREIGN KEY ("billId") REFERENCES "Bill"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "InsuranceClaim_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "InsClaim_org_fac_num_key" ON "InsuranceClaim"("organizationId", "facilityId", "claimNumber");
CREATE INDEX "InsClaim_org_fac_stat_idx" ON "InsuranceClaim"("organizationId", "facilityId", "status", "createdAt");

CREATE TABLE "CashDrawerShift" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "facilityId" TEXT NOT NULL,
  "shiftNumber" TEXT NOT NULL,
  "operatorUserId" TEXT NOT NULL,
  "status" "CashShiftStatus" NOT NULL DEFAULT 'OPEN',
  "openingFloatPaise" INTEGER NOT NULL DEFAULT 0,
  "expectedCashPaise" INTEGER NOT NULL DEFAULT 0,
  "countedCashPaise" INTEGER,
  "variancePaise" INTEGER,
  "varianceNote" TEXT,
  "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "closedAt" TIMESTAMP(3),
  "closedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CashDrawerShift_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CashShift_float_nonneg" CHECK ("openingFloatPaise" >= 0),
  CONSTRAINT "CashShift_variance_note" CHECK ("variancePaise" IS NULL OR "variancePaise" = 0 OR ("varianceNote" IS NOT NULL AND char_length(btrim("varianceNote")) >= 10)),
  CONSTRAINT "CashDrawerShift_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "CashDrawerShift_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "CashDrawerShift_operatorUserId_fkey" FOREIGN KEY ("operatorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "CashDrawerShift_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "CashShift_org_fac_num_key" ON "CashDrawerShift"("organizationId", "facilityId", "shiftNumber");
CREATE INDEX "CashShift_org_fac_stat_idx" ON "CashDrawerShift"("organizationId", "facilityId", "status", "openedAt");

DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY['TariffItem', 'InsuranceClaim', 'CashDrawerShift'] LOOP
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
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON TABLE public."TariffItem", public."InsuranceClaim", public."CashDrawerShift" TO "hims_app"';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
    EXECUTE 'REVOKE ALL ON TABLE public."TariffItem", public."InsuranceClaim", public."CashDrawerShift" FROM "hims_audit_reader"';
  END IF;
END $$;
