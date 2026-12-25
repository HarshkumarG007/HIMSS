import { randomUUID } from "node:crypto";
import { Prisma, type AdmissionStatus, type BedStatus, type BedType, type WardType } from "@/generated/prisma/client";
import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { lockBedForUpdate, lockBedNowait, lockPatientForShare } from "@/lib/db-locks";
import { computeBedTurnaroundUpdate } from "@/lib/emergency-ops";
import { conflict, forbidden, notFound, unprocessable } from "@/lib/errors";
import { getDefaultTaxRateBps } from "@/lib/rates";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import { normalizePagination } from "@/validators/common";
import { createBillInTx } from "./billing-service";

export async function listWardsWithBeds(
  actor: AuthenticatedUser,
  params?: { page?: number; limit?: number }
) {
  const verifiedActor = assertPermission(actor, "wards:read");
  const tenant = requireTenantContext(verifiedActor);
  const { limit, skip } = normalizePagination(params, 100);
  const isDoctor = verifiedActor.role === "DOCTOR";
  const doctorId = verifiedActor.doctorId ?? "__unlinked_doctor__";

  return withTenantRead(tenant, (tx) =>
    tx.ward.findMany({
    include: {
      beds: {
        orderBy: { bedNumber: "asc" },
        include: {
          admissions: {
            where: {
              status: "ADMITTED",
              ...(isDoctor ? { attendingDoctorId: doctorId } : {}),
            },
            take: 1,
            include: {
              patient: { select: { id: true, uhid: true, fullName: true } },
            },
          },
        },
      },
    },
    take: limit,
    skip,
    orderBy: { name: "asc" },
  })
  );
}

export async function createWard(
  input: {
    name: string;
    type: WardType;
    description?: string | null;
    dailyRatePaise: number;
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "wards:manage");
  const tenant = requireTenantContext(verifiedActor);
  return withTenantTransaction(tenant, (tx) =>
    tx.ward.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        name: input.name,
        type: input.type,
        description: input.description ?? null,
        dailyRatePaise: input.dailyRatePaise,
      },
    })
  );
}

export async function createBed(
  input: {
    wardId: string;
    roomNumber: string;
    bedNumber: string;
    type: BedType;
    dailyRatePaise: number;
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "wards:manage");
  const tenant = requireTenantContext(verifiedActor);
  return withTenantTransaction(tenant, async (tx) => {
    const ward = await tx.ward.findUnique({
      where: { id: input.wardId },
      select: { id: true },
    });
    if (!ward) {
      throw notFound("Selected ward not found");
    }

    return tx.bed.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        wardId: input.wardId,
        roomNumber: input.roomNumber,
        bedNumber: input.bedNumber,
        type: input.type,
        status: "AVAILABLE",
        dailyRatePaise: input.dailyRatePaise,
      },
    });
  });
}

export async function updateBedStatus(
  bedId: string,
  nextStatus: Exclude<BedStatus, "OCCUPIED">,
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "beds:status_manage");
  const tenant = requireTenantContext(verifiedActor);
  const actorUserId = verifiedActor.id;
  return withTenantTransaction(tenant, async (tx) => {
    await lockBedForUpdate(tx, bedId);

    const bed = await tx.bed.findUnique({
      where: { id: bedId },
      include: {
        admissions: {
          where: { status: "ADMITTED" },
          select: { id: true },
        },
      },
    });

    if (!bed) {
      throw notFound("Bed not found");
    }

    if (bed.status === "OCCUPIED" || bed.admissions.length > 0) {
      throw conflict(
        "Occupied bed is allocated to an active admission and can only be released upon patient discharge",
        "BED_OCCUPIED"
      );
    }

    const turnaround = computeBedTurnaroundUpdate(bed.status, nextStatus, {
      lastDirtyAt: bed.lastDirtyAt,
      cleaningStartedAt: bed.cleaningStartedAt,
    });

    const updated = await tx.bed.update({
      where: { id: bedId },
      data: {
        status: nextStatus,
        ...(turnaround.lastDirtyAt !== undefined ? { lastDirtyAt: turnaround.lastDirtyAt } : {}),
        ...(turnaround.cleaningStartedAt !== undefined ? { cleaningStartedAt: turnaround.cleaningStartedAt } : {}),
        ...(turnaround.lastCleanedAt !== undefined ? { lastCleanedAt: turnaround.lastCleanedAt } : {}),
        ...(turnaround.lastTurnaroundMinutes !== undefined ? { lastTurnaroundMinutes: turnaround.lastTurnaroundMinutes } : {}),
      },
    });

    if (actorUserId && bed.status !== nextStatus) {
      await tx.auditLog.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId,
          action: "BED_STATUS_CHANGED",
          entityType: "Bed",
          entityId: bedId,
          details: {
            bedNumber: bed.bedNumber,
            previousStatus: bed.status,
            newStatus: nextStatus,
            ...(turnaround.elapsedMinutesComputed !== null
              ? { elapsedTurnaroundMinutes: turnaround.elapsedMinutesComputed }
              : {}),
          },
        },
      });
    }

    return updated;
  });
}

