import { Prisma, type AppointmentStatus } from "@/generated/prisma/client";
import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { getIstDayRange } from "@/lib/ist";
import { MAX_BOOKING_HORIZON_DAYS } from "@/validators/appointment";
import { conflict, forbidden, notFound, unprocessable } from "@/lib/errors";
import { assertPermission, isClinicalTextRedactedRole, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import { normalizePagination } from "@/validators/common";
import {
  lockAppointmentForUpdate,
  lockPatientForShare,
  lockQueueSessionForUpdate,
  lockQueueTokenForUpdate,
  lockSlotInstanceForUpdate,
} from "@/lib/db-locks";
import { cancelQueueTokenInTx } from "./queue-service";

const ALLOWED_TRANSITIONS: Record<AppointmentStatus, AppointmentStatus[]> = {
  BOOKED: ["CONFIRMED", "CHECKED_IN", "CANCELLED"],
  CONFIRMED: ["CHECKED_IN", "CANCELLED"],
  CHECKED_IN: ["CANCELLED"],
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
    page?: number;
    limit?: number;
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "appointments:read");
  const tenant = requireTenantContext(verifiedActor);
  const { limit, skip } = normalizePagination(params, 100);
  let dayRange: { gte: Date; lte: Date } | undefined;
  if (params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date.trim())) {
    dayRange = getIstDayRange(params.date.trim());
  }

  const isDoctor = verifiedActor.role === "DOCTOR";
  const scopedDoctorId = isDoctor
    ? verifiedActor.doctorId ?? "__unlinked_doctor__"
    : params.doctorId;

  const appointments = await withTenantRead(tenant, (tx) =>
    tx.appointment.findMany({
      where: {
        ...(params.status ? { status: params.status } : {}),
        ...(scopedDoctorId ? { doctorId: scopedDoctorId } : {}),
        ...(params.patientId ? { patientId: params.patientId } : {}),
        ...(dayRange ? { scheduledAt: dayRange } : {}),
      },
      include: {
        patient: {
          select: {
            id: true,
            uhid: true,
            fullName: true,
            ...(!isDoctor ? { phone: true } : {}),
          },
        },
        doctor: { select: { id: true, name: true, department: true, speciality: true } },
        consultation: { select: { id: true, diagnosis: true, createdAt: true } },
      },
      take: limit,
      skip,
      orderBy: { scheduledAt: "desc" },
    })
  );

  if (isClinicalTextRedactedRole(verifiedActor.role)) {
    return appointments.map((a) => ({
      ...a,
      consultation: a.consultation
        ? { id: a.consultation.id, createdAt: a.consultation.createdAt, redacted: true as const }
        : null,
    }));
  }

  return appointments;
}

