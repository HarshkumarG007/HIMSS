import type { AllergySeverity, AllergyStatus, Prisma } from "@/generated/prisma/client";
import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { CLINICAL_DISCLAIMER, evaluateVitalsSafety, type VitalsInput } from "@/lib/clinical-safety";
import { badRequest, conflict, forbidden, notFound } from "@/lib/errors";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";

export async function listPatientAllergies(patientId: string, actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "consultations:read");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, async (tx) => {
    const patient = await tx.patient.findFirst({
      where: { id: patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true },
    });
    if (!patient) throw notFound("Patient not found");
    return tx.patientAllergy.findMany({
      where: { patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
      include: { recordedBy: { select: { id: true, name: true, role: true } } },
    });
  });
}

export async function recordPatientAllergy(
  patientId: string,
  input: { substance: string; reaction: string; severity: AllergySeverity },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "allergies:write");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const patient = await tx.patient.findFirst({
      where: { id: patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true, mergedIntoPatientId: true },
    });
    if (!patient) throw notFound("Patient not found");
    if (patient.mergedIntoPatientId) {
      throw conflict("Cannot add allergy to a merged patient record", "PATIENT_MERGED");
    }

    const allergy = await tx.patientAllergy.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        patientId,
        substance: input.substance.trim(),
        reaction: input.reaction.trim(),
        severity: input.severity,
        status: "ACTIVE",
        recordedById: verified.id,
      },
      include: { recordedBy: { select: { id: true, name: true, role: true } } },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "PATIENT_ALLERGY_RECORDED",
        entityType: "PatientAllergy",
        entityId: allergy.id,
        details: { patientId, severity: allergy.severity },
      },
    });
    return allergy;
  });
}

export async function updatePatientAllergyStatus(
  patientId: string,
  allergyId: string,
  input: { status: AllergyStatus; resolvedReason?: string },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "allergies:write");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const existing = await tx.patientAllergy.findFirst({
      where: { id: allergyId, patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true, status: true },
    });
    if (!existing) throw notFound("Allergy record not found");

    const updated = await tx.patientAllergy.update({
      where: { id: allergyId },
      data: {
        status: input.status,
        resolvedAt: input.status === "ACTIVE" ? null : new Date(),
        resolvedReason: input.status === "ACTIVE" ? null : input.resolvedReason?.trim() ?? null,
      },
      include: { recordedBy: { select: { id: true, name: true, role: true } } },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "PATIENT_ALLERGY_STATUS_UPDATED",
        entityType: "PatientAllergy",
        entityId: allergyId,
        details: {
          patientId,
          fromStatus: existing.status,
          toStatus: input.status,
          reason: input.resolvedReason?.trim() ?? null,
        },
      },
    });
    return updated;
  });
}

export async function listPatientVitals(patientId: string, actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "patients:read");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, async (tx) => {
    const patient = await tx.patient.findFirst({
      where: { id: patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true },
    });
    if (!patient) throw notFound("Patient not found");
    return tx.patientVital.findMany({
      where: { patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      orderBy: { recordedAt: "desc" },
      take: 50,
      include: { recordedBy: { select: { id: true, name: true, role: true } } },
    });
  });
}

export async function recordPatientVitals(
  patientId: string,
  input: VitalsInput & { appointmentId?: string | null },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "vitals:write");
  const tenant = requireTenantContext(verified);
  const evalResult = evaluateVitalsSafety(input);

  return withTenantTransaction(tenant, async (tx) => {
    const patient = await tx.patient.findFirst({
      where: { id: patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true, mergedIntoPatientId: true },
    });
    if (!patient) throw notFound("Patient not found");
    if (patient.mergedIntoPatientId) {
      throw conflict("Cannot record vitals on a merged patient record", "PATIENT_MERGED");
    }

    if (input.appointmentId) {
      const appt = await tx.appointment.findFirst({
        where: { id: input.appointmentId, patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
        select: { id: true },
      });
      if (!appt) throw notFound("Linked appointment not found for this patient");
    }

    const vital = await tx.patientVital.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        patientId,
        appointmentId: input.appointmentId ?? null,
        systolicMmHg: input.systolicMmHg ?? null,
        diastolicMmHg: input.diastolicMmHg ?? null,
        heartRateBpm: input.heartRateBpm ?? null,
        tempCelsiusTenths: input.tempCelsiusTenths ?? null,
        spo2Pct: input.spo2Pct ?? null,
        respRatePerMin: input.respRatePerMin ?? null,
        weightGrams: input.weightGrams ?? null,
        heightCmTenths: input.heightCmTenths ?? null,
        unitMap: evalResult.unitMap as unknown as Prisma.InputJsonValue,
        criticalFlag: evalResult.criticalFlag,
        alerts: evalResult.alerts as unknown as Prisma.InputJsonValue,
        recordedById: verified.id,
      },
      include: { recordedBy: { select: { id: true, name: true, role: true } } },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action:
          evalResult.criticalFlag === "CRITICAL"
            ? "PATIENT_VITAL_CRITICAL_ALERT"
            : "PATIENT_VITAL_RECORDED",
        entityType: "PatientVital",
        entityId: vital.id,
        details: {
          patientId,
          criticalFlag: evalResult.criticalFlag,
          alertCount: evalResult.alerts.length,
        },
      },
    });
    return vital;
  });
}

