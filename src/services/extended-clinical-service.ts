import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import { conflict, notFound } from "@/lib/errors";
import type { z } from "zod";
import type {
  createIcuFlowsheetSchema,
  createImmunizationSchema,
  createSurveillanceCaseSchema,
} from "@/validators/complete-prototype";

/**
 * Pure deterministic ICU threshold alert classifier (non-diagnostic prototype aid).
 */
export function classifyIcuAlertLevel(v: {
  heartRateBpm?: number | null;
  systolicMmHg?: number | null;
  spo2Pct?: number | null;
  respRatePerMin?: number | null;
  gcsScore?: number | null;
}): "NORMAL" | "ABNORMAL" | "CRITICAL" {
  if (
    (v.spo2Pct !== undefined && v.spo2Pct !== null && v.spo2Pct < 90) ||
    (v.gcsScore !== undefined && v.gcsScore !== null && v.gcsScore <= 8) ||
    (v.systolicMmHg !== undefined && v.systolicMmHg !== null && (v.systolicMmHg < 85 || v.systolicMmHg >= 200)) ||
    (v.heartRateBpm !== undefined && v.heartRateBpm !== null && (v.heartRateBpm < 45 || v.heartRateBpm >= 140)) ||
    (v.respRatePerMin !== undefined && v.respRatePerMin !== null && (v.respRatePerMin < 8 || v.respRatePerMin >= 30))
  ) {
    return "CRITICAL";
  }
  if (
    (v.spo2Pct !== undefined && v.spo2Pct !== null && v.spo2Pct < 94) ||
    (v.gcsScore !== undefined && v.gcsScore !== null && v.gcsScore <= 12) ||
    (v.systolicMmHg !== undefined && v.systolicMmHg !== null && (v.systolicMmHg < 95 || v.systolicMmHg >= 160)) ||
    (v.heartRateBpm !== undefined && v.heartRateBpm !== null && (v.heartRateBpm < 55 || v.heartRateBpm >= 115))
  ) {
    return "ABNORMAL";
  }
  return "NORMAL";
}

export async function listIcuFlowsheets(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "admissions:read");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, (tx) =>
    tx.icuFlowsheetEntry.findMany({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        recordedBy: { select: { id: true, name: true } },
      },
      orderBy: { recordedAt: "desc" },
      take: 100,
    })
  );
}

export async function createIcuFlowsheetEntry(
  input: z.infer<typeof createIcuFlowsheetSchema>,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "clinical:icu_write");
  const tenant = requireTenantContext(verified);
  const alertLevel = classifyIcuAlertLevel(input);
  return withTenantTransaction(tenant, async (tx) => {
    const admission = await tx.admission.findFirst({
      where: { id: input.admissionId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true, patientId: true, status: true },
    });
    if (!admission) throw notFound("Admission not found in this facility");
    if (admission.status !== "ADMITTED") {
      throw conflict("Cannot append ICU flowsheet entry to a discharged admission", "ADMISSION_NOT_ACTIVE");
    }
    const row = await tx.icuFlowsheetEntry.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        admissionId: admission.id,
        patientId: admission.patientId,
        heartRateBpm: input.heartRateBpm ?? null,
        systolicMmHg: input.systolicMmHg ?? null,
        diastolicMmHg: input.diastolicMmHg ?? null,
        spo2Pct: input.spo2Pct ?? null,
        respRatePerMin: input.respRatePerMin ?? null,
        tempCelsiusTenths: input.tempCelsiusTenths ?? null,
        gcsScore: input.gcsScore ?? null,
        urineOutputMl: input.urineOutputMl ?? null,
        intakeMl: input.intakeMl ?? null,
        ventilatorMode: input.ventilatorMode ?? null,
        alertLevel,
        notes: input.notes ?? null,
        recordedById: verified.id,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "ICU_FLOWSHEET_RECORDED",
        entityType: "IcuFlowsheetEntry",
        entityId: row.id,
        details: { admissionId: admission.id, alertLevel },
      },
    });
    return row;
  });
}

export async function listImmunizations(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "patients:read");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, (tx) =>
    tx.immunizationRecord.findMany({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        administeredBy: { select: { id: true, name: true } },
      },
      orderBy: { administeredAt: "desc" },
      take: 100,
    })
  );
}

export async function createImmunizationRecord(
  input: z.infer<typeof createImmunizationSchema>,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "clinical:icu_write");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    const patient = await tx.patient.findFirst({
      where: { id: input.patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true },
    });
    if (!patient) throw notFound("Patient not found in this facility");
    const row = await tx.immunizationRecord.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        patientId: patient.id,
        vaccineName: input.vaccineName,
        cvxCode: input.cvxCode ?? null,
        doseNumber: input.doseNumber,
        lotNumber: input.lotNumber,
        route: input.route,
        site: input.site,
        nextDueDate: input.nextDueDate ? new Date(input.nextDueDate) : null,
        adverseReaction: input.adverseReaction ?? null,
        administeredById: verified.id,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "IMMUNIZATION_RECORDED",
        entityType: "ImmunizationRecord",
        entityId: row.id,
        details: { vaccineName: input.vaccineName, doseNumber: input.doseNumber },
      },
    });
    return row;
  });
}

export async function listSurveillanceCases(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "surveillance:manage");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, (tx) =>
    tx.notifiableDiseaseCase.findMany({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        reportedBy: { select: { id: true, name: true } },
      },
      orderBy: { onsetDate: "desc" },
      take: 100,
    })
  );
}

export async function createSurveillanceCase(
  input: z.infer<typeof createSurveillanceCaseSchema>,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "surveillance:manage");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    const patient = await tx.patient.findFirst({
      where: { id: input.patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true },
    });
    if (!patient) throw notFound("Patient not found in this facility");
    const row = await tx.notifiableDiseaseCase.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        patientId: patient.id,
        syndromeCode: input.syndromeCode,
        diseaseLabel: input.diseaseLabel,
        classification: input.classification,
        onsetDate: new Date(input.onsetDate),
        notes: input.notes ?? null,
        reportedById: verified.id,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "SURVEILLANCE_CASE_DRAFTED",
        entityType: "NotifiableDiseaseCase",
        entityId: row.id,
        details: { syndromeCode: input.syndromeCode, demoOnly: true },
      },
    });
    return row;
  });
}
