import { prisma } from "@/lib/prisma";
import { conflict, forbidden, notFound, unprocessable } from "@/lib/errors";
import type { AuthenticatedUser } from "@/lib/rbac";
import type { AppointmentStatus } from "@prisma/client";

const ALLOWED_TRANSITIONS: Record<AppointmentStatus, AppointmentStatus[]> = {
  BOOKED: ["CONFIRMED", "CHECKED_IN", "CANCELLED"],
  CONFIRMED: ["CHECKED_IN", "CANCELLED"],
  CHECKED_IN: ["COMPLETED", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
};

export function normalizeSlotTimestamp(rawDate: string): Date {
  const date = new Date(rawDate);
  if (Number.isNaN(date.getTime())) {
    throw unprocessable("Invalid appointment date/time");
  }
  date.setSeconds(0, 0);
  return date;
}

export async function listAppointments(
  params: {
    status?: AppointmentStatus;
    doctorId?: string;
    patientId?: string;
    date?: string;
  },
  actor: AuthenticatedUser
) {
  let dayRange: { gte: Date; lte: Date } | undefined;
  if (params.date) {
    const start = new Date(`${params.date}T00:00:00.000`);
    const end = new Date(`${params.date}T23:59:59.999`);
    if (!Number.isNaN(start.getTime())) {
      dayRange = { gte: start, lte: end };
    }
  }

  const scopedDoctorId =
    actor.role === "DOCTOR"
      ? actor.doctorId ?? "__unlinked_doctor__"
      : params.doctorId;

  return prisma.appointment.findMany({
    where: {
      ...(params.status ? { status: params.status } : {}),
      ...(scopedDoctorId ? { doctorId: scopedDoctorId } : {}),
      ...(params.patientId ? { patientId: params.patientId } : {}),
      ...(dayRange ? { scheduledAt: dayRange } : {}),
    },
    include: {
      patient: { select: { id: true, uhid: true, fullName: true, phone: true } },
      doctor: { select: { id: true, name: true, department: true, speciality: true } },
      consultation: { select: { id: true, diagnosis: true, createdAt: true } },
    },
    orderBy: { scheduledAt: "desc" },
  });
}

export async function createAppointment(
  input: {
    patientId: string;
    doctorId: string;
    department: string;
    scheduledAt: string;
    reason: string;
  },
  actorUserId: string
) {
  const slot = normalizeSlotTimestamp(input.scheduledAt);
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
  if (slot < oneHourAgo) {
    throw unprocessable(
      "Appointment date and time cannot be more than 1 hour in the past",
      "PAST_APPOINTMENT_DATE"
    );
  }

  const [patient, doctor] = await Promise.all([
    prisma.patient.findUnique({ where: { id: input.patientId }, select: { id: true } }),
    prisma.doctor.findUnique({
      where: { id: input.doctorId },
      select: { id: true, active: true, department: true },
    }),
  ]);

  if (!patient) {
    throw notFound("Selected patient not found");
  }
  if (!doctor) {
    throw notFound("Selected doctor not found");
  }
  if (!doctor.active) {
    throw unprocessable("Cannot book appointment with an inactive doctor");
  }

  const existingSlot = await prisma.appointment.findFirst({
    where: {
      doctorId: input.doctorId,
      scheduledAt: slot,
      status: { not: "CANCELLED" },
    },
    select: { id: true },
  });

  if (existingSlot) {
    throw conflict(
      "This doctor already has an active appointment booked for the selected date and time slot",
      "SLOT_ALREADY_BOOKED"
    );
  }

  return prisma.appointment.create({
    data: {
      patientId: input.patientId,
      doctorId: input.doctorId,
      department: input.department || doctor.department,
      scheduledAt: slot,
      reason: input.reason,
      status: "BOOKED",
      createdById: actorUserId,
    },
    include: {
      patient: { select: { id: true, uhid: true, fullName: true, phone: true } },
      doctor: { select: { id: true, name: true, department: true } },
    },
  });
}

export async function getAppointmentById(id: string, actor: AuthenticatedUser) {
  const appointment = await prisma.appointment.findUnique({
    where: { id },
    include: {
      patient: true,
      doctor: true,
      consultation: { include: { prescriptions: true } },
    },
  });

  if (!appointment) {
    throw notFound("Appointment not found");
  }

  if (actor.role === "DOCTOR" && appointment.doctorId !== actor.doctorId) {
    throw forbidden("Doctors may only view their own assigned appointments");
  }

  return appointment;
}

export async function updateAppointmentStatus(
  id: string,
  nextStatus: AppointmentStatus,
  actor: AuthenticatedUser
) {
  const appointment = await prisma.appointment.findUnique({
    where: { id },
    select: { id: true, status: true, doctorId: true },
  });

  if (!appointment) {
    throw notFound("Appointment not found");
  }

  if (actor.role === "DOCTOR" && appointment.doctorId !== actor.doctorId) {
    throw forbidden("Doctors may only update their own assigned appointments");
  }

  if (appointment.status === nextStatus) {
    return prisma.appointment.findUniqueOrThrow({
      where: { id },
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        doctor: { select: { id: true, name: true, department: true } },
      },
    });
  }

  const allowed = ALLOWED_TRANSITIONS[appointment.status];
  if (!allowed.includes(nextStatus)) {
    throw conflict(
      `Cannot transition appointment from ${appointment.status} to ${nextStatus}`,
      "INVALID_STATUS_TRANSITION"
    );
  }

  return prisma.appointment.update({
    where: { id },
    data: { status: nextStatus },
    include: {
      patient: { select: { id: true, uhid: true, fullName: true } },
      doctor: { select: { id: true, name: true, department: true } },
    },
  });
}