export async function createAppointment(
  input: {
    patientId: string;
    doctorId: string;
    department: string;
    scheduledAt: string;
    reason: string;
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "appointments:write");
  const tenant = requireTenantContext(verifiedActor);
  const actorUserId = verifiedActor.id;
  const slot = normalizeSlotTimestamp(input.scheduledAt);
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
  if (slot < oneHourAgo) {
    throw unprocessable(
      "Appointment date and time cannot be more than 1 hour in the past",
      "PAST_APPOINTMENT_DATE"
    );
  }
  const maxHorizon = new Date(
    Date.now() + MAX_BOOKING_HORIZON_DAYS * 24 * 60 * 60 * 1000
  );
  if (slot > maxHorizon) {
    throw unprocessable(
      `Appointment date and time cannot be more than ${MAX_BOOKING_HORIZON_DAYS} days in the future`,
      "TOO_FAR_FUTURE_APPOINTMENT"
    );
  }

  return withTenantTransaction(tenant, async (tx) => {
    await lockPatientForShare(tx, tenant, input.patientId);
    const patient = await tx.patient.findFirst({
      where: { id: input.patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true, mergedIntoPatientId: true },
    });
    const doctor = await tx.doctor.findFirst({
      where: { id: input.doctorId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true, active: true, department: true },
    });

    if (!patient) {
      throw notFound("Selected patient not found");
    }
    if (patient.mergedIntoPatientId) {
      throw conflict("Cannot book appointment on a merged patient record", "PATIENT_MERGED");
    }
    if (!doctor) {
      throw notFound("Selected doctor not found");
    }
    if (!doctor.active) {
      throw unprocessable("Cannot book appointment with an inactive doctor");
    }

    const existingSlot = await tx.appointment.findFirst({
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

    try {
      return await tx.appointment.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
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
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw conflict(
          "This doctor already has an active appointment booked for the selected date and time slot",
          "SLOT_ALREADY_BOOKED"
        );
      }
      throw error;
    }
  });
}

export async function getAppointmentById(id: string, actor: AuthenticatedUser) {
  const verifiedActor = assertPermission(actor, "appointments:read");
  const tenant = requireTenantContext(verifiedActor);
  const appointment = await withTenantRead(tenant, (tx) =>
    tx.appointment.findUnique({
      where: { id },
      include: {
        patient: {
          select: {
            id: true,
            uhid: true,
            fullName: true,
            ageYears: true,
            gender: true,
            ...(verifiedActor.role !== "DOCTOR" ? { phone: true } : {}),
          },
        },
        doctor: {
          select: {
            id: true,
            name: true,
            department: true,
            speciality: true,
            availability: true,
            consultationFeePaise: true,
            active: true,
          },
        },
        consultation: { include: { prescriptions: true } },
      },
    })
  );

  if (!appointment) {
    throw notFound("Appointment not found");
  }

  if (verifiedActor.role === "DOCTOR" && appointment.doctorId !== verifiedActor.doctorId) {
    throw forbidden("Doctors may only view their own assigned appointments");
  }

  if (isClinicalTextRedactedRole(verifiedActor.role)) {
    return {
      ...appointment,
      consultation: appointment.consultation
        ? {
            id: appointment.consultation.id,
            createdAt: appointment.consultation.createdAt,
            redacted: true as const,
          }
        : null,
    };
  }

  return appointment;
}

export async function updateAppointmentStatus(
  id: string,
  nextStatus: AppointmentStatus,
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "appointments:status_own");
  const tenant = requireTenantContext(verifiedActor);
  return withTenantTransaction(tenant, async (tx) => {
    // Peek optional QueueToken so canonical lock order holds on cancellation/status updates:
    // SlotInstance (when cancelling) -> QueueSession -> Appointment -> QueueToken
    const qtRef = await tx.queueToken.findFirst({
      where: {
        appointmentId: id,
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
      },
      select: { id: true, slotId: true, queueSessionId: true },
    });
    if (qtRef) {
      if (nextStatus === "CANCELLED") {
        await lockSlotInstanceForUpdate(tx, qtRef.slotId);
      }
      await lockQueueSessionForUpdate(tx, qtRef.queueSessionId);
      await lockAppointmentForUpdate(tx, id);
      await lockQueueTokenForUpdate(tx, qtRef.id);
    } else {
      await lockAppointmentForUpdate(tx, id);
    }

    const appointment = await tx.appointment.findUnique({
      where: { id },
      select: { id: true, status: true, doctorId: true, patientId: true },
    });

    if (!appointment) {
      throw notFound("Appointment not found");
    }

    if (verifiedActor.role === "DOCTOR" && appointment.doctorId !== verifiedActor.doctorId) {
      throw forbidden("Doctors may only update their own assigned appointments");
    }

    if (appointment.status === nextStatus) {
      return tx.appointment.findUniqueOrThrow({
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

    let syncedQueueTokenId: string | null = null;
    let releasedCapacity = false;
    if (nextStatus === "CANCELLED" && qtRef) {
      const linkedToken = await tx.queueToken.findUnique({
        where: { id: qtRef.id },
        select: {
          id: true,
          slotId: true,
          queueSessionId: true,
          status: true,
          effectiveQuotaBucket: true,
          releasedAt: true,
        },
      });
      if (linkedToken) {
        if (linkedToken.status === "COMPLETED") {
          throw conflict(
            "Cannot cancel an appointment whose queue token is already completed",
            "INVALID_STATUS_TRANSITION"
          );
        }
        if (linkedToken.status !== "CANCELLED" && linkedToken.status !== "NO_SHOW") {
          const queueSession = await tx.queueSession.findUniqueOrThrow({
            where: { id: linkedToken.queueSessionId },
            select: { id: true, currentTokenId: true },
          });
          const cancelled = await cancelQueueTokenInTx(tx, {
            tenant,
            token: linkedToken,
            session: queueSession,
            targetStatus: "CANCELLED",
            actorUserId: verifiedActor.id,
            reason: "Appointment cancelled",
            metadata: { syncedFromAppointment: true, appointmentId: id },
          });
          syncedQueueTokenId = linkedToken.id;
          releasedCapacity = cancelled.releasedCapacity;
        }
      }
    }

    const updated = await tx.appointment.update({
      where: { id },
      data: { status: nextStatus },
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        doctor: { select: { id: true, name: true, department: true } },
      },
    });

    if (nextStatus === "CANCELLED") {
      await tx.auditLog.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId: verifiedActor.id,
          action: "APPOINTMENT_CANCELLED",
          entityType: "Appointment",
          entityId: id,
          details: {
            patientId: appointment.patientId,
            previousStatus: appointment.status,
            ...(syncedQueueTokenId ? { queueTokenId: syncedQueueTokenId, releasedCapacity } : {}),
          },
        },
      });
    }

    return updated;
  });
}
