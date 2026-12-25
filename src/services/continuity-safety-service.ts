import { createHash } from "node:crypto";
import type {
  ClinicalAlertSeverity,
  ClinicalAlertStatus,
  MedRecStage,
  Prisma,
} from "@/generated/prisma/client";
import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { badRequest, conflict, notFound } from "@/lib/errors";
import { isDemoExternalDispatchBlocked } from "@/lib/reality/demo-enforcement";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import {
  computeContinuityRow,
  evaluateProRedFlags,
  PRO_DISCLAIMER,
  type ProCheckInInput,
} from "@/lib/continuity-safety";
import { assertDoctorPatientCareRelationship } from "./clinical-safety-service";

export function computeClinicalAlertRequestHash(input: {
  patientId: string;
  sourceKind: string;
  sourceEntityId?: string | null;
  severity: string;
  code: string;
  message: string;
}): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        patientId: input.patientId,
        sourceKind: input.sourceKind,
        sourceEntityId: input.sourceEntityId ?? null,
        severity: input.severity,
        code: input.code.trim(),
        message: input.message.trim(),
      })
    )
    .digest("hex");
}

function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: string; message?: string };
  return e.code === "P2002" || (typeof e.message === "string" && e.message.includes("23505"));
}

async function assertValidFacilityOwner(
  tx: Prisma.TransactionClient,
  tenant: { organizationId: string; facilityId: string },
  ownerUserId: string
): Promise<void> {
  const member = await tx.facilityMembership.findFirst({
    where: {
      userId: ownerUserId,
      organizationId: tenant.organizationId,
      facilityId: tenant.facilityId,
      active: true,
    },
    select: { id: true },
  });
  if (!member) {
    throw badRequest("Assigned escalation owner must be an active member of this facility.");
  }
}

export async function listClinicalAlerts(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "clinical:alerts_manage");
  const tenant = requireTenantContext(verified);

  return withTenantRead(tenant, async (tx) => {
    const alerts = await tx.clinicalAlert.findMany({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      orderBy: [{ status: "asc" }, { severity: "desc" }, { createdAt: "desc" }],
      take: 100,
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        createdBy: { select: { name: true, role: true } },
        owner: { select: { id: true, name: true, role: true } },
        acknowledgedBy: { select: { name: true, role: true } },
        events: {
          orderBy: { createdAt: "asc" },
          include: { actor: { select: { name: true, role: true } } },
        },
      },
    });
    const openCount = alerts.filter((a) => a.status === "OPEN" || a.status === "ESCALATED").length;
    const criticalOpenCount = alerts.filter(
      (a) => (a.status === "OPEN" || a.status === "ESCALATED") && a.severity === "CRITICAL"
    ).length;
    const unassignedOpenCount = alerts.filter(
      (a) => (a.status === "OPEN" || a.status === "ESCALATED") && !a.ownerUserId
    ).length;
    return { alerts, openCount, criticalOpenCount, unassignedOpenCount };
  });
}

