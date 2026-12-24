import { randomUUID } from "node:crypto";
import type { DrugSchedule, PurchaseOrderStatus } from "@/generated/prisma/client";
import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import { conflict, notFound, unprocessable } from "@/lib/errors";
import { evaluateAllergyAndMedSafety } from "@/lib/clinical-safety";
import { getIstYear } from "@/lib/ist";

function makeDocNumber(prefix: string): string {
  const year = getIstYear(new Date());
  const suffix = randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase();
  return `${prefix}-${year}-${suffix}`;
}

export async function listMedicationCatalog(
  actor: AuthenticatedUser,
  search?: string
) {
  const verified = assertPermission(actor, "pharmacy:read");
  const tenant = requireTenantContext(verified);
  const q = search?.trim();
  return withTenantRead(tenant, async (tx) => {
    const items = await tx.medicationCatalog.findMany({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        ...(q
          ? {
              OR: [
                { genericName: { contains: q, mode: "insensitive" } },
                { brandName: { contains: q, mode: "insensitive" } },
                { code: { contains: q, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      include: {
        batches: {
          select: {
            quantityOnHand: true,
            expiryDate: true,
            recallLocked: true,
          },
        },
      },
      orderBy: [{ genericName: "asc" }],
      take: 200,
    });

    const now = Date.now();
    return items.map((m) => {
      let usableStock = 0;
      let expiredStock = 0;
      let recalledStock = 0;
      for (const b of m.batches) {
        if (b.recallLocked) recalledStock += b.quantityOnHand;
        else if (b.expiryDate.getTime() < now) expiredStock += b.quantityOnHand;
        else usableStock += b.quantityOnHand;
      }
      const { batches: _b, ...rest } = m;
      void _b;
      return {
        ...rest,
        usableStock,
        expiredStock,
        recalledStock,
        lowStock: usableStock <= m.reorderLevel,
      };
    });
  });
}

export async function createMedicationCatalogItem(
  input: {
    code: string;
    genericName: string;
    brandName?: string;
    dosageForm: string;
    strength: string;
    drugSchedule: DrugSchedule;
    gstRateBps: number;
    mrpPaise: number;
    reorderLevel: number;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "pharmacy:manage");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const code = input.code.toUpperCase();
    const existing = await tx.medicationCatalog.findFirst({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        code,
      },
      select: { id: true },
    });
    if (existing) {
      throw conflict(`Medication code ${code} already exists`, "MEDICATION_CODE_EXISTS");
    }

    const created = await tx.medicationCatalog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        code,
        genericName: input.genericName,
        brandName: input.brandName || null,
        dosageForm: input.dosageForm,
        strength: input.strength,
        drugSchedule: input.drugSchedule,
        gstRateBps: input.gstRateBps,
        mrpPaise: input.mrpPaise,
        reorderLevel: input.reorderLevel,
        createdById: verified.id,
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "PHARMACY_CATALOG_CREATED",
        entityType: "MedicationCatalog",
        entityId: created.id,
        details: { code, genericName: created.genericName, drugSchedule: created.drugSchedule },
      },
    });

    return created;
  });
}

export async function listPharmacyBatches(
  actor: AuthenticatedUser,
  medicationId?: string
) {
  const verified = assertPermission(actor, "pharmacy:read");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, (tx) =>
    tx.pharmacyBatch.findMany({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        ...(medicationId ? { medicationId } : {}),
      },
      include: {
        medication: {
          select: { id: true, code: true, genericName: true, brandName: true, strength: true, drugSchedule: true },
        },
      },
      orderBy: [{ expiryDate: "asc" }, { createdAt: "asc" }],
      take: 250,
    })
  );
}

