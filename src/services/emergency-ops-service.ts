import { createHash, randomBytes } from "node:crypto";
import type { EmergencyTransferStatus, Prisma } from "@/generated/prisma/client";
import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { badRequest, conflict, forbidden, notFound } from "@/lib/errors";
import { assertNotMentalHealthContent } from "@/lib/ai/deidentify";
import { buildProactiveActionBoard, EMERGENCY_COORDINATION_DISCLAIMER } from "@/lib/emergency-ops";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import { assertDoctorPatientCareRelationship } from "./clinical-safety-service";

export function computeTransferRequestHash(input: {
  patientId: string;
  destinationLabel: string;
  clinicalHandoffSummary: string;
  receivingFacilityId?: string | null;
}): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        patientId: input.patientId,
        destinationLabel: input.destinationLabel.trim(),
        clinicalHandoffSummary: input.clinicalHandoffSummary.trim(),
        receivingFacilityId: input.receivingFacilityId ?? null,
      })
    )
    .digest("hex");
}

function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: string; message?: string };
  return e.code === "P2002" || (typeof e.message === "string" && e.message.includes("23505"));
}

function genTransferNumber(): string {
  return `TRF-${Date.now().toString(36).toUpperCase()}-${randomBytes(2).toString("hex").toUpperCase()}`;
}

export async function listEmergencyTransfers(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "emergency:transfer_manage");
  const tenant = requireTenantContext(verified);

  return withTenantRead(tenant, async (tx) => {
    const transfers = await tx.emergencyTransfer.findMany({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
      take: 80,
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        receivingFacility: { select: { id: true, code: true, name: true } },
        requestedBy: { select: { name: true, role: true } },
        acknowledgedBy: { select: { name: true, role: true } },
      },
    });
    return { transfers, disclaimer: EMERGENCY_COORDINATION_DISCLAIMER };
  });
}