export async function createClinicalAlert(
  input: {
    patientId: string;
    sourceKind: string;
    sourceEntityId?: string | null;
    severity: ClinicalAlertSeverity;
    code: string;
    message: string;
    ownerUserId?: string | null;
    slaMinutes?: number;
    idempotencyKey?: string;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "clinical:alerts_manage");
  const tenant = requireTenantContext(verified);
  const idemKey = input.idempotencyKey?.trim() || null;
  const requestHash = computeClinicalAlertRequestHash(input);

  const runCreate = () =>
    withTenantTransaction(tenant, async (tx) => {
      await assertDoctorPatientCareRelationship(tx, verified, tenant, input.patientId);
      const patient = await tx.patient.findFirst({
        where: { id: input.patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
        select: { id: true },
      });
      if (!patient) throw notFound("Patient not found in active facility");

      if (input.ownerUserId) {
        await assertValidFacilityOwner(tx, tenant, input.ownerUserId);
      }

      if (idemKey) {
        const existing = await tx.clinicalAlert.findFirst({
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
              "Idempotency key was already used with a different alert payload.",
              "IDEMPOTENCY_KEY_PAYLOAD_MISMATCH"
            );
          }
          return { alert: existing, idempotentReplay: true };
        }
      }

      const slaDueAt =
        input.slaMinutes && input.slaMinutes > 0
          ? new Date(Date.now() + input.slaMinutes * 60_000)
          : input.severity === "CRITICAL"
            ? new Date(Date.now() + 30 * 60_000)
            : new Date(Date.now() + 240 * 60_000);

      const alert = await tx.clinicalAlert.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          patientId: input.patientId,
          sourceKind: input.sourceKind,
          sourceEntityId: input.sourceEntityId ?? null,
          severity: input.severity,
          code: input.code.trim(),
          message: input.message.trim(),
          idempotencyKey: idemKey,
          requestHash,
          version: 1,
          ownerUserId: input.ownerUserId ?? null,
          slaDueAt,
          createdById: verified.id,
        },
        include: { patient: { select: { id: true, uhid: true, fullName: true } } },
      });

      await tx.clinicalAlertEvent.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          alertId: alert.id,
          eventType: "CREATED",
          fromStatus: null,
          toStatus: "OPEN",
          note: input.message.trim(),
          metadataJson: {
            sourceKind: input.sourceKind,
            severity: input.severity,
            code: input.code.trim(),
            ownerQueue: input.ownerUserId ? "ASSIGNED" : "UNASSIGNED_CLINICAL_MONITOR",
          } as Prisma.InputJsonValue,
          actorUserId: verified.id,
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId: verified.id,
          action: "CLINICAL_ALERT_CREATED",
          entityType: "ClinicalAlert",
          entityId: alert.id,
          details: {
            patientId: input.patientId,
            sourceKind: input.sourceKind,
            severity: input.severity,
            code: input.code.trim(),
            hasIdempotencyKey: Boolean(idemKey),
          },
        },
      });

      return { alert, idempotentReplay: false };
    });

  try {
    return await runCreate();
  } catch (err) {
    // Handle concurrent duplicate-key race cleanly after transaction rollback
    if (idemKey && isUniqueConstraintError(err)) {
      const winner = await withTenantRead(tenant, (tx) =>
        tx.clinicalAlert.findFirst({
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
            "Idempotency key was already used with a different alert payload.",
            "IDEMPOTENCY_KEY_PAYLOAD_MISMATCH"
          );
        }
        return { alert: winner, idempotentReplay: true };
      }
    }
    throw err;
  }
}

export async function acknowledgeClinicalAlert(
  id: string,
  input: {
    action: "ACKNOWLEDGED" | "DISMISSED";
    expectedVersion: number;
    acknowledgementNote: string;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "clinical:alerts_manage");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const existing = await tx.clinicalAlert.findFirst({
      where: { id, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true, patientId: true, status: true, severity: true, version: true },
    });
    if (!existing) throw notFound("Clinical alert not found");
    await assertDoctorPatientCareRelationship(tx, verified, tenant, existing.patientId);
    if (existing.status === "ACKNOWLEDGED" || existing.status === "DISMISSED") {
      throw conflict("Clinical alert is already closed.", "ALERT_ALREADY_CLOSED");
    }
    if (existing.version !== input.expectedVersion) {
      throw conflict(
        `Stale alert version (expected ${input.expectedVersion}, current ${existing.version}). Reload before acting.`,
        "STALE_ALERT_VERSION"
      );
    }

    const now = new Date();
    const cas = await tx.clinicalAlert.updateMany({
      where: {
        id,
        version: input.expectedVersion,
        status: { in: ["OPEN", "ESCALATED"] },
      },
      data: {
        status: input.action as ClinicalAlertStatus,
        version: { increment: 1 },
        acknowledgedById: verified.id,
        acknowledgedAt: now,
        acknowledgementNote: input.acknowledgementNote.trim(),
      },
    });
    if (cas.count !== 1) {
      throw conflict(
        "Clinical alert was modified concurrently by another clinician; please refresh.",
        "CONCURRENT_MODIFICATION"
      );
    }

    await tx.clinicalAlertEvent.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        alertId: id,
        eventType: input.action,
        fromStatus: existing.status,
        toStatus: input.action,
        note: input.acknowledgementNote.trim(),
        metadataJson: { expectedVersion: input.expectedVersion } as Prisma.InputJsonValue,
        actorUserId: verified.id,
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "CLINICAL_ALERT_CLOSED",
        entityType: "ClinicalAlert",
        entityId: id,
        details: {
          patientId: existing.patientId,
          severity: existing.severity,
          action: input.action,
          newVersion: input.expectedVersion + 1,
        },
      },
    });

    return tx.clinicalAlert.findFirstOrThrow({
      where: { id },
      select: { id: true, status: true, version: true, acknowledgedAt: true, acknowledgementNote: true },
    });
  });
}