export async function listAdmissions(
  params: {
    status?: AdmissionStatus;
    q?: string;
    page?: number;
    limit?: number;
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "admissions:read");
  const tenant = requireTenantContext(verifiedActor);
  const q = (params.q ?? "").trim();
  const isDoctor = verifiedActor.role === "DOCTOR";
  const doctorId = verifiedActor.doctorId ?? "__unlinked_doctor__";
  const { limit, skip } = normalizePagination(params, 100);

  return withTenantRead(tenant, (tx) =>
    tx.admission.findMany({
    where: {
      ...(params.status ? { status: params.status } : {}),
      ...(isDoctor ? { attendingDoctorId: doctorId } : {}),
      ...(q
        ? {
            OR: [
              { patient: { fullName: { contains: q, mode: "insensitive" } } },
              { patient: { uhid: { contains: q, mode: "insensitive" } } },
              { bed: { bedNumber: { contains: q, mode: "insensitive" } } },
              { department: { contains: q, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    include: {
      patient: {
        select: {
          id: true,
          uhid: true,
          fullName: true,
          ageYears: true,
          gender: true,
          ...(!isDoctor ? { phone: true } : {}),
        },
      },
      attendingDoctor: {
        select: { id: true, name: true, department: true, speciality: true },
      },
      bed: {
        include: { ward: { select: { id: true, name: true, type: true } } },
      },
      ...(!isDoctor
        ? {
            bill: {
              select: {
                id: true,
                billNumber: true,
                grandTotalPaise: true,
                amountPaidPaise: true,
                balancePaise: true,
                paymentStatus: true,
                _count: { select: { items: true } },
              },
            },
          }
        : {}),
      discharge: true,
    },
    take: limit,
    skip,
    orderBy: { admissionAt: "desc" },
  })
  );
}

export async function getAdmissionById(id: string, actor: AuthenticatedUser) {
  const verifiedActor = assertPermission(actor, "admissions:read");
  const tenant = requireTenantContext(verifiedActor);
  const isDoctor = verifiedActor.role === "DOCTOR";

  const admission = await withTenantRead(tenant, (tx) =>
    tx.admission.findUnique({
    where: { id },
    include: {
      patient: {
        select: {
          id: true,
          uhid: true,
          fullName: true,
          dateOfBirth: true,
          ageYears: true,
          gender: true,
          ...(!isDoctor
            ? {
                phone: true,
                address: true,
                emergencyContactName: true,
                emergencyContactPhone: true,
              }
            : {}),
        },
      },
      attendingDoctor: {
        select: { id: true, name: true, department: true, speciality: true },
      },
      bed: { include: { ward: true } },
      ...(!isDoctor
        ? {
            bill: {
              include: {
                items: { orderBy: { createdAt: "asc" } },
                payments: { orderBy: { paidAt: "desc" } },
              },
            },
          }
        : {}),
      discharge: {
        include: {
          dischargedBy: { select: { id: true, name: true, role: true } },
          overrideBy: { select: { id: true, name: true, role: true } },
        },
      },
    },
  })
  );

  if (!admission) {
    throw notFound("Admission record not found");
  }

  if (isDoctor && admission.attendingDoctorId !== (verifiedActor.doctorId ?? "__unlinked_doctor__")) {
    throw forbidden("Doctors may only view admissions assigned to them");
  }

  return admission;
}

export async function createAdmission(
  input: {
    patientId: string;
    attendingDoctorId: string;
    bedId: string;
    department: string;
    admissionAt?: string;
    reason: string;
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "admissions:write");
  const tenant = requireTenantContext(verifiedActor);
  const actorUserId = verifiedActor.id;
  const admissionAt = input.admissionAt ? new Date(input.admissionAt) : new Date();
  if (Number.isNaN(admissionAt.getTime())) {
    throw unprocessable("Invalid admission date/time");
  }
  if (admissionAt.getTime() > Date.now() + 5 * 60 * 1000) {
    throw unprocessable(
      "Admission date and time cannot be in the future",
      "FUTURE_ADMISSION_DATE"
    );
  }

  let bedNumberForError = input.bedId;
  try {
    return await withTenantTransaction(tenant, async (tx) => {
      await lockPatientForShare(tx, tenant, input.patientId);
      const patient = await tx.patient.findFirst({
        where: { id: input.patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
        select: { id: true, mergedIntoPatientId: true },
      });
      const doctor = await tx.doctor.findFirst({
        where: { id: input.attendingDoctorId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
        select: { id: true, active: true },
      });
      const precheckBed = await tx.bed.findFirst({
        where: { id: input.bedId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
        select: { id: true, status: true, bedNumber: true },
      });

      if (!patient) {
        throw notFound("Selected patient not found");
      }
      if (patient.mergedIntoPatientId) {
        throw conflict("Cannot admit a merged patient record", "PATIENT_MERGED");
      }
      if (!doctor) {
        throw notFound("Selected attending doctor not found");
      }
      if (!doctor.active) {
        throw unprocessable("Attending doctor profile is inactive");
      }
      if (!precheckBed) {
        throw notFound("Selected bed not found");
      }
      bedNumberForError = precheckBed.bedNumber;
      if (precheckBed.status !== "AVAILABLE") {
        throw conflict(
          `Bed ${precheckBed.bedNumber} is currently ${precheckBed.status} and cannot be allocated`,
          "BED_NOT_AVAILABLE"
        );
      }

      const acquired = await lockBedNowait(tx, input.bedId);
      if (!acquired) {
        throw conflict(
          `Bed ${precheckBed.bedNumber} is currently being allocated by another request; please retry`,
          "BED_NOT_AVAILABLE"
        );
      }

      const existingActiveAdmission = await tx.admission.findFirst({
        where: { patientId: input.patientId, status: "ADMITTED" },
        select: { id: true },
      });

      if (existingActiveAdmission) {
        throw conflict(
          "This patient already has an active IPD admission",
          "PATIENT_ALREADY_ADMITTED"
        );
      }

      // Atomic compare-and-set to guarantee mutual exclusion even under concurrent requests
      const locked = await tx.bed.updateMany({
        where: { id: input.bedId, status: "AVAILABLE" },
        data: { status: "OCCUPIED" },
      });

      if (locked.count === 0) {
        throw conflict(
          `Bed ${precheckBed.bedNumber} is no longer AVAILABLE and cannot be allocated`,
          "BED_NOT_AVAILABLE"
        );
      }

      const admissionId = `c${randomUUID().replace(/-/g, "").slice(0, 24)}`;
      const insertedAdmissions = await tx.$queryRaw<Array<{ id: string }>>`
        INSERT INTO "Admission" (
          "id",
          "organizationId",
          "facilityId",
          "patientId",
          "attendingDoctorId",
          "bedId",
          "department",
          "admissionAt",
          "reason",
          "status",
          "createdById",
          "createdAt",
          "updatedAt"
        )
        VALUES (
          ${admissionId},
          ${tenant.organizationId},
          ${tenant.facilityId},
          ${input.patientId},
          ${input.attendingDoctorId},
          ${input.bedId},
          ${input.department},
          ${admissionAt}::timestamp(3),
          ${input.reason},
          'ADMITTED'::"AdmissionStatus",
          ${actorUserId},
          NOW(),
          NOW()
        )
        ON CONFLICT DO NOTHING
        RETURNING "id"
      `;

      if (insertedAdmissions.length === 0) {
        const existingPatientAdm = await tx.admission.findFirst({
          where: { patientId: input.patientId, status: "ADMITTED" },
          select: { id: true },
        });
        if (existingPatientAdm) {
          throw conflict(
            "This patient already has an active IPD admission",
            "PATIENT_ALREADY_ADMITTED"
          );
        }
        throw conflict(
          `Bed ${precheckBed.bedNumber} is currently allocated and cannot be assigned`,
          "BED_NOT_AVAILABLE"
        );
      }

      const admission = await tx.admission.findUniqueOrThrow({
        where: { id: insertedAdmissions[0].id },
        include: {
          patient: { select: { id: true, uhid: true, fullName: true } },
          attendingDoctor: { select: { id: true, name: true, department: true } },
          bed: { include: { ward: true } },
        },
      });

      const bill = await createBillInTx(
        tx,
        {
          patientId: input.patientId,
          admissionId: admission.id,
          taxRateBps: getDefaultTaxRateBps(),
          items: [],
        },
        tenant
      );

      await tx.auditLog.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId,
          action: "ADMISSION_CREATED",
          entityType: "Admission",
          entityId: admission.id,
          details: {
            patientId: input.patientId,
            bedId: input.bedId,
            attendingDoctorId: input.attendingDoctorId,
          },
        },
      });

      return {
        ...admission,
        bill: {
          id: bill.id,
          billNumber: bill.billNumber,
          taxRateBps: bill.taxRateBps,
          grandTotalPaise: bill.grandTotalPaise,
          amountPaidPaise: bill.amountPaidPaise,
          balancePaise: bill.balancePaise,
          paymentStatus: bill.paymentStatus,
        },
      };
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2028"
    ) {
      throw conflict(
        `Bed ${bedNumberForError} is experiencing concurrent allocation contention; please retry`,
        "BED_NOT_AVAILABLE"
      );
    }
    throw error;
  }
}
