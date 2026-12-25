import type {
  ClinicalAlertSeverity,
  ClinicalAlertStatus,
  MedRecStage,
  Prisma,
} from "@/generated/prisma/client";
import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { conflict, notFound } from "@/lib/errors";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import {
  computeContinuityRow,
  evaluateProRedFlags,
  PRO_DISCLAIMER,
  type ProCheckInInput,
} from "@/lib/continuity-safety";
import { assertDoctorPatientCareRelationship } from "./clinical-safety-service";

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
      },
    });
    const openCount = alerts.filter((a) => a.status === "OPEN" || a.status === "ESCALATED").length;
    const criticalOpenCount = alerts.filter(
      (a) => (a.status === "OPEN" || a.status === "ESCALATED") && a.severity === "CRITICAL"
    ).length;
    return { alerts, openCount, criticalOpenCount };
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
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "clinical:alerts_manage");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    await assertDoctorPatientCareRelationship(tx, verified, tenant, input.patientId);
    const patient = await tx.patient.findFirst({
      where: { id: input.patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true },
    });
    if (!patient) throw notFound("Patient not found in active facility");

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
        ownerUserId: input.ownerUserId ?? null,
        slaDueAt,
        createdById: verified.id,
      },
      include: { patient: { select: { id: true, uhid: true, fullName: true } } },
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
        },
      },
    });
    return alert;
  });
}

export async function acknowledgeClinicalAlert(
  id: string,
  input: { action: "ACKNOWLEDGED" | "DISMISSED"; acknowledgementNote: string },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "clinical:alerts_manage");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const existing = await tx.clinicalAlert.findFirst({
      where: { id, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true, patientId: true, status: true, severity: true },
    });
    if (!existing) throw notFound("Clinical alert not found");
    await assertDoctorPatientCareRelationship(tx, verified, tenant, existing.patientId);
    if (existing.status === "ACKNOWLEDGED" || existing.status === "DISMISSED") {
      throw conflict("Clinical alert is already closed.", "ALERT_ALREADY_CLOSED");
    }

    const now = new Date();
    const cas = await tx.clinicalAlert.updateMany({
      where: { id, status: { in: ["OPEN", "ESCALATED"] } },
      data: {
        status: input.action as ClinicalAlertStatus,
        acknowledgedById: verified.id,
        acknowledgedAt: now,
        acknowledgementNote: input.acknowledgementNote.trim(),
      },
    });
    if (cas.count !== 1) {
      throw conflict("Clinical alert was updated concurrently; please refresh.", "CONCURRENT_MODIFICATION");
    }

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
        },
      },
    });

    return tx.clinicalAlert.findFirstOrThrow({
      where: { id },
      select: { id: true, status: true, acknowledgedAt: true, acknowledgementNote: true },
    });
  });
}

export async function escalateClinicalAlert(
  id: string,
  input: { ownerUserId?: string | null; escalationNote: string },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "clinical:alerts_manage");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const existing = await tx.clinicalAlert.findFirst({
      where: { id, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true, patientId: true, status: true },
    });
    if (!existing) throw notFound("Clinical alert not found");
    await assertDoctorPatientCareRelationship(tx, verified, tenant, existing.patientId);
    if (existing.status === "ACKNOWLEDGED" || existing.status === "DISMISSED") {
      throw conflict("Cannot escalate an already closed alert.", "ALERT_ALREADY_CLOSED");
    }

    const updated = await tx.clinicalAlert.update({
      where: { id },
      data: {
        status: "ESCALATED",
        ...(input.ownerUserId !== undefined ? { ownerUserId: input.ownerUserId } : {}),
        escalationNote: input.escalationNote.trim(),
      },
      select: { id: true, status: true, ownerUserId: true, escalationNote: true },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "CLINICAL_ALERT_ESCALATED",
        entityType: "ClinicalAlert",
        entityId: id,
        details: { patientId: existing.patientId },
      },
    });
    return updated;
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
      orderBy: { createdAt: "desc" },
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

    const signedNow = Boolean(input.signNow && verified.role === "DOCTOR");
    const rec = await tx.medicationReconciliation.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        patientId,
        stage: input.stage,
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
        action: "MEDICATION_RECONCILIATION_RECORDED",
        entityType: "MedicationReconciliation",
        entityId: rec.id,
        details: { patientId, stage: input.stage, status: rec.status },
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
  input: ProCheckInInput & { patientId: string; freeTextNote?: string | null },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "continuity:manage");
  const tenant = requireTenantContext(verified);
  const redFlag = evaluateProRedFlags(input);

  return withTenantTransaction(tenant, async (tx) => {
    await assertDoctorPatientCareRelationship(tx, verified, tenant, input.patientId);
    const patient = await tx.patient.findFirst({
      where: { id: input.patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true, uhid: true },
    });
    if (!patient) throw notFound("Patient not found in active facility");

    let linkedAlertId: string | null = null;
    if (redFlag.escalationTriggered && redFlag.severity && redFlag.code) {
      const alert = await tx.clinicalAlert.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          patientId: input.patientId,
          sourceKind: "PRO_RED_FLAG",
          severity: redFlag.severity,
          code: redFlag.code,
          message: redFlag.reasons.join(" "),
          slaDueAt:
            redFlag.severity === "CRITICAL"
              ? new Date(Date.now() + 30 * 60_000)
              : new Date(Date.now() + 240 * 60_000),
          createdById: verified.id,
        },
        select: { id: true },
      });
      linkedAlertId = alert.id;
    }

    const outcome = await tx.patientReportedOutcome.create({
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
        linkedAlertId,
        recordedById: verified.id,
      },
      include: { patient: { select: { id: true, uhid: true, fullName: true } } },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: redFlag.escalationTriggered
          ? "PRO_CHECKIN_ESCALATED"
          : "PRO_CHECKIN_RECORDED",
        entityType: "PatientReportedOutcome",
        entityId: outcome.id,
        details: {
          patientId: input.patientId,
          escalationTriggered: redFlag.escalationTriggered,
          linkedAlertId,
        },
      },
    });

    return { outcome, redFlag, linkedAlertId };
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
