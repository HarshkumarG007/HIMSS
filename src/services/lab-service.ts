import { randomUUID } from "node:crypto";
import type { LabInterpretation, LabOrderStatus, LabPriority } from "@/generated/prisma/client";
import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import { conflict, notFound } from "@/lib/errors";
import { getIstYear } from "@/lib/ist";

function makeAccessionNumber(): string {
  return `LAB-${getIstYear(new Date())}-${randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase()}`;
}

export function classifyLabInterpretation(
  numericValue: number | undefined | null,
  bounds: {
    numericLow: number | null;
    numericHigh: number | null;
    criticalLow: number | null;
    criticalHigh: number | null;
  },
  explicit?: LabInterpretation
): LabInterpretation {
  if (explicit === "CRITICAL") return "CRITICAL";
  if (numericValue !== undefined && numericValue !== null && Number.isFinite(numericValue)) {
    if (
      (bounds.criticalLow !== null && numericValue <= bounds.criticalLow) ||
      (bounds.criticalHigh !== null && numericValue >= bounds.criticalHigh)
    ) {
      return "CRITICAL";
    }
    if (
      (bounds.numericLow !== null && numericValue < bounds.numericLow) ||
      (bounds.numericHigh !== null && numericValue > bounds.numericHigh)
    ) {
      return "ABNORMAL";
    }
    if (bounds.numericLow !== null || bounds.numericHigh !== null) {
      return "NORMAL";
    }
  }
  return explicit ?? "NORMAL";
}

export async function listLabTests(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "lab:read");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, (tx) =>
    tx.labTestCatalog.findMany({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      orderBy: [{ name: "asc" }],
      take: 200,
    })
  );
}

export async function createLabTest(
  input: {
    code: string;
    loincCode?: string;
    name: string;
    sampleType: string;
    referenceRangeText?: string;
    unit?: string;
    numericLow?: number;
    numericHigh?: number;
    criticalLow?: number;
    criticalHigh?: number;
    pricePaise: number;
    tatTargetMinutes: number;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "lab:manage");
  const tenant = requireTenantContext(verified);
  const code = input.code.toUpperCase();

  return withTenantTransaction(tenant, async (tx) => {
    const dup = await tx.labTestCatalog.findFirst({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId, code },
      select: { id: true },
    });
    if (dup) throw conflict(`Lab test code ${code} already exists`, "LAB_TEST_EXISTS");

    const test = await tx.labTestCatalog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        code,
        loincCode: input.loincCode || null,
        name: input.name,
        sampleType: input.sampleType,
        referenceRangeText: input.referenceRangeText || null,
        unit: input.unit || null,
        numericLow: input.numericLow ?? null,
        numericHigh: input.numericHigh ?? null,
        criticalLow: input.criticalLow ?? null,
        criticalHigh: input.criticalHigh ?? null,
        pricePaise: input.pricePaise,
        tatTargetMinutes: input.tatTargetMinutes,
        createdById: verified.id,
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "LAB_TEST_CREATED",
        entityType: "LabTestCatalog",
        entityId: test.id,
        details: { code, loincCode: test.loincCode, name: test.name },
      },
    });

    return test;
  });
}

export async function listLabOrders(actor: AuthenticatedUser, patientId?: string) {
  const verified = assertPermission(actor, "lab:read");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, (tx) =>
    tx.labOrder.findMany({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        ...(patientId ? { patientId } : {}),
      },
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        test: {
          select: {
            id: true,
            code: true,
            loincCode: true,
            name: true,
            sampleType: true,
            unit: true,
            referenceRangeText: true,
            tatTargetMinutes: true,
          },
        },
        results: { orderBy: [{ version: "desc" }], take: 5 },
      },
      orderBy: [{ createdAt: "desc" }],
      take: 150,
    })
  );
}

export async function createLabOrder(
  input: {
    patientId: string;
    testId: string;
    priority: LabPriority;
    clinicalNotes?: string;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "lab:order");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const patient = await tx.patient.findFirst({
      where: { id: input.patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true, uhid: true, mergedIntoPatientId: true },
    });
    if (!patient) throw notFound("Patient not found");
    if (patient.mergedIntoPatientId) {
      throw conflict("Patient record has been merged", "PATIENT_MERGED");
    }

    const test = await tx.labTestCatalog.findFirst({
      where: { id: input.testId, organizationId: tenant.organizationId, facilityId: tenant.facilityId, active: true },
      select: { id: true, code: true, name: true },
    });
    if (!test) throw notFound("Active lab test not found");

    const order = await tx.labOrder.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        accessionNumber: makeAccessionNumber(),
        patientId: patient.id,
        testId: test.id,
        orderedById: verified.id,
        priority: input.priority,
        clinicalNotes: input.clinicalNotes || null,
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "LAB_ORDER_CREATED",
        entityType: "LabOrder",
        entityId: order.id,
        details: { accessionNumber: order.accessionNumber, uhid: patient.uhid, testCode: test.code, priority: input.priority },
      },
    });

    return order;
  });
}

