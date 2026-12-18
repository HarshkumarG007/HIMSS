import { Prisma } from "@/generated/prisma/client";
import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { conflict, forbidden, notFound } from "@/lib/errors";
import { lockAppointmentForUpdate } from "@/lib/db-locks";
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
    notes: string;
    advice: string;
    prescriptions: Array<{
      medicineName: string;
      dosage: string;
      frequency: string;
      duration: string;
      instructions?: string | null;
    }>;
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
    await lockAppointmentForUpdate(tx, input.appointmentId);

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
          notes: input.notes,
          advice: input.advice,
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

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verifiedActor.id,
        action: "CONSULTATION_COMPLETED",
        entityType: "Consultation",
        entityId: consultation.id,
        details: {
          appointmentId: appointment.id,
          patientId: appointment.patientId,
          doctorId: appointment.doctorId,
          authoredByUserId: verifiedActor.id,
        },
      },
    });

    return consultation;
  });
}
