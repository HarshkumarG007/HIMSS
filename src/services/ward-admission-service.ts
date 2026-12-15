import { prisma, withTransaction } from "@/lib/prisma";
import { conflict, notFound, unprocessable } from "@/lib/errors";
import type { AdmissionStatus, BedStatus, BedType, WardType } from "@prisma/client";

export async function listWardsWithBeds() {
  return prisma.ward.findMany({
    include: {
      beds: {
        orderBy: { bedNumber: "asc" },
        include: {
          admissions: {
            where: { status: "ADMITTED" },
            take: 1,
            include: {
              patient: { select: { id: true, uhid: true, fullName: true } },
            },
          },
        },
      },
    },
    orderBy: { name: "asc" },
  });
}

export async function createWard(input: {
  name: string;
  type: WardType;
  description?: string | null;
  dailyRatePaise: number;
}) {
  return prisma.ward.create({
    data: {
      name: input.name,
      type: input.type,
      description: input.description ?? null,
      dailyRatePaise: input.dailyRatePaise,
    },
  });
}

export async function createBed(input: {
  wardId: string;
  roomNumber: string;
  bedNumber: string;
  type: BedType;
  dailyRatePaise: number;
}) {
  const ward = await prisma.ward.findUnique({
    where: { id: input.wardId },
    select: { id: true },
  });
  if (!ward) {
    throw notFound("Selected ward not found");
  }

  return prisma.bed.create({
    data: {
      wardId: input.wardId,
      roomNumber: input.roomNumber,
      bedNumber: input.bedNumber,
      type: input.type,
      status: "AVAILABLE",
      dailyRatePaise: input.dailyRatePaise,
    },
  });
}

export async function updateBedStatus(
  bedId: string,
  nextStatus: Exclude<BedStatus, "OCCUPIED">
) {
  return withTransaction(async (tx) => {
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

    return tx.bed.update({
      where: { id: bedId },
      data: { status: nextStatus },
    });
  });
}

export async function listAdmissions(params: {
  status?: AdmissionStatus;
  q?: string;
}) {
  const q = (params.q ?? "").trim();

  return prisma.admission.findMany({
    where: {
      ...(params.status ? { status: params.status } : {}),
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
        select: { id: true, uhid: true, fullName: true, phone: true, ageYears: true, gender: true },
      },
      attendingDoctor: {
        select: { id: true, name: true, department: true, speciality: true },
      },
      bed: {
        include: { ward: { select: { id: true, name: true, type: true } } },
      },
      bill: {
        select: {
          id: true,
          billNumber: true,
          grandTotalPaise: true,
          amountPaidPaise: true,
          balancePaise: true,
          paymentStatus: true,
        },
      },
      discharge: true,
    },
    orderBy: { admissionAt: "desc" },
  });
}

export async function getAdmissionById(id: string) {
  const admission = await prisma.admission.findUnique({
    where: { id },
    include: {
      patient: true,
      attendingDoctor: true,
      bed: { include: { ward: true } },
      bill: {
        include: {
          items: { orderBy: { createdAt: "asc" } },
          payments: { orderBy: { paidAt: "desc" } },
        },
      },
      discharge: {
        include: {
          dischargedBy: { select: { id: true, name: true, role: true } },
          overrideBy: { select: { id: true, name: true, role: true } },
        },
      },
    },
  });

  if (!admission) {
    throw notFound("Admission record not found");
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
  actorUserId: string
) {
  const admissionAt = input.admissionAt ? new Date(input.admissionAt) : new Date();
  if (Number.isNaN(admissionAt.getTime())) {
    throw unprocessable("Invalid admission date/time");
  }

  const [patient, doctor] = await Promise.all([
    prisma.patient.findUnique({ where: { id: input.patientId }, select: { id: true } }),
    prisma.doctor.findUnique({
      where: { id: input.attendingDoctorId },
      select: { id: true, active: true },
    }),
  ]);

  if (!patient) {
    throw notFound("Selected patient not found");
  }
  if (!doctor) {
    throw notFound("Selected attending doctor not found");
  }
  if (!doctor.active) {
    throw unprocessable("Attending doctor profile is inactive");
  }

  return withTransaction(async (tx) => {
    const [existingActiveAdmission, bed] = await Promise.all([
      tx.admission.findFirst({
        where: { patientId: input.patientId, status: "ADMITTED" },
        select: { id: true },
      }),
      tx.bed.findUnique({
        where: { id: input.bedId },
        select: { id: true, status: true, bedNumber: true },
      }),
    ]);

    if (existingActiveAdmission) {
      throw conflict(
        "This patient already has an active IPD admission",
        "PATIENT_ALREADY_ADMITTED"
      );
    }
    if (!bed) {
      throw notFound("Selected bed not found");
    }

    // Atomic compare-and-set to guarantee mutual exclusion even under concurrent requests
    const locked = await tx.bed.updateMany({
      where: { id: input.bedId, status: "AVAILABLE" },
      data: { status: "OCCUPIED" },
    });

    if (locked.count === 0) {
      throw conflict(
        `Bed ${bed.bedNumber} is currently ${bed.status} and cannot be allocated`,
        "BED_NOT_AVAILABLE"
      );
    }

    return tx.admission.create({
      data: {
        patientId: input.patientId,
        attendingDoctorId: input.attendingDoctorId,
        bedId: input.bedId,
        department: input.department,
        admissionAt,
        reason: input.reason,
        status: "ADMITTED",
        createdById: actorUserId,
      },
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        attendingDoctor: { select: { id: true, name: true, department: true } },
        bed: { include: { ward: true } },
      },
    });
  });
}
