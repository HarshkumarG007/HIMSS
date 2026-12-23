import { Prisma } from "@/generated/prisma/client";
import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import {
  computeAllergyConflictDigest,
  evaluateAllergyAndMedSafety,
} from "@/lib/clinical-safety";
import { conflict, forbidden, notFound } from "@/lib/errors";
import {
  lockAppointmentForUpdate,
  lockPatientForShare,
  lockQueueSessionForUpdate,
  lockQueueTokenForUpdate,
} from "@/lib/db-locks";
import { completeQueueTokenInTx } from "./queue-service";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import { normalizePagination } from "@/validators/common";

export async function listConsultations(
  actor: AuthenticatedUser,
  params?: { page?: number; limit?: number }
) {
  const verifiedActor = assertPermission(actor, "consultations:read");
  const tenant = requireTenantContext(verifiedActor);
  const { limit, skip } = normalizePagination(params, 100);
  const doctorScope =
    verifiedActor.role === "DOCTOR"
      ? { doctorId: verifiedActor.doctorId ?? "__unlinked_doctor__" }
      : {};

  return withTenantRead(tenant, (tx) =>
    tx.consultation.findMany({
      where: doctorScope,
      include: {
        patient: { select: { id: true, uhid: true, fullName: true, ageYears: true, gender: true } },
        doctor: { select: { id: true, name: true, department: true } },
        appointment: { select: { id: true, scheduledAt: true, status: true, reason: true } },
        prescriptions: true,
      },
      take: limit,
      skip,
      orderBy: { createdAt: "desc" },
    })
  );
}