const ALLOWED_TRANSITIONS: Record<LabOrderStatus, readonly LabOrderStatus[]> = {
  ORDERED: ["COLLECTED", "CANCELLED"],
  COLLECTED: ["IN_PROCESS", "CANCELLED"],
  IN_PROCESS: ["CANCELLED"],
  RESULTED: ["VERIFIED"],
  VERIFIED: [],
  CANCELLED: [],
};

export async function updateLabOrderStatus(
  orderId: string,
  nextStatus: "COLLECTED" | "IN_PROCESS" | "VERIFIED" | "CANCELLED",
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "lab:manage");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const order = await tx.labOrder.findFirst({
      where: { id: orderId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
    });
    if (!order) throw notFound("Lab order not found");
    if (!ALLOWED_TRANSITIONS[order.status].includes(nextStatus)) {
      throw conflict(`Invalid lab status transition ${order.status} -> ${nextStatus}`, "INVALID_LAB_TRANSITION");
    }

    const updated = await tx.labOrder.update({
      where: { id: order.id },
      data: {
        status: nextStatus,
        ...(nextStatus === "COLLECTED" ? { collectedAt: new Date(), collectedById: verified.id } : {}),
        ...(nextStatus === "VERIFIED" ? { verifiedAt: new Date(), verifiedById: verified.id } : {}),
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: `LAB_ORDER_${nextStatus}`,
        entityType: "LabOrder",
        entityId: order.id,
        details: { accessionNumber: order.accessionNumber, from: order.status, to: nextStatus },
      },
    });

    return updated;
  });
}

export async function recordLabResult(
  orderId: string,
  input: {
    numericValue?: number;
    textValue: string;
    unit?: string;
    interpretation?: LabInterpretation;
    amendmentReason?: string;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "lab:manage");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const order = await tx.labOrder.findFirst({
      where: { id: orderId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      include: {
        test: true,
        results: { orderBy: [{ version: "desc" }], take: 1 },
      },
    });
    if (!order) throw notFound("Lab order not found");
    if (order.status === "CANCELLED") {
      throw conflict("Cannot enter results for a cancelled lab order", "LAB_ORDER_CANCELLED");
    }

    const prior = order.results[0];
    const nextVersion = prior ? prior.version + 1 : 1;
    if (nextVersion > 1 && (!input.amendmentReason || input.amendmentReason.trim().length < 5)) {
      throw conflict("Amending an existing lab result requires a >=5-char amendmentReason", "AMENDMENT_REASON_REQUIRED");
    }

    const interpretation = classifyLabInterpretation(input.numericValue, order.test, input.interpretation);

    const result = await tx.labResult.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        labOrderId: order.id,
        version: nextVersion,
        supersedesResultId: prior?.id ?? null,
        numericValue: input.numericValue ?? null,
        textValue: input.textValue,
        unit: input.unit ?? order.test.unit ?? null,
        interpretation,
        amendmentReason: nextVersion > 1 ? input.amendmentReason!.trim() : null,
        enteredById: verified.id,
      },
    });

    await tx.labOrder.update({
      where: { id: order.id },
      data: {
        status: order.status === "VERIFIED" ? "VERIFIED" : "RESULTED",
        hasCriticalResult: order.hasCriticalResult || interpretation === "CRITICAL",
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: interpretation === "CRITICAL" ? "LAB_CRITICAL_RESULT_ENTERED" : "LAB_RESULT_ENTERED",
        entityType: "LabResult",
        entityId: result.id,
        details: {
          accessionNumber: order.accessionNumber,
          version: nextVersion,
          interpretation,
          isAmendment: nextVersion > 1,
        },
      },
    });

    return result;
  });
}

export async function acknowledgeCriticalLabResult(
  orderId: string,
  criticalAckNote: string,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "lab:critical_ack");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const order = await tx.labOrder.findFirst({
      where: { id: orderId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
    });
    if (!order) throw notFound("Lab order not found");
    if (!order.hasCriticalResult) {
      throw conflict("Lab order has no critical result to acknowledge", "NO_CRITICAL_RESULT");
    }

    const updated = await tx.labOrder.update({
      where: { id: order.id },
      data: {
        criticalAckedAt: new Date(),
        criticalAckedById: verified.id,
        criticalAckNote,
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "LAB_CRITICAL_ACKED",
        entityType: "LabOrder",
        entityId: order.id,
        details: { accessionNumber: order.accessionNumber, criticalAckNote },
      },
    });

    return updated;
  });
}