export async function createEmergencyTransfer(
  input: {
    patientId: string;
    receivingFacilityId?: string | null;
    ambulanceDispatchId?: string | null;
    idempotencyKey: string;
    destinationLabel: string;
    emsReferenceCode?: string | null;
    etaMinutes?: number | null;
    bedReady: boolean;
    specialistReady: boolean;
    stabilizationChecklist: Array<{ item: string; done: boolean }>;
    clinicalHandoffSummary: string;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "emergency:transfer_manage");
  const tenant = requireTenantContext(verified);

  // Refuse confidential MHCA psychotherapy notes in transfer summaries
  assertNotMentalHealthContent({ text: input.clinicalHandoffSummary });

  const requestHash = computeTransferRequestHash(input);
  const idemKey = input.idempotencyKey.trim();

  const runCreate = () =>
    withTenantTransaction(tenant, async (tx) => {
      await assertDoctorPatientCareRelationship(tx, verified, tenant, input.patientId);

      const existing = await tx.emergencyTransfer.findFirst({
        where: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          idempotencyKey: idemKey,
        },
        include: { patient: { select: { id: true, uhid: true, fullName: true } } },
      });
      if (existing) {
        if (existing.requestHash !== requestHash) {
          throw conflict(
            "Idempotency key was already used with a different emergency transfer payload.",
            "IDEMPOTENCY_KEY_PAYLOAD_MISMATCH"
          );
        }
        return { transfer: existing, idempotentReplay: true, disclaimer: EMERGENCY_COORDINATION_DISCLAIMER };
      }

      const patient = await tx.patient.findFirst({
        where: { id: input.patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
        select: { id: true },
      });
      if (!patient) throw notFound("Patient not found in sending facility");

      if (input.receivingFacilityId) {
        // Strict same-organization boundary — never reference another tenant's facility
        const recFac = await tx.facility.findFirst({
          where: {
            id: input.receivingFacilityId,
            organizationId: tenant.organizationId,
            active: true,
          },
          select: { id: true },
        });
        if (!recFac) {
          throw forbidden("Receiving facility is not an active facility within your organization.");
        }
      }

      const row = await tx.emergencyTransfer.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          receivingFacilityId: input.receivingFacilityId ?? null,
          patientId: input.patientId,
          ambulanceDispatchId: input.ambulanceDispatchId ?? null,
          transferNumber: genTransferNumber(),
          idempotencyKey: idemKey,
          requestHash,
          destinationLabel: input.destinationLabel.trim(),
          emsReferenceCode: input.emsReferenceCode?.trim() || null,
          etaMinutes: input.etaMinutes ?? null,
          bedReady: input.bedReady,
          specialistReady: input.specialistReady,
          stabilizationChecklistJson: input.stabilizationChecklist as Prisma.InputJsonValue,
          clinicalHandoffSummary: input.clinicalHandoffSummary.trim(),
          status: "REQUESTED",
          version: 1,
          requestedById: verified.id,
        },
        include: { patient: { select: { id: true, uhid: true, fullName: true } } },
      });

      await tx.auditLog.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId: verified.id,
          action: "EMERGENCY_TRANSFER_CREATED",
          entityType: "EmergencyTransfer",
          entityId: row.id,
          details: {
            patientId: input.patientId,
            transferNumber: row.transferNumber,
            receivingFacilityId: input.receivingFacilityId ?? null,
            replaces108Or112: false,
          },
        },
      });

      return { transfer: row, idempotentReplay: false, disclaimer: EMERGENCY_COORDINATION_DISCLAIMER };
    });

  try {
    return await runCreate();
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      const winner = await withTenantRead(tenant, (tx) =>
        tx.emergencyTransfer.findFirst({
          where: {
            organizationId: tenant.organizationId,
            facilityId: tenant.facilityId,
            idempotencyKey: idemKey,
          },
          include: { patient: { select: { id: true, uhid: true, fullName: true } } },
        })
      );
      if (winner) {
        if (winner.requestHash !== requestHash) {
          throw conflict(
            "Idempotency key was already used with a different emergency transfer payload.",
            "IDEMPOTENCY_KEY_PAYLOAD_MISMATCH"
          );
        }
        return { transfer: winner, idempotentReplay: true, disclaimer: EMERGENCY_COORDINATION_DISCLAIMER };
      }
    }
    throw err;
  }
}

export async function transitionEmergencyTransfer(
  id: string,
  input: {
    expectedVersion: number;
    status: Exclude<EmergencyTransferStatus, "REQUESTED">;
    bedReady?: boolean;
    specialistReady?: boolean;
    etaMinutes?: number | null;
    acknowledgementNote?: string | null;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "emergency:transfer_manage");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const existing = await tx.emergencyTransfer.findFirst({
      where: { id, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
    });
    if (!existing) throw notFound("Emergency transfer not found");
    if (existing.status === "ARRIVED" || existing.status === "CANCELLED") {
      throw conflict("Emergency transfer is already in a terminal state.", "TRANSFER_TERMINAL");
    }
    if (existing.version !== input.expectedVersion) {
      throw conflict("Stale transfer version; reload before updating.", "STALE_VERSION");
    }

    const requiresAck = input.status === "RECEIVED_ACKNOWLEDGED" || input.status === "ARRIVED";
    const note = input.acknowledgementNote?.trim() || existing.acknowledgementNote;
    if (requiresAck && (!note || note.length < 5)) {
      throw badRequest("Acknowledgement note (>= 5 chars) is required for RECEIVED_ACKNOWLEDGED / ARRIVED.");
    }

    // If an explicit internal receivingFacilityId was designated, require the acknowledger to hold active membership there.
    if (input.status === "RECEIVED_ACKNOWLEDGED" && existing.receivingFacilityId) {
      const member = await tx.facilityMembership.findFirst({
        where: {
          userId: verified.id,
          organizationId: tenant.organizationId,
          facilityId: existing.receivingFacilityId,
          active: true,
        },
        select: { id: true },
      });
      if (!member) {
        throw forbidden("Only an active member of the designated receiving facility may acknowledge arrival readiness.");
      }
    }

    const now = new Date();
    const cas = await tx.emergencyTransfer.updateMany({
      where: {
        id,
        version: input.expectedVersion,
        status: { notIn: ["ARRIVED", "CANCELLED"] },
      },
      data: {
        status: input.status,
        version: { increment: 1 },
        ...(input.bedReady !== undefined ? { bedReady: input.bedReady } : {}),
        ...(input.specialistReady !== undefined ? { specialistReady: input.specialistReady } : {}),
        ...(input.etaMinutes !== undefined ? { etaMinutes: input.etaMinutes } : {}),
        ...(requiresAck
          ? {
              acknowledgedById: existing.acknowledgedById ?? verified.id,
              acknowledgedAt: existing.acknowledgedAt ?? now,
              acknowledgementNote: note,
            }
          : {}),
        ...(input.status === "ARRIVED" ? { arrivedAt: now } : {}),
      },
    });
    if (cas.count !== 1) {
      throw conflict("Emergency transfer updated concurrently; please refresh.", "CONCURRENT_MODIFICATION");
    }

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "EMERGENCY_TRANSFER_UPDATED",
        entityType: "EmergencyTransfer",
        entityId: id,
        details: {
          fromStatus: existing.status,
          toStatus: input.status,
          newVersion: input.expectedVersion + 1,
        },
      },
    });

    return tx.emergencyTransfer.findFirstOrThrow({ where: { id } });
  });
}