export async function escalateClinicalAlert(
  id: string,
  input: {
    expectedVersion: number;
    ownerUserId?: string | null;
    escalationNote: string;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "clinical:alerts_manage");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const existing = await tx.clinicalAlert.findFirst({
      where: { id, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true, patientId: true, status: true, version: true },
    });
    if (!existing) throw notFound("Clinical alert not found");
    await assertDoctorPatientCareRelationship(tx, verified, tenant, existing.patientId);
    if (existing.status === "ACKNOWLEDGED" || existing.status === "DISMISSED") {
      throw conflict("Cannot escalate an already closed alert.", "ALERT_ALREADY_CLOSED");
    }
    if (existing.version !== input.expectedVersion) {
      throw conflict(
        `Stale alert version (expected ${input.expectedVersion}, current ${existing.version}). Reload before escalating.`,
        "STALE_ALERT_VERSION"
      );
    }
    if (input.ownerUserId) {
      await assertValidFacilityOwner(tx, tenant, input.ownerUserId);
    }

    const cas = await tx.clinicalAlert.updateMany({
      where: {
        id,
        version: input.expectedVersion,
        status: { in: ["OPEN", "ESCALATED"] },
      },
      data: {
        status: "ESCALATED",
        version: { increment: 1 },
        ...(input.ownerUserId !== undefined ? { ownerUserId: input.ownerUserId } : {}),
        escalationNote: input.escalationNote.trim(),
      },
    });
    if (cas.count !== 1) {
      throw conflict(
        "Clinical alert was modified concurrently by another clinician; please refresh.",
        "CONCURRENT_MODIFICATION"
      );
    }

    await tx.clinicalAlertEvent.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        alertId: id,
        eventType: "ESCALATED",
        fromStatus: existing.status,
        toStatus: "ESCALATED",
        note: input.escalationNote.trim(),
        metadataJson: {
          expectedVersion: input.expectedVersion,
          ...(input.ownerUserId ? { assignedOwnerUserId: input.ownerUserId } : {}),
        } as Prisma.InputJsonValue,
        actorUserId: verified.id,
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "CLINICAL_ALERT_ESCALATED",
        entityType: "ClinicalAlert",
        entityId: id,
        details: { patientId: existing.patientId, newVersion: input.expectedVersion + 1 },
      },
    });

    return tx.clinicalAlert.findFirstOrThrow({
      where: { id },
      select: { id: true, status: true, version: true, ownerUserId: true, escalationNote: true },
    });
  });
}

export async function listPatientMedReconciliations(
  patientId: string,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "clinical:alerts_manage");
  const tenant = requireTenantContext(verified);

  return withTenantRead(tenant, async (tx) => {
    await assertDoctorPatientCareRelationship(tx, verified, tenant, patientId);
    const items = await tx.medicationReconciliation.findMany({
      where: { patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      orderBy: [{ version: "desc" }, { createdAt: "desc" }],
      take: 30,
      include: {
        authoredBy: { select: { name: true, role: true } },
        signedBy: { select: { name: true, role: true } },
      },
    });
    return { items };
  });
}

export async function createPatientMedReconciliation(
  patientId: string,
  input: {
    stage: MedRecStage;
    supersedesMedRecId?: string | null;
    homeMeds: Array<{ name: string; dose: string; status: string }>;
    discrepancyNotes?: string | null;
    signNow?: boolean;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "clinical:alerts_manage");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    await assertDoctorPatientCareRelationship(tx, verified, tenant, patientId);
    const [patient, activeMeds] = await Promise.all([
      tx.patient.findFirst({
        where: { id: patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
        select: { id: true },
      }),
      tx.activeMedication.findMany({
        where: { patientId, status: "ACTIVE" },
        select: { id: true, medicationName: true, dosage: true, frequency: true },
        take: 100,
      }),
    ]);
    if (!patient) throw notFound("Patient not found in active facility");

    let nextVersion = 1;
    let supersedesId: string | null = null;
    if (input.supersedesMedRecId) {
      const prior = await tx.medicationReconciliation.findFirst({
        where: {
          id: input.supersedesMedRecId,
          patientId,
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
        },
        select: { id: true, version: true, status: true },
      });
      if (!prior) throw notFound("Prior medication reconciliation record not found");
      nextVersion = prior.version + 1;
      supersedesId = prior.id;
    }

    const signedNow = Boolean(input.signNow && verified.role === "DOCTOR");
    const rec = await tx.medicationReconciliation.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        patientId,
        stage: input.stage,
        version: nextVersion,
        supersedesMedRecId: supersedesId,
        status: signedNow ? "SIGNED" : "DRAFT",
        homeMedsJson: input.homeMeds as Prisma.InputJsonValue,
        activeMedsSnapshotJson: activeMeds as unknown as Prisma.InputJsonValue,
        discrepancyNotes: input.discrepancyNotes?.trim() || null,
        authoredById: verified.id,
        ...(signedNow ? { signedById: verified.id, signedAt: new Date() } : {}),
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: supersedesId
          ? "MEDICATION_RECONCILIATION_AMENDED"
          : "MEDICATION_RECONCILIATION_RECORDED",
        entityType: "MedicationReconciliation",
        entityId: rec.id,
        details: {
          patientId,
          stage: input.stage,
          version: nextVersion,
          supersedesMedRecId: supersedesId,
          status: rec.status,
        },
      },
    });
    return rec;
  });
}

