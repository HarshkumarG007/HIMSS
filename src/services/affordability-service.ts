import { randomBytes } from "node:crypto";
import type { AssistanceStatus, Prisma, SchemeVerificationStatus } from "@/generated/prisma/client";
import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { badRequest, conflict, notFound } from "@/lib/errors";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import {
  AFFORDABILITY_DISCLAIMER,
  buildGenericAffordabilityList,
  computeIntegerPaiseEstimate,
} from "@/lib/affordability";

function genRef(prefix: string): string {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${randomBytes(2).toString("hex").toUpperCase()}`;
}

export async function listCostEstimates(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "affordability:manage");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, async (tx) => {
    const estimates = await tx.treatmentCostEstimate.findMany({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      orderBy: { createdAt: "desc" },
      take: 60,
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        createdBy: { select: { name: true, role: true } },
      },
    });
    return { estimates, disclaimer: AFFORDABILITY_DISCLAIMER };
  });
}

export async function createCostEstimate(
  input: {
    patientId: string;
    title: string;
    tariffAssumptionVersion: string;
    tariffSourceNote: string;
    lineItems: Array<{ label: string; quantity: number; unitPricePaise: number; gstRateBps: number }>;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "affordability:manage");
  const tenant = requireTenantContext(verified);

  let calc: ReturnType<typeof computeIntegerPaiseEstimate>;
  try {
    calc = computeIntegerPaiseEstimate(input.lineItems);
  } catch (err) {
    throw badRequest(err instanceof Error ? err.message : "Invalid estimate line items.");
  }

  return withTenantTransaction(tenant, async (tx) => {
    const patient = await tx.patient.findFirst({
      where: { id: input.patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true },
    });
    if (!patient) throw notFound("Patient not found in active facility");

    const row = await tx.treatmentCostEstimate.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        patientId: input.patientId,
        estimateNumber: genRef("EST"),
        title: input.title.trim(),
        tariffAssumptionVersion: input.tariffAssumptionVersion.trim(),
        tariffSourceNote: input.tariffSourceNote.trim(),
        lineItemsJson: calc.lines as unknown as Prisma.InputJsonValue,
        estimatedSubtotalPaise: calc.subtotalPaise,
        estimatedGstPaise: calc.gstPaise,
        estimatedTotalPaise: calc.totalPaise,
        createdById: verified.id,
      },
      include: { patient: { select: { id: true, uhid: true, fullName: true } } },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "TREATMENT_COST_ESTIMATE_CREATED",
        entityType: "TreatmentCostEstimate",
        entityId: row.id,
        details: {
          patientId: input.patientId,
          estimatedTotalPaise: calc.totalPaise,
          tariffAssumptionVersion: input.tariffAssumptionVersion.trim(),
        },
      },
    });
    return { estimate: row, disclaimer: AFFORDABILITY_DISCLAIMER };
  });
}

export async function listAssistanceApplications(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "affordability:manage");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, async (tx) => {
    const applications = await tx.assistanceApplication.findMany({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      orderBy: { createdAt: "desc" },
      take: 80,
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        createdBy: { select: { name: true, role: true } },
        reviewedBy: { select: { name: true, role: true } },
      },
    });
    return { applications, disclaimer: AFFORDABILITY_DISCLAIMER };
  });
}

export async function createAssistanceApplication(
  input: {
    patientId: string;
    schemeName: string;
    estimatedPaise: number;
    requestedPaise: number;
    screeningSource: string;
    reviewNotes?: string | null;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "affordability:manage");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const patient = await tx.patient.findFirst({
      where: { id: input.patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true },
    });
    if (!patient) throw notFound("Patient not found in active facility");

    const row = await tx.assistanceApplication.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        patientId: input.patientId,
        applicationNumber: genRef("AST"),
        schemeName: input.schemeName.trim(),
        schemeVerificationStatus: "EXTERNAL_VERIFICATION_REQUIRED",
        screeningSource: input.screeningSource.trim(),
        status: "DRAFT",
        estimatedPaise: input.estimatedPaise,
        requestedPaise: input.requestedPaise,
        approvedPaise: 0,
        disbursedPaise: 0,
        version: 1,
        reviewNotes: input.reviewNotes?.trim() || null,
        createdById: verified.id,
      },
      include: { patient: { select: { id: true, uhid: true, fullName: true } } },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "ASSISTANCE_APPLICATION_CREATED",
        entityType: "AssistanceApplication",
        entityId: row.id,
        details: {
          patientId: input.patientId,
          schemeName: input.schemeName.trim(),
          requestedPaise: input.requestedPaise,
          schemeVerificationStatus: "EXTERNAL_VERIFICATION_REQUIRED",
        },
      },
    });
    return row;
  });
}

export async function transitionAssistanceApplication(
  id: string,
  input: {
    expectedVersion: number;
    status: Exclude<AssistanceStatus, "DRAFT">;
    schemeVerificationStatus?: SchemeVerificationStatus;
    schemeVerifiedByExternalRef?: string | null;
    approvedPaise?: number;
    disbursedPaise?: number;
    reviewNotes?: string | null;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "affordability:manage");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const existing = await tx.assistanceApplication.findFirst({
      where: { id, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
    });
    if (!existing) throw notFound("Assistance application not found");
    if (existing.version !== input.expectedVersion) {
      throw conflict("Stale assistance application version. Reload before updating.", "STALE_VERSION");
    }

    const nextApproved = input.approvedPaise ?? existing.approvedPaise;
    const nextDisbursed = input.disbursedPaise ?? existing.disbursedPaise;
    if (nextApproved > existing.requestedPaise) {
      throw badRequest("approvedPaise cannot exceed requestedPaise.");
    }
    if (nextDisbursed > nextApproved) {
      throw badRequest("disbursedPaise cannot exceed approvedPaise (approved != disbursed).");
    }
    if (input.status === "DISBURSED" && nextDisbursed <= 0) {
      throw badRequest("DISBURSED status requires disbursedPaise > 0.");
    }

    const nextSchemeStatus = input.schemeVerificationStatus ?? existing.schemeVerificationStatus;
    const nextExtRef =
      input.schemeVerifiedByExternalRef !== undefined
        ? input.schemeVerifiedByExternalRef
        : existing.schemeVerifiedByExternalRef;
    if (
      (nextSchemeStatus === "OFFICIAL_VERIFIED_EXTERNAL" ||
        nextSchemeStatus === "OFFICIAL_REJECTED_EXTERNAL") &&
      (!nextExtRef || nextExtRef.trim().length < 5)
    ) {
      throw badRequest("External scheme verification requires a reference ID (>= 5 chars).");
    }

    const cas = await tx.assistanceApplication.updateMany({
      where: { id, version: input.expectedVersion },
      data: {
        status: input.status,
        schemeVerificationStatus: nextSchemeStatus,
        schemeVerifiedByExternalRef: nextExtRef?.trim() || null,
        approvedPaise: nextApproved,
        disbursedPaise: nextDisbursed,
        version: { increment: 1 },
        reviewedById: verified.id,
        reviewedAt: new Date(),
        ...(input.reviewNotes !== undefined ? { reviewNotes: input.reviewNotes?.trim() || null } : {}),
      },
    });
    if (cas.count !== 1) {
      throw conflict("Application updated concurrently; please refresh.", "CONCURRENT_MODIFICATION");
    }

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "ASSISTANCE_APPLICATION_UPDATED",
        entityType: "AssistanceApplication",
        entityId: id,
        details: {
          fromStatus: existing.status,
          toStatus: input.status,
          approvedPaise: nextApproved,
          disbursedPaise: nextDisbursed,
          schemeVerificationStatus: nextSchemeStatus,
        },
      },
    });

    return tx.assistanceApplication.findFirstOrThrow({ where: { id } });
  });
}

export async function searchGenericAffordability(
  query: string,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "pharmacy:read");
  const tenant = requireTenantContext(verified);
  const q = query.trim();

  return withTenantRead(tenant, async (tx) => {
    const now = new Date();
    const meds = await tx.medicationCatalog.findMany({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        active: true,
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
          where: { recallLocked: false, expiryDate: { gt: now }, quantityOnHand: { gt: 0 } },
          select: { quantityOnHand: true, mrpPaise: true, updatedAt: true },
        },
      },
      take: 60,
    });

    return buildGenericAffordabilityList(
      meds.map((m) => {
        const onHandQty = m.batches.reduce((acc, b) => acc + b.quantityOnHand, 0);
        const lowestBatchMrp =
          m.batches.length > 0 ? Math.min(...m.batches.map((b) => b.mrpPaise)) : null;
        const latestUpdate =
          m.batches.length > 0
            ? new Date(Math.max(m.updatedAt.getTime(), ...m.batches.map((b) => b.updatedAt.getTime())))
            : m.updatedAt;
        return {
          medicationId: m.id,
          code: m.code,
          genericName: m.genericName,
          brandName: m.brandName,
          dosageForm: m.dosageForm,
          strength: m.strength,
          catalogMrpPaise: m.mrpPaise,
          lowestAvailableBatchMrpPaise: lowestBatchMrp,
          onHandQty,
          lastUpdatedAt: latestUpdate,
        };
      }),
      now
    );
  });
}