export async function createPharmacyBatch(
  input: {
    medicationId: string;
    batchNumber: string;
    expiryDate: string;
    quantityOnHand: number;
    unitCostPaise: number;
    mrpPaise: number;
    supplierName?: string;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "pharmacy:manage");
  const tenant = requireTenantContext(verified);
  const expiryDate = new Date(input.expiryDate);

  return withTenantTransaction(tenant, async (tx) => {
    const med = await tx.medicationCatalog.findFirst({
      where: {
        id: input.medicationId,
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
      },
      select: { id: true, code: true },
    });
    if (!med) throw notFound("Medication not found in this facility");

    const dup = await tx.pharmacyBatch.findFirst({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        medicationId: med.id,
        batchNumber: input.batchNumber,
      },
      select: { id: true },
    });
    if (dup) {
      throw conflict(`Batch ${input.batchNumber} already exists for this medication`, "BATCH_EXISTS");
    }

    const batch = await tx.pharmacyBatch.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        medicationId: med.id,
        batchNumber: input.batchNumber,
        expiryDate,
        quantityOnHand: input.quantityOnHand,
        unitCostPaise: input.unitCostPaise,
        mrpPaise: input.mrpPaise,
        supplierName: input.supplierName || null,
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "PHARMACY_BATCH_CREATED",
        entityType: "PharmacyBatch",
        entityId: batch.id,
        details: { code: med.code, batchNumber: batch.batchNumber, quantityOnHand: batch.quantityOnHand },
      },
    });

    return batch;
  });
}

export async function recallPharmacyBatch(
  batchId: string,
  recallReason: string,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "pharmacy:manage");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const batch = await tx.pharmacyBatch.findFirst({
      where: {
        id: batchId,
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
      },
      select: { id: true, batchNumber: true, recallLocked: true },
    });
    if (!batch) throw notFound("Pharmacy batch not found");
    if (batch.recallLocked) {
      throw conflict("Batch is already recall-locked", "ALREADY_RECALLED");
    }

    const updated = await tx.pharmacyBatch.update({
      where: { id: batch.id },
      data: {
        recallLocked: true,
        recallReason,
        recalledAt: new Date(),
        recalledById: verified.id,
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "PHARMACY_BATCH_RECALLED",
        entityType: "PharmacyBatch",
        entityId: batch.id,
        details: { batchNumber: batch.batchNumber, recallReason },
      },
    });

    return updated;
  });
}

export async function listPurchaseOrders(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "pharmacy:read");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, (tx) =>
    tx.purchaseOrder.findMany({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      include: {
        goodsReceipts: {
          include: {
            medication: { select: { code: true, genericName: true } },
            batch: { select: { batchNumber: true, expiryDate: true } },
          },
          orderBy: [{ createdAt: "desc" }],
        },
      },
      orderBy: [{ createdAt: "desc" }],
      take: 100,
    })
  );
}

export async function createPurchaseOrder(
  input: {
    supplierName: string;
    totalEstimatedPaise: number;
    notes?: string;
    status: "DRAFT" | "ORDERED";
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "pharmacy:manage");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const po = await tx.purchaseOrder.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        poNumber: makeDocNumber("PO"),
        supplierName: input.supplierName,
        status: input.status as PurchaseOrderStatus,
        totalEstimatedPaise: input.totalEstimatedPaise,
        notes: input.notes || null,
        createdById: verified.id,
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "PHARMACY_PO_CREATED",
        entityType: "PurchaseOrder",
        entityId: po.id,
        details: { poNumber: po.poNumber, supplierName: po.supplierName, totalEstimatedPaise: po.totalEstimatedPaise },
      },
    });

    return po;
  });
}

export async function receivePurchaseOrderGoods(
  purchaseOrderId: string,
  input: {
    medicationId: string;
    batchNumber: string;
    expiryDate: string;
    quantityReceived: number;
    unitCostPaise: number;
    mrpPaise: number;
    invoiceNumber?: string;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "pharmacy:manage");
  const tenant = requireTenantContext(verified);
  const expiryDate = new Date(input.expiryDate);

  return withTenantTransaction(tenant, async (tx) => {
    const po = await tx.purchaseOrder.findFirst({
      where: {
        id: purchaseOrderId,
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
      },
      select: { id: true, poNumber: true, supplierName: true, status: true },
    });
    if (!po) throw notFound("Purchase order not found");
    if (po.status === "CANCELLED") {
      throw conflict("Cannot receive goods against a cancelled PO", "PO_CANCELLED");
    }

    const med = await tx.medicationCatalog.findFirst({
      where: {
        id: input.medicationId,
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
      },
      select: { id: true, code: true },
    });
    if (!med) throw notFound("Medication not found in this facility");

    const existingBatch = await tx.pharmacyBatch.findFirst({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        medicationId: med.id,
        batchNumber: input.batchNumber,
      },
    });

    const batch = existingBatch
      ? await tx.pharmacyBatch.update({
          where: { id: existingBatch.id },
          data: {
            quantityOnHand: { increment: input.quantityReceived },
            unitCostPaise: input.unitCostPaise,
            mrpPaise: input.mrpPaise,
          },
        })
      : await tx.pharmacyBatch.create({
          data: {
            organizationId: tenant.organizationId,
            facilityId: tenant.facilityId,
            medicationId: med.id,
            batchNumber: input.batchNumber,
            expiryDate,
            quantityOnHand: input.quantityReceived,
            unitCostPaise: input.unitCostPaise,
            mrpPaise: input.mrpPaise,
            supplierName: po.supplierName,
          },
        });

    const grn = await tx.goodsReceipt.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        purchaseOrderId: po.id,
        medicationId: med.id,
        batchId: batch.id,
        quantityReceived: input.quantityReceived,
        unitCostPaise: input.unitCostPaise,
        invoiceNumber: input.invoiceNumber || null,
        receivedById: verified.id,
      },
    });

    await tx.purchaseOrder.update({
      where: { id: po.id },
      data: { status: "RECEIVED", receivedById: verified.id, receivedAt: new Date() },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "PHARMACY_GRN_RECEIVED",
        entityType: "GoodsReceipt",
        entityId: grn.id,
        details: { poNumber: po.poNumber, batchNumber: batch.batchNumber, quantityReceived: grn.quantityReceived },
      },
    });

    return { grn, batch };
  });
}

