import { prisma, withTransaction } from "@/lib/prisma";
import { conflict, forbidden, notFound } from "@/lib/errors";
import type { AuthenticatedUser } from "@/lib/rbac";

export async function listConsultations(actor: AuthenticatedUser) {
  const doctorScope =
    actor.role === "DOCTOR"
      ? { doctorId: actor.doctorId ?? "__unlinked_doctor__" }
      : {};

  return prisma.consultation.findMany({
    where: doctorScope,
    include: {
      patient: { select: { id: true, uhid: true, fullName: true, ageYears: true, gender: true } },
      doctor: { select: { id: true, name: true, department: true } },
      appointment: { select: { id: true, scheduledAt: true, status: true, reason: true } },
      prescriptions: true,
    },
    take: 100,
    orderBy: { createdAt: "desc" },
  });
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
  return withTransaction(async (tx) => {
    const appointment = await tx.appointment.findUnique({
      where: { id: input.appointmentId },
      include: { consultation: { select: { id: true } } },
    });

    if (!appointment) {
      throw notFound("Appointment not found");
    }

    if (actor.role === "DOCTOR" && appointment.doctorId !== actor.doctorId) {
      throw forbidden("Doctors may only record consultations for their own appointments");
    }

    if (appointment.status === "CANCELLED") {
      throw conflict("Cannot record consultation for a cancelled appointment");
    }

    if (appointment.status === "COMPLETED") {
      throw conflict(
        "This consultation has already been completed and locked",
        "CONSULTATION_LOCKED"
      );
    }

    const consultation = appointment.consultation
      ? await tx.consultation.update({
          where: { id: appointment.consultation.id },
          data: {
            symptoms: input.symptoms,
            diagnosis: input.diagnosis,
            notes: input.notes,
            advice: input.advice,
            prescriptions: {
              deleteMany: {},
              create: input.prescriptions.map((p) => ({
                medicineName: p.medicineName,
                dosage: p.dosage,
                frequency: p.frequency,
                duration: p.duration,
                instructions: p.instructions ?? null,
              })),
            },
          },
          include: { prescriptions: true },
        })
      : await tx.consultation.create({
          data: {
            appointmentId: appointment.id,
            patientId: appointment.patientId,
            doctorId: appointment.doctorId,
            symptoms: input.symptoms,
            diagnosis: input.diagnosis,
            notes: input.notes,
            advice: input.advice,
            prescriptions: {
              create: input.prescriptions.map((p) => ({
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

    await tx.appointment.update({
      where: { id: appointment.id },
      data: { status: "COMPLETED" },
    });

    await tx.auditLog.create({
      data: {
        actorUserId: actor.id,
        action: "CONSULTATION_COMPLETED",
        entityType: "Consultation",
        entityId: consultation.id,
        details: {
          appointmentId: appointment.id,
          patientId: appointment.patientId,
          doctorId: appointment.doctorId,
        },
      },
    });

    return consultation;
  });
}