export async function listPatientReportedOutcomes(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "continuity:manage");
  const tenant = requireTenantContext(verified);

  return withTenantRead(tenant, async (tx) => {
    const outcomes = await tx.patientReportedOutcome.findMany({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      orderBy: { reportedAt: "desc" },
      take: 80,
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        recordedBy: { select: { name: true, role: true } },
      },
    });
    return { outcomes, disclaimer: PRO_DISCLAIMER };
  });
}

export async function recordPatientReportedOutcome(
  input: ProCheckInInput & {
    patientId: string;
    ownerUserId?: string | null;
    freeTextNote?: string | null;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "continuity:manage");
  const tenant = requireTenantContext(verified);
  const redFlag = evaluateProRedFlags(input);
  const demoBlocked = isDemoExternalDispatchBlocked();

  return withTenantTransaction(tenant, async (tx) => {
    await assertDoctorPatientCareRelationship(tx, verified, tenant, input.patientId);
    const patient = await tx.patient.findFirst({
      where: { id: input.patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true, uhid: true },
    });
    if (!patient) throw notFound("Patient not found in active facility");

    if (input.ownerUserId) {
      await assertValidFacilityOwner(tx, tenant, input.ownerUserId);
    }

    const createdOutcome = await tx.patientReportedOutcome.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        patientId: input.patientId,
        painScore: input.painScore,
        feverReported: input.feverReported,
        breathingDifficulty: input.breathingDifficulty,
        woundConcern: input.woundConcern,
        medAdherence: input.medAdherence,
        freeTextNote: input.freeTextNote?.trim() || null,
        escalationTriggered: redFlag.escalationTriggered,
        recordedById: verified.id,
      },
      include: { patient: { select: { id: true, uhid: true, fullName: true } } },
    });

    let linkedAlertId: string | null = null;
    let notificationOutboxStatus: string | null = null;
    let ownerQueue: "ASSIGNED" | "UNASSIGNED_CLINICAL_MONITOR" | null = null;

    if (redFlag.escalationTriggered && redFlag.severity && redFlag.code) {
      const msg = redFlag.reasons.join(" ");
      const alertIdemKey = `pro-alert-${createdOutcome.id}`;
      const requestHash = computeClinicalAlertRequestHash({
        patientId: input.patientId,
        sourceKind: "PRO_RED_FLAG",
        sourceEntityId: createdOutcome.id,
        severity: redFlag.severity,
        code: redFlag.code,
        message: msg,
      });

      const alert = await tx.clinicalAlert.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          patientId: input.patientId,
          sourceKind: "PRO_RED_FLAG",
          sourceEntityId: createdOutcome.id,
          severity: redFlag.severity,
          code: redFlag.code,
          message: msg,
          idempotencyKey: alertIdemKey,
          requestHash,
          version: 1,
          ownerUserId: input.ownerUserId ?? null,
          slaDueAt:
            redFlag.severity === "CRITICAL"
              ? new Date(Date.now() + 30 * 60_000)
              : new Date(Date.now() + 240 * 60_000),
          createdById: verified.id,
        },
        select: { id: true },
      });
      linkedAlertId = alert.id;
      ownerQueue = input.ownerUserId ? "ASSIGNED" : "UNASSIGNED_CLINICAL_MONITOR";

      await tx.clinicalAlertEvent.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          alertId: alert.id,
          eventType: "CREATED",
          fromStatus: null,
          toStatus: "OPEN",
          note: msg,
          metadataJson: {
            sourceOutcomeId: createdOutcome.id,
            ownerQueue,
            severity: redFlag.severity,
          } as Prisma.InputJsonValue,
          actorUserId: verified.id,
        },
      });

      const outboxStatus = demoBlocked ? "DEMO_NOOP" : "PENDING";
      await tx.integrationOutboxEvent.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          adapter: "CLINICAL_ALERT_NOTIFY",
          eventType: "PRO_RED_FLAG_ESCALATION",
          entityType: "ClinicalAlert",
          entityId: alert.id,
          idempotencyKey: `pro-notify-${createdOutcome.id}`,
          payloadJson: {
            alertId: alert.id,
            outcomeId: createdOutcome.id,
            severity: redFlag.severity,
            ownerQueue,
            externalSmsOrWhatsAppSent: false,
          } as Prisma.InputJsonValue,
          status: outboxStatus,
          lastError: demoBlocked ? "Blocked by demo/preview external dispatch guard (DEMO_NOOP)." : null,
        },
      });
      notificationOutboxStatus = outboxStatus;

      await tx.patientReportedOutcome.update({
        where: { id: createdOutcome.id },
        data: { linkedAlertId: alert.id },
      });
    }

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: redFlag.escalationTriggered
          ? "PRO_CHECKIN_ESCALATED"
          : "PRO_CHECKIN_RECORDED",
        entityType: "PatientReportedOutcome",
        entityId: createdOutcome.id,
        details: {
          patientId: input.patientId,
          escalationTriggered: redFlag.escalationTriggered,
          linkedAlertId,
          ownerQueue,
          notificationOutboxStatus,
        },
      },
    });

    return {
      outcome: { ...createdOutcome, linkedAlertId },
      redFlag,
      linkedAlertId,
      ownerQueue,
      notificationOutboxStatus,
    };
  });
}