export async function listPharmacyDispenses(actor: AuthenticatedUser, patientId?: string) {
  const verified = assertPermission(actor, "pharmacy:read");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, (tx) =>
    tx.pharmacyDispense.findMany({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        ...(patientId ? { patientId } : {}),
      },
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        medication: { select: { code: true, genericName: true, brandName: true, strength: true, drugSchedule: true } },
        batch: { select: { batchNumber: true, expiryDate: true } },
      },
      orderBy: [{ createdAt: "desc" }],
      take: 150,
    })
  );
}

interface LockedBatchRow {
  id: string;
  batchNumber: string;
  expiryDate: Date;
  quantityOnHand: number;
  mrpPaise: number;
  recallLocked: boolean;
}

export async function dispenseMedication(
  input: {
    patientId: string;
    medicationId: string;
    batchId?: string;
    quantity: number;
    consultationId?: string;
    prescriptionRef?: string;
    allergyConflictAcked?: boolean;
    allergyConflictReason?: string;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "pharmacy:dispense");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const patient = await tx.patient.findFirst({
      where: {
        id: input.patientId,
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
      },
      select: { id: true, uhid: true, mergedIntoPatientId: true },
    });
    if (!patient) throw notFound("Patient not found in this facility");
    if (patient.mergedIntoPatientId) {
      throw conflict("Patient record was merged into another UHID", "PATIENT_MERGED");
    }

    const med = await tx.medicationCatalog.findFirst({
      where: {
        id: input.medicationId,
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        active: true,
      },
    });
    if (!med) throw notFound("Active medication not found in catalog");

    // Screen active allergies across target patient and any merged-source patients
    const mergedSources = await tx.patient.findMany({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        mergedIntoPatientId: patient.id,
      },
      select: { id: true },
    });
    const allergyPatientIds = [patient.id, ...mergedSources.map((s) => s.id)];
    const activeAllergies = await tx.patientAllergy.findMany({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        patientId: { in: allergyPatientIds },
        status: "ACTIVE",
      },
      select: { id: true, substance: true, reaction: true, severity: true },
    });

    const candidates = [{ medicineName: med.genericName }];
    if (med.brandName) candidates.push({ medicineName: med.brandName });
    const safety = evaluateAllergyAndMedSafety(activeAllergies, candidates);
    const allergyAlerts = safety.alerts.filter((a) => a.kind === "ALLERGY_CONFLICT");

    if (allergyAlerts.length > 0) {
      const reason = input.allergyConflictReason?.trim() ?? "";
      if (!input.allergyConflictAcked || reason.length < 5) {
        throw conflict(
          "Active patient allergy conflicts with requested medication. Explicit acknowledgement and >=5-char rationale required.",
          "ALLERGY_CONFLICT_REQUIRES_ACK",
          { alerts: allergyAlerts }
        );
      }
    }

    // Lock batch row(s) FOR UPDATE to guarantee zero negative stock under concurrency (FEFO)
    const now = new Date();
    let lockedRows: LockedBatchRow[];
    if (typeof (tx as { $queryRaw?: unknown }).$queryRaw === "function") {
      if (input.batchId) {
        lockedRows = await tx.$queryRaw<LockedBatchRow[]>`
          SELECT id, "batchNumber", "expiryDate", "quantityOnHand", "mrpPaise", "recallLocked"
          FROM "PharmacyBatch"
          WHERE "id" = ${input.batchId}
            AND "organizationId" = ${tenant.organizationId}
            AND "facilityId" = ${tenant.facilityId}
            AND "medicationId" = ${med.id}
          FOR UPDATE
        `;
      } else {
        lockedRows = await tx.$queryRaw<LockedBatchRow[]>`
          SELECT id, "batchNumber", "expiryDate", "quantityOnHand", "mrpPaise", "recallLocked"
          FROM "PharmacyBatch"
          WHERE "organizationId" = ${tenant.organizationId}
            AND "facilityId" = ${tenant.facilityId}
            AND "medicationId" = ${med.id}
            AND "recallLocked" = false
            AND "expiryDate" >= ${now}::timestamp(3)
            AND "quantityOnHand" >= ${input.quantity}
          ORDER BY "expiryDate" ASC, "createdAt" ASC
          LIMIT 1
          FOR UPDATE
        `;
      }
    } else {
      const fallback = await tx.pharmacyBatch.findMany({
        where: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          medicationId: med.id,
          ...(input.batchId
            ? { id: input.batchId }
            : { recallLocked: false, expiryDate: { gte: now }, quantityOnHand: { gte: input.quantity } }),
        },
        orderBy: [{ expiryDate: "asc" }, { createdAt: "asc" }],
        take: 1,
      });
      lockedRows = fallback;
    }

    const batch = lockedRows[0];
    if (!batch) {
      throw conflict(
        input.batchId
          ? "Selected batch not found for this medication"
          : "Insufficient non-expired, non-recalled batch stock available (FEFO)",
        input.batchId ? "BATCH_NOT_FOUND" : "INSUFFICIENT_STOCK"
      );
    }
    if (batch.recallLocked) {
      throw conflict(`Batch ${batch.batchNumber} is recall-locked and cannot be dispensed`, "BATCH_RECALLED");
    }
    if (new Date(batch.expiryDate).getTime() < now.getTime()) {
      throw conflict(`Batch ${batch.batchNumber} has expired and cannot be dispensed`, "BATCH_EXPIRED");
    }
    if (batch.quantityOnHand < input.quantity) {
      throw conflict(
        `Insufficient stock in batch ${batch.batchNumber} (available: ${batch.quantityOnHand})`,
        "INSUFFICIENT_STOCK"
      );
    }

    const lineTotalBig = BigInt(batch.mrpPaise) * BigInt(input.quantity);
    if (lineTotalBig > BigInt(2_147_483_647)) {
      throw unprocessable("Dispense line total exceeds INT4 paise ceiling", "DISPENSE_TOTAL_OVERFLOW");
    }
    const lineTotalPaise = Number(lineTotalBig);

    const dec = await tx.pharmacyBatch.updateMany({
      where: {
        id: batch.id,
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        quantityOnHand: { gte: input.quantity },
      },
      data: { quantityOnHand: { decrement: input.quantity } },
    });
    if (dec.count !== 1) {
      throw conflict("Concurrent stock update prevented negative inventory", "INSUFFICIENT_STOCK");
    }

    const dispense = await tx.pharmacyDispense.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        dispenseNumber: makeDocNumber("RXD"),
        patientId: patient.id,
        consultationId: input.consultationId || null,
        prescriptionRef: input.prescriptionRef || null,
        medicationId: med.id,
        batchId: batch.id,
        quantityDispensed: input.quantity,
        unitMrpPaise: batch.mrpPaise,
        lineTotalPaise,
        allergyConflictAcked: allergyAlerts.length > 0,
        allergyConflictReason: allergyAlerts.length > 0 ? input.allergyConflictReason!.trim() : null,
        dispensedById: verified.id,
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: allergyAlerts.length > 0 ? "PHARMACY_ALLERGY_ACKED" : "PHARMACY_DISPENSED",
        entityType: "PharmacyDispense",
        entityId: dispense.id,
        details: {
          dispenseNumber: dispense.dispenseNumber,
          uhid: patient.uhid,
          code: med.code,
          drugSchedule: med.drugSchedule,
          batchNumber: batch.batchNumber,
          quantityDispensed: input.quantity,
          allergyConflictCount: allergyAlerts.length,
        },
      },
    });

    return { dispense, batchNumber: batch.batchNumber, alerts: allergyAlerts };
  });
}
