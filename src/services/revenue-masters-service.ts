import { randomUUID } from "node:crypto";
import type { BillItemCategory, InsuranceClaimStatus } from "@/generated/prisma/client";
import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import { conflict, notFound } from "@/lib/errors";
import { getIstYear } from "@/lib/ist";

function makeRef(prefix: string): string {
  return `${prefix}-${getIstYear(new Date())}-${randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase()}`;
}

export async function listTariffItems(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "billing:read");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, (tx) =>
    tx.tariffItem.findMany({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      orderBy: [{ category: "asc" }, { code: "asc" }],
      take: 250,
    })
  );
}

export async function createTariffItem(
  input: {
    code: string;
    category: BillItemCategory;
    description: string;
    hsnSacCode?: string;
    unitPricePaise: number;
    gstRateBps: number;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "billing:write");
  const tenant = requireTenantContext(verified);
  const code = input.code.toUpperCase();
  return withTenantTransaction(tenant, async (tx) => {
    const dup = await tx.tariffItem.findFirst({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId, code },
      select: { id: true },
    });
    if (dup) throw conflict(`Tariff code ${code} already exists`, "TARIFF_CODE_EXISTS");
    const item = await tx.tariffItem.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        code,
        category: input.category,
        description: input.description,
        hsnSacCode: input.hsnSacCode || null,
        unitPricePaise: input.unitPricePaise,
        gstRateBps: input.gstRateBps,
        createdById: verified.id,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "TARIFF_CREATED",
        entityType: "TariffItem",
        entityId: item.id,
        details: { code, category: item.category, unitPricePaise: item.unitPricePaise },
      },
    });
    return item;
  });
}

export async function listInsuranceClaims(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "billing:read");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, (tx) =>
    tx.insuranceClaim.findMany({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      include: { bill: { select: { id: true, billNumber: true, grandTotalPaise: true, balancePaise: true } } },
      orderBy: [{ createdAt: "desc" }],
      take: 150,
    })
  );
}

export async function createInsuranceClaim(
  input: {
    billId: string;
    tpaName: string;
    schemeName?: string;
    policyNumber: string;
    requestedPaise: number;
    remarks?: string;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "billing:write");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    const bill = await tx.bill.findFirst({
      where: { id: input.billId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true, billNumber: true },
    });
    if (!bill) throw notFound("Bill not found in this facility");
    const claim = await tx.insuranceClaim.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        claimNumber: makeRef("CLM"),
        billId: bill.id,
        tpaName: input.tpaName,
        schemeName: input.schemeName || null,
        policyNumber: input.policyNumber,
        requestedPaise: input.requestedPaise,
        remarks: input.remarks || null,
        createdById: verified.id,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "INSURANCE_CLAIM_CREATED",
        entityType: "InsuranceClaim",
        entityId: claim.id,
        details: { claimNumber: claim.claimNumber, billNumber: bill.billNumber, tpaName: claim.tpaName, requestedPaise: claim.requestedPaise },
      },
    });
    return claim;
  });
}

const CLAIM_TRANSITIONS: Record<InsuranceClaimStatus, readonly InsuranceClaimStatus[]> = {
  PRE_AUTH: ["SUBMITTED", "REJECTED"],
  SUBMITTED: ["QUERY_RAISED", "APPROVED", "REJECTED"],
  QUERY_RAISED: ["SUBMITTED", "REJECTED"],
  APPROVED: ["SETTLED", "REJECTED"],
  REJECTED: [],
  SETTLED: [],
};