export async function createConsultationAmendment(
  consultationId: string,
  input: { amendmentText: string; reason: string; addendumDiagnosis?: string | null },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "consultations:amend");
  const tenant = requireTenantContext(verified);
  if (verified.role !== "DOCTOR" || !verified.doctorId) {
    throw forbidden("Only an authenticated linked doctor may amend consultations");
  }

  return withTenantTransaction(tenant, async (tx) => {
    const consult = await tx.consultation.findFirst({
      where: { id: consultationId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true, doctorId: true, patientId: true },
    });
    if (!consult) throw notFound("Consultation not found");
    if (consult.doctorId !== verified.doctorId) {
      throw forbidden("Doctors may only append amendments to their own signed consultations");
    }

    const amendment = await tx.consultationAmendment.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        consultationId,
        authorUserId: verified.id,
        amendmentText: input.amendmentText.trim(),
        reason: input.reason.trim(),
        addendumDiagnosis: input.addendumDiagnosis?.trim() || null,
      },
      include: { author: { select: { id: true, name: true, role: true } } },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "CONSULTATION_AMENDED",
        entityType: "ConsultationAmendment",
        entityId: amendment.id,
        details: { consultationId, patientId: consult.patientId },
      },
    });
    return amendment;
  });
}

export async function mergeDuplicatePatients(
  input: { sourcePatientId: string; targetPatientId: string; reason: string },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "patients:merge");
  const tenant = requireTenantContext(verified);
  if (input.sourcePatientId === input.targetPatientId) {
    throw badRequest("Source and target patient IDs must be distinct");
  }

  const orderedIds = [input.sourcePatientId, input.targetPatientId].sort();
  return withTenantTransaction(tenant, async (tx) => {
    // Deadlock-free deterministic row locking in sorted ID order
    for (const pid of orderedIds) {
      await tx.$queryRaw`SELECT "id" FROM "Patient" WHERE "id" = ${pid} AND "organizationId" = ${tenant.organizationId} AND "facilityId" = ${tenant.facilityId} FOR UPDATE`;
    }

    const source = await tx.patient.findFirst({
      where: { id: input.sourcePatientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true, uhid: true, mergedIntoPatientId: true },
    });
    const target = await tx.patient.findFirst({
      where: { id: input.targetPatientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true, uhid: true, mergedIntoPatientId: true },
    });

    if (!source || !target) throw notFound("Source or target patient not found in active facility");
    if (source.mergedIntoPatientId) {
      throw conflict("Source patient is already merged", "PATIENT_MERGED");
    }
    if (target.mergedIntoPatientId) {
      throw conflict("Target patient is itself merged; choose the primary active record", "PATIENT_MERGED");
    }

    const updatedSource = await tx.patient.update({
      where: { id: source.id },
      data: {
        mergedIntoPatientId: target.id,
        mergedAt: new Date(),
        mergedById: verified.id,
      },
      select: { id: true, uhid: true, mergedIntoPatientId: true, mergedAt: true },
    });

    const mergeLog = await tx.patientMergeLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        sourcePatientId: source.id,
        targetPatientId: target.id,
        reason: input.reason.trim(),
        mergedById: verified.id,
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "PATIENT_MERGED",
        entityType: "PatientMergeLog",
        entityId: mergeLog.id,
        details: {
          sourcePatientId: source.id,
          sourceUhid: source.uhid,
          targetPatientId: target.id,
          targetUhid: target.uhid,
          reason: input.reason.trim(),
        },
      },
    });

    return { source: updatedSource, targetUhid: target.uhid, mergeLogId: mergeLog.id };
  });
}

export async function getPatient360View(patientId: string, actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "patients:read");
  const tenant = requireTenantContext(verified);
  const isReception = verified.role === "RECEPTION";
  const isDoctor = verified.role === "DOCTOR";

  return withTenantRead(tenant, async (tx) => {
    const patient = await tx.patient.findFirst({
      where: { id: patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: {
        id: true,
        uhid: true,
        fullName: true,
        ageYears: true,
        gender: true,
        ...(!isDoctor ? { phone: true, address: true } : {}),
        mergedIntoPatientId: true,
        mergedAt: true,
        mergedInto: { select: { id: true, uhid: true, fullName: true } },
        mergedFrom: { select: { id: true, uhid: true, fullName: true, mergedAt: true } },
      },
    });
    if (!patient) throw notFound("Patient not found");

    const vitals = await tx.patientVital.findMany({
      where: { patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      orderBy: { recordedAt: "desc" },
      take: 25,
      include: { recordedBy: { select: { id: true, name: true, role: true } } },
    });

    if (isReception) {
      return {
        patient,
        clinicalRedacted: true as const,
        allergies: [] as const,
        vitals,
        consultations: [] as const,
        recentMedications: [] as const,
        disclaimer: CLINICAL_DISCLAIMER,
      };
    }

    const allergies = await tx.patientAllergy.findMany({
      where: { patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
      include: { recordedBy: { select: { id: true, name: true, role: true } } },
    });

    const doctorFilter = isDoctor ? { doctorId: verified.doctorId ?? "__unlinked__" } : {};
    const consultations = await tx.consultation.findMany({
      where: { patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId, ...doctorFilter },
      orderBy: { createdAt: "desc" },
      take: 20,
      include: {
        doctor: { select: { id: true, name: true, department: true } },
        prescriptions: true,
        amendments: {
          orderBy: { createdAt: "asc" },
          include: { author: { select: { id: true, name: true, role: true } } },
        },
      },
    });

    const cutoff90d = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);
    const recentMedications = await tx.prescriptionItem.findMany({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        consultation: {
          patientId,
          ...doctorFilter,
          createdAt: { gte: cutoff90d },
        },
      },
      orderBy: { consultation: { createdAt: "desc" } },
      take: 50,
      include: {
        consultation: {
          select: { id: true, createdAt: true, doctor: { select: { name: true } } },
        },
      },
    });

    return {
      patient,
      clinicalRedacted: false as const,
      allergies,
      vitals,
      consultations,
      recentMedications,
      disclaimer: CLINICAL_DISCLAIMER,
    };
  });
}
