import { prisma, withTransaction } from "@/lib/prisma";
import { conflict, forbidden, notFound } from "@/lib/errors";
import { getIstYear } from "@/lib/ist";
import { formatUhid } from "@/lib/uhid";
import type { AuthenticatedUser } from "@/lib/rbac";
import type { Gender, UserRole } from "@prisma/client";

export function normalizeCanonicalPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith("0")) {
    return digits.slice(1);
  }
  return digits;
}

export function normalizeCanonicalName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

export async function listPatients(
  params: {
    q?: string;
    page?: number;
    limit?: number;
  },
  actor?: AuthenticatedUser
) {
  const q = (params.q ?? "").trim();
  const page = params.page ?? 1;
  const limit = params.limit ?? 20;
  const skip = (page - 1) * limit;

  const isDoctor = actor?.role === "DOCTOR";
  const doctorId = actor?.doctorId ?? "__unlinked_doctor__";

  const searchFilter = q
    ? {
        OR: [
          { uhid: { contains: q, mode: "insensitive" as const } },
          { fullName: { contains: q, mode: "insensitive" as const } },
          ...(!isDoctor
            ? [{ phone: { contains: q, mode: "insensitive" as const } }]
            : []),
        ],
      }
    : undefined;

  const doctorFilter = isDoctor
    ? {
        OR: [
          { appointments: { some: { doctorId } } },
          { consultations: { some: { doctorId } } },
          { admissions: { some: { attendingDoctorId: doctorId } } },
        ],
      }
    : undefined;

  const where =
    searchFilter && doctorFilter
      ? { AND: [searchFilter, doctorFilter] }
      : searchFilter ?? doctorFilter ?? {};

  const [patients, total] = await Promise.all([
    prisma.patient.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
      ...(isDoctor
        ? {
            select: {
              id: true,
              uhid: true,
              fullName: true,
              ageYears: true,
              gender: true,
              createdAt: true,
            },
          }
        : {}),
    }),
    prisma.patient.count({ where }),
  ]);

  return { patients, total, page, limit };
}

export async function createPatient(input: {
  fullName: string;
  dateOfBirth?: string | null;
  ageYears: number;
  gender: Gender;
  phone: string;
  address: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
}) {
  const normalizedTargetPhone = normalizeCanonicalPhone(input.phone);
  const normalizedTargetName = normalizeCanonicalName(input.fullName);
  const cleanName = input.fullName.trim().replace(/\s+/g, " ");

  return withTransaction(async (tx) => {
    const candidates = await tx.patient.findMany({
      where: {
        fullName: { equals: cleanName, mode: "insensitive" },
      },
      select: { id: true, fullName: true, phone: true, uhid: true },
    });

    const duplicate = candidates.find(
      (c) =>
        normalizeCanonicalName(c.fullName) === normalizedTargetName &&
        normalizeCanonicalPhone(c.phone) === normalizedTargetPhone
    );

    if (duplicate) {
      throw conflict(
        `A patient with matching name and phone already exists (${duplicate.uhid})`,
        "DUPLICATE_PATIENT"
      );
    }

    const year = getIstYear();
    const counter = await tx.uhidCounter.upsert({
      where: { year },
      update: { lastNumber: { increment: 1 } },
      create: { year, lastNumber: 1 },
    });

    const uhid = formatUhid(year, counter.lastNumber);

    return tx.patient.create({
      data: {
        uhid,
        fullName: input.fullName.trim(),
        dateOfBirth: input.dateOfBirth ? new Date(input.dateOfBirth) : null,
        ageYears: input.ageYears,
        gender: input.gender,
        phone: input.phone.trim(),
        address: input.address.trim(),
        emergencyContactName: input.emergencyContactName.trim(),
        emergencyContactPhone: input.emergencyContactPhone.trim(),
      },
    });
  });
}