export async function transitionInsuranceClaim(
  claimId: string,
  input: {
    status: Exclude<InsuranceClaimStatus, "PRE_AUTH">;
    approvedPaise?: number;
    settledPaise?: number;
    remarks?: string;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "billing:write");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    const claim = await tx.insuranceClaim.findFirst({
      where: { id: claimId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
    });
    if (!claim) throw notFound("Insurance claim not found");
    if (!CLAIM_TRANSITIONS[claim.status].includes(input.status)) {
      throw conflict(`Invalid claim transition ${claim.status} -> ${input.status}`, "INVALID_CLAIM_TRANSITION");
    }
    const updated = await tx.insuranceClaim.update({
      where: { id: claim.id },
      data: {
        status: input.status,
        ...(input.approvedPaise !== undefined ? { approvedPaise: input.approvedPaise } : {}),
        ...(input.settledPaise !== undefined ? { settledPaise: input.settledPaise } : {}),
        ...(input.remarks ? { remarks: input.remarks } : {}),
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: `INSURANCE_CLAIM_${input.status}`,
        entityType: "InsuranceClaim",
        entityId: claim.id,
        details: { claimNumber: claim.claimNumber, from: claim.status, to: input.status },
      },
    });
    return updated;
  });
}

export async function listCashShifts(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "billing:read");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, (tx) =>
    tx.cashDrawerShift.findMany({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      include: { operator: { select: { name: true, email: true } } },
      orderBy: [{ openedAt: "desc" }],
      take: 100,
    })
  );
}

export async function openCashShift(openingFloatPaise: number, actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "payments:record");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    const existingOpen = await tx.cashDrawerShift.findFirst({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        operatorUserId: verified.id,
        status: "OPEN",
      },
      select: { id: true, shiftNumber: true },
    });
    if (existingOpen) {
      throw conflict(`Close open shift ${existingOpen.shiftNumber} before opening another`, "SHIFT_ALREADY_OPEN");
    }
    const shift = await tx.cashDrawerShift.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        shiftNumber: makeRef("SHF"),
        operatorUserId: verified.id,
        openingFloatPaise,
        expectedCashPaise: openingFloatPaise,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "CASH_SHIFT_OPENED",
        entityType: "CashDrawerShift",
        entityId: shift.id,
        details: { shiftNumber: shift.shiftNumber, openingFloatPaise },
      },
    });
    return shift;
  });
}

export function computeExpectedShiftCashPaise(
  openingFloatPaise: number,
  payments: ReadonlyArray<{ kind: "PAYMENT" | "REFUND"; amountPaise: number }>
): number {
  let net = openingFloatPaise;
  for (const p of payments) {
    net += p.kind === "REFUND" ? -p.amountPaise : p.amountPaise;
  }
  return net;
}

export async function closeCashShift(
  shiftId: string,
  input: { countedCashPaise: number; varianceNote?: string },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "payments:record");
  const tenant = requireTenantContext(verified);
  const closedAt = new Date();
  return withTenantTransaction(tenant, async (tx) => {
    const shift = await tx.cashDrawerShift.findFirst({
      where: { id: shiftId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
    });
    if (!shift) throw notFound("Cash drawer shift not found");
    if (shift.status === "CLOSED") throw conflict("Shift is already closed", "SHIFT_ALREADY_CLOSED");

    const cashRows = await tx.payment.findMany({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        mode: "CASH",
        paidAt: { gte: shift.openedAt, lte: closedAt },
      },
      select: { kind: true, amountPaise: true },
    });
    const expectedCashPaise = computeExpectedShiftCashPaise(shift.openingFloatPaise, cashRows);
    const variancePaise = input.countedCashPaise - expectedCashPaise;
    const note = input.varianceNote?.trim() ?? "";
    if (variancePaise !== 0 && note.length < 10) {
      throw conflict(
        "Cash variance requires an explanation of at least 10 characters",
        "VARIANCE_NOTE_REQUIRED",
        { expectedCashPaise, variancePaise }
      );
    }

    const updated = await tx.cashDrawerShift.update({
      where: { id: shift.id },
      data: {
        status: "CLOSED",
        expectedCashPaise,
        countedCashPaise: input.countedCashPaise,
        variancePaise,
        varianceNote: variancePaise !== 0 ? note : null,
        closedAt,
        closedById: verified.id,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "CASH_SHIFT_CLOSED",
        entityType: "CashDrawerShift",
        entityId: shift.id,
        details: { shiftNumber: shift.shiftNumber, expectedCashPaise, countedCashPaise: input.countedCashPaise, variancePaise },
      },
    });
    return updated;
  });
}