export async function getContinuityScorecard(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "continuity:manage");
  const tenant = requireTenantContext(verified);

  return withTenantRead(tenant, async (tx) => {
    const doctorScope: Prisma.PatientWhereInput =
      verified.role === "DOCTOR"
        ? {
            OR: [
              { appointments: { some: { doctorId: verified.doctorId ?? "__unlinked__" } } },
              { consultations: { some: { doctorId: verified.doctorId ?? "__unlinked__" } } },
              { admissions: { some: { attendingDoctorId: verified.doctorId ?? "__unlinked__" } } },
            ],
          }
        : {};

    const patients = await tx.patient.findMany({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        mergedIntoPatientId: null,
        ...doctorScope,
      },
      orderBy: { createdAt: "desc" },
      take: 40,
      select: {
        id: true,
        uhid: true,
        fullName: true,
        consultations: { where: { signedAt: { not: null } }, select: { id: true }, take: 1 },
        labOrders: { select: { status: true } },
        carePlans: { where: { serviceCategory: { not: "MENTAL_WELLNESS" } }, select: { id: true }, take: 1 },
        activeMeds: { where: { status: "ACTIVE" }, select: { id: true }, take: 1 },
        followUps: { select: { status: true, dueDate: true } },
        outcomes: { select: { id: true }, take: 1 },
        clinicalAlerts: {
          where: { status: { in: ["OPEN", "ESCALATED"] }, severity: "CRITICAL" },
          select: { id: true },
        },
      },
    });

    const rows = patients.map((p) =>
      computeContinuityRow({
        patientId: p.id,
        uhid: p.uhid,
        fullName: p.fullName,
        hasSignedConsultation: p.consultations.length > 0,
        totalLabOrders: p.labOrders.length,
        verifiedLabOrders: p.labOrders.filter((l) => l.status === "VERIFIED").length,
        hasActiveCarePlanOrRx: p.carePlans.length > 0 || p.activeMeds.length > 0,
        followUpStatuses: p.followUps,
        outcomeCount: p.outcomes.length,
        openCriticalAlertCount: p.clinicalAlerts.length,
      })
    );

    const needsAttentionCount = rows.filter((r) => r.needsAttention).length;
    const avgCompletionPct =
      rows.length > 0
        ? Math.round(rows.reduce((acc, r) => acc + r.completionPct, 0) / rows.length)
        : 0;

    return {
      totalPatientsEvaluated: rows.length,
      needsAttentionCount,
      avgCompletionPct,
      mentalHealthNotesExcluded: true,
      rows,
    };
  });
}