export async function getProactiveActionBoard(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "reports:read");
  const tenant = requireTenantContext(verified);
  const now = new Date();
  const stalledCutoff = new Date(now.getTime() - 24 * 3_600_000);

  return withTenantRead(tenant, async (tx) => {
    const [
      criticalOpenAlerts,
      warningOpenAlerts,
      bedsInCleaning,
      recentCleanedBeds,
      activeTransfersUnacked,
      stalledReferrals24h,
      overdueFollowUps,
      lowStockBatches,
      pendingLabOrders,
    ] = await Promise.all([
      tx.clinicalAlert.count({
        where: { status: { in: ["OPEN", "ESCALATED"] }, severity: "CRITICAL" },
      }),
      tx.clinicalAlert.count({
        where: { status: { in: ["OPEN", "ESCALATED"] }, severity: "WARNING" },
      }),
      tx.bed.count({ where: { status: "CLEANING" } }),
      tx.bed.findMany({
        where: { lastTurnaroundMinutes: { not: null } },
        orderBy: { lastCleanedAt: "desc" },
        take: 25,
        select: { lastTurnaroundMinutes: true },
      }),
      tx.emergencyTransfer.count({
        where: { status: { in: ["REQUESTED", "IN_TRANSIT"] } },
      }),
      tx.careReferral.count({
        where: { status: "OPEN", createdAt: { lte: stalledCutoff } },
      }),
      tx.followUpReminder.count({
        where: { status: { in: ["DUE", "REMINDED_DEMO_NOOP"] }, dueDate: { lt: now } },
      }),
      tx.pharmacyBatch.count({
        where: { recallLocked: false, quantityOnHand: { lte: 10 } },
      }),
      tx.labOrder.count({
        where: { status: { in: ["ORDERED", "COLLECTED", "IN_PROCESS"] } },
      }),
    ]);

    const tSamples = recentCleanedBeds
      .map((b) => b.lastTurnaroundMinutes)
      .filter((v): v is number => v !== null);
    const avgLastTurnaroundMin =
      tSamples.length > 0
        ? Math.round((tSamples.reduce((a, b) => a + b, 0) / tSamples.length) * 10) / 10
        : null;

    return buildProactiveActionBoard({
      criticalOpenAlerts,
      warningOpenAlerts,
      bedsInCleaning,
      avgLastTurnaroundMin,
      activeTransfersUnacked,
      stalledReferrals24h,
      overdueFollowUps,
      lowStockBatches,
      pendingLabOrders,
      observedAt: now,
    });
  });
}