export async function getPatientProfile(
  id: string,
  actorOrRole?: AuthenticatedUser | UserRole
) {
  const actorRole =
    typeof actorOrRole === "string" ? actorOrRole : actorOrRole?.role;
  const actorDoctorId =
    typeof actorOrRole === "object" && actorOrRole
      ? actorOrRole.doctorId ?? "__unlinked_doctor__"
      : undefined;

  const patient = await prisma.patient.findUnique({
    where: { id },
    include: {
      appointments: {
        include: {
          doctor: {
            select: { id: true, name: true, department: true, speciality: true },
          },
          consultation: {
            include: { prescriptions: true },
          },
        },
        orderBy: { scheduledAt: "desc" },
      },
      consultations: {
        include: {
          doctor: { select: { id: true, name: true, department: true } },
          prescriptions: true,
        },
        orderBy: { createdAt: "desc" },
      },
      admissions: {
        include: {
          attendingDoctor: {
            select: { id: true, name: true, department: true },
          },
          bed: {
            include: { ward: true },
          },
          discharge: true,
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
        },
        orderBy: { admissionAt: "desc" },
      },
      bills: {
        include: {
          items: true,
          payments: { orderBy: { paidAt: "desc" } },
        },
        orderBy: { createdAt: "desc" },
      },
    },
  });

  if (!patient) {
    throw notFound("Patient not found");
  }

  if (actorRole === "DOCTOR") {
    const hasCareRelation =
      patient.appointments.some((a) => a.doctor.id === actorDoctorId) ||
      patient.consultations.some((c) => c.doctor.id === actorDoctorId) ||
      patient.admissions.some((adm) => adm.attendingDoctor.id === actorDoctorId);

    if (!hasCareRelation) {
      throw forbidden(
        "Doctors may only access clinical records for patients assigned to their care"
      );
    }

    return {
      ...patient,
      phone: null,
      address: null,
      emergencyContactName: null,
      emergencyContactPhone: null,
      appointments: patient.appointments.filter(
        (a) => a.doctor.id === actorDoctorId
      ),
      consultations: patient.consultations.filter(
        (c) => c.doctor.id === actorDoctorId
      ),
      admissions: patient.admissions
        .filter((adm) => adm.attendingDoctor.id === actorDoctorId)
        .map((adm) => ({
          ...adm,
          bill: null,
        })),
      bills: [],
    };
  }

  if (actorRole === "RECEPTION") {
    return {
      ...patient,
      appointments: patient.appointments.map((appt) => ({
        ...appt,
        consultation: appt.consultation
          ? {
              id: appt.consultation.id,
              createdAt: appt.consultation.createdAt,
              redacted: true as const,
            }
          : null,
      })),
      consultations: patient.consultations.map((c) => ({
        id: c.id,
        appointmentId: c.appointmentId,
        createdAt: c.createdAt,
        doctor: c.doctor,
        redacted: true as const,
      })),
    };
  }

  return patient;
}

export async function updatePatient(
  id: string,
  input: Partial<{
    fullName: string;
    dateOfBirth: string | null;
    ageYears: number;
    gender: Gender;
    phone: string;
    address: string;
    emergencyContactName: string;
    emergencyContactPhone: string;
  }>
) {
  const existing = await prisma.patient.findUnique({
    where: { id },
    select: { id: true, fullName: true, phone: true },
  });
  if (!existing) {
    throw notFound("Patient not found");
  }

  if (input.fullName !== undefined || input.phone !== undefined) {
    const nextName = (input.fullName ?? existing.fullName).trim().replace(/\s+/g, " ");
    const nextPhone = (input.phone ?? existing.phone).trim();
    const normalizedName = normalizeCanonicalName(nextName);
    const normalizedPhone = normalizeCanonicalPhone(nextPhone);

    const candidates = await prisma.patient.findMany({
      where: {
        id: { not: id },
        fullName: { equals: nextName, mode: "insensitive" },
      },
      select: { id: true, fullName: true, phone: true, uhid: true },
    });

    const duplicate = candidates.find(
      (c) =>
        normalizeCanonicalName(c.fullName) === normalizedName &&
        normalizeCanonicalPhone(c.phone) === normalizedPhone
    );
    if (duplicate) {
      throw conflict(
        `A patient with matching name and phone already exists (${duplicate.uhid})`,
        "DUPLICATE_PATIENT"
      );
    }
  }

  return prisma.patient.update({
    where: { id },
    data: {
      ...(input.fullName !== undefined ? { fullName: input.fullName.trim() } : {}),
      ...(input.dateOfBirth !== undefined
        ? { dateOfBirth: input.dateOfBirth ? new Date(input.dateOfBirth) : null }
        : {}),
      ...(input.ageYears !== undefined ? { ageYears: input.ageYears } : {}),
      ...(input.gender !== undefined ? { gender: input.gender } : {}),
      ...(input.phone !== undefined ? { phone: input.phone.trim() } : {}),
      ...(input.address !== undefined ? { address: input.address.trim() } : {}),
      ...(input.emergencyContactName !== undefined
        ? { emergencyContactName: input.emergencyContactName.trim() }
        : {}),
      ...(input.emergencyContactPhone !== undefined
        ? { emergencyContactPhone: input.emergencyContactPhone.trim() }
        : {}),
    },
  });
}