export async function saveConsultation(
  input: {
    appointmentId: string;
    symptoms: string;
    diagnosis: string;
    icd10Code?: string | null;
    notes: string;
    advice: string;
    prescriptions: Array<{
      medicineName: string;
      dosage: string;
      frequency: string;
      duration: string;
      instructions?: string | null;
    }>;
    allergyConflictAck?: {
      acknowledged: boolean;
      reason: string;
      conflictDigest?: string;
    };
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "consultations:write");
  const tenant = requireTenantContext(verifiedActor);
  if (verifiedActor.role !== "DOCTOR" || !verifiedActor.doctorId) {
    throw forbidden(
      "Only an authenticated doctor linked to the appointment may complete consultations"
    );
  }

  return withTenantTransaction(tenant, async (tx) => {
    // Canonical Lock Order for queued consultations: QueueSession -> Appointment -> QueueToken
    const qtRef = await tx.queueToken.findFirst({
      where: {
        appointmentId: input.appointmentId,
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
      },
      select: { id: true, queueSessionId: true },
    });
    if (qtRef) {
      await lockQueueSessionForUpdate(tx, qtRef.queueSessionId);
      await lockAppointmentForUpdate(tx, input.appointmentId);
      await lockQueueTokenForUpdate(tx, qtRef.id);
    } else {
      await lockAppointmentForUpdate(tx, input.appointmentId);
    }

    const appointment = await tx.appointment.findUnique({
      where: { id: input.appointmentId },
      include: { consultation: { select: { id: true } } },
    });

    if (!appointment) {
      throw notFound("Appointment not found");
    }

    if (appointment.doctorId !== verifiedActor.doctorId) {
      throw forbidden("Doctors may only record consultations for their own appointments");
    }

    if (appointment.status === "CANCELLED") {
      throw conflict("Cannot record consultation for a cancelled appointment");
    }

    if (appointment.status === "COMPLETED" || appointment.consultation) {
      throw conflict(
        "This consultation has already been completed and locked",
        "CONSULTATION_LOCKED"
      );
    }

    const linkedToken = qtRef
      ? await tx.queueToken.findUnique({
          where: { id: qtRef.id },
          select: { id: true, queueSessionId: true, status: true, consultStartedAt: true },
        })
      : null;
    if (linkedToken && (linkedToken.status === "CANCELLED" || linkedToken.status === "NO_SHOW")) {
      throw conflict(
        `Cannot record consultation for a ${linkedToken.status.toLowerCase()} queue token`,
        "QUEUE_TOKEN_FINALIZED"
      );
    }

    await lockPatientForShare(tx, tenant, appointment.patientId);
    const patientRow = await tx.patient.findUnique({
      where: { id: appointment.patientId },
      select: { id: true, mergedIntoPatientId: true },
    });
    if (patientRow?.mergedIntoPatientId) {
      throw conflict(
        "This patient record has been merged into a primary record. Open the target patient before charting.",
        "PATIENT_MERGED"
      );
    }

    const mergedSources = await tx.patient.findMany({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        mergedIntoPatientId: appointment.patientId,
      },
      select: { id: true, uhid: true },
    });
    const screeningPatientIds = [appointment.patientId, ...mergedSources.map((m) => m.id)];

    // Slice E / Phase 17.2: Screen active allergies & recent meds across target AND merged source records
    const activeAllergies = await tx.patientAllergy.findMany({
      where: {
        patientId: { in: screeningPatientIds },
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        status: "ACTIVE",
      },
      select: { id: true, substance: true, reaction: true, severity: true },
    });
    const recentCutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const priorMeds =
      input.prescriptions.length > 0
        ? await tx.prescriptionItem.findMany({
            where: {
              organizationId: tenant.organizationId,
              facilityId: tenant.facilityId,
              consultation: {
                patientId: { in: screeningPatientIds },
                createdAt: { gte: recentCutoff },
              },
            },
            orderBy: { consultation: { createdAt: "desc" } },
            select: { medicineName: true },
            take: 100,
          })
        : [];
    const safety = evaluateAllergyAndMedSafety(
      activeAllergies,
      input.prescriptions,
      priorMeds.map((m) => m.medicineName)
    );
    const allergyConflictAlerts = safety.alerts.filter((a) => a.kind === "ALLERGY_CONFLICT");
    const conflictDigest =
      allergyConflictAlerts.length > 0
        ? computeAllergyConflictDigest(input.prescriptions, allergyConflictAlerts, appointment.id)
        : null;
    const hasAckInput =
      allergyConflictAlerts.length > 0 &&
      Boolean(input.allergyConflictAck?.acknowledged) &&
      (input.allergyConflictAck?.reason.trim().length ?? 0) >= 5;

    if (safety.hasCriticalAllergyConflict && !hasAckInput) {
      throw conflict(
        "Prescription conflicts with recorded patient allergy. Explicit clinician acknowledgement and clinical justification are required.",
        "ALLERGY_CONFLICT_REQUIRES_ACK",
        {
          conflictDigest,
          conflicts: allergyConflictAlerts.map((c) => c.message),
          alerts: allergyConflictAlerts,
          disclaimer: safety.disclaimer,
        }
      );
    }

    if (
      safety.hasCriticalAllergyConflict &&
      hasAckInput &&
      conflictDigest &&
      input.allergyConflictAck?.conflictDigest !== conflictDigest
    ) {
      throw conflict(
        "The submitted allergy acknowledgement does not match the current prescription or active allergy profile. Please review the updated warning and acknowledge again.",
        "ALLERGY_ACK_STALE_OR_MISMATCH",
        {
          conflictDigest,
          conflicts: allergyConflictAlerts.map((c) => c.message),
          alerts: allergyConflictAlerts,
          disclaimer: safety.disclaimer,
        }
      );
    }

    const acked =
      safety.hasCriticalAllergyConflict &&
      hasAckInput &&
      Boolean(conflictDigest) &&
      input.allergyConflictAck?.conflictDigest === conflictDigest;

    const transitioned = await tx.appointment.updateMany({
      where: {
        id: appointment.id,
        status: { notIn: ["COMPLETED", "CANCELLED"] },
      },
      data: { status: "COMPLETED" },
    });

    if (transitioned.count !== 1) {
      throw conflict(
        "This consultation has already been completed and locked",
        "CONSULTATION_LOCKED"
      );
    }

    let consultation;
    try {
      consultation = await tx.consultation.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          appointmentId: appointment.id,
          patientId: appointment.patientId,
          doctorId: appointment.doctorId,
          authoredByUserId: verifiedActor.id,
          symptoms: input.symptoms,
          diagnosis: input.diagnosis,
          icd10Code: input.icd10Code?.trim() || null,
          notes: input.notes,
          advice: input.advice,
          signedAt: new Date(),
          allergyConflictAcked: acked,
          allergyConflictReason: acked ? input.allergyConflictAck!.reason.trim() : null,
          ...(safety.alerts.length > 0
            ? {
                allergyConflictDetails: {
                  ...(conflictDigest ? { conflictDigest } : {}),
                  alerts: safety.alerts,
                  disclaimer: safety.disclaimer,
                } as unknown as Prisma.InputJsonValue,
              }
            : {}),
          prescriptions: {
            create: input.prescriptions.map((p) => ({
              organizationId: tenant.organizationId,
              facilityId: tenant.facilityId,
              medicineName: p.medicineName,
              dosage: p.dosage,
              frequency: p.frequency,
              duration: p.duration,
              instructions: p.instructions ?? null,
            })),
          },
        },
        include: { prescriptions: true },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw conflict(
          "This consultation has already been completed and locked",
          "CONSULTATION_LOCKED"
        );
      }
      throw error;
    }

    let queueSyncedFromStatus: string | null = null;
    if (linkedToken && linkedToken.status !== "COMPLETED") {
      const queueSession = await tx.queueSession.findUniqueOrThrow({
        where: { id: linkedToken.queueSessionId },
        select: { id: true, currentTokenId: true, avgConsultSeconds: true },
      });
      queueSyncedFromStatus = linkedToken.status;
      await completeQueueTokenInTx(tx, {
        tenant,
        token: linkedToken,
        session: queueSession,
        actorUserId: verifiedActor.id,
        reason: "Consultation saved",
        metadata: {
          consultationId: consultation.id,
          syncedFromConsultation: true,
        },
      });
    }

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verifiedActor.id,
        action: acked ? "CONSULTATION_ALLERGY_ACKED" : "CONSULTATION_COMPLETED",
        entityType: "Consultation",
        entityId: consultation.id,
        details: {
          appointmentId: appointment.id,
          patientId: appointment.patientId,
          doctorId: appointment.doctorId,
          authoredByUserId: verifiedActor.id,
          allergyConflictAcked: acked,
          allergyAlertCount: allergyConflictAlerts.length,
          ...(conflictDigest ? { conflictDigest } : {}),
          ...(linkedToken && queueSyncedFromStatus
            ? { queueTokenId: linkedToken.id, queueSyncedFromStatus }
            : {}),
        },
      },
    });

    return consultation;
  });
}
