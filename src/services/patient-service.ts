import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { lockPatientForUpdate, lockPatientIdentity } from "@/lib/db-locks";
import { badRequest, conflict, forbidden, notFound } from "@/lib/errors";
import { getIstYear } from "@/lib/ist";
import {
  normalizeCanonicalName,
  normalizeCanonicalPhone,
} from "@/lib/patient-identity";
import { formatUhid, nextUhidSequence } from "@/lib/uhid";
import { assertPermission, isClinicalTextRedactedRole, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import { normalizePagination } from "@/validators/common";
import type { Gender } from "@/generated/prisma/client";

export { normalizeCanonicalName, normalizeCanonicalPhone };

export async function listPatients(
  params: {
    q?: string;
    page?: number;
    limit?: number;
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "patients:read");
  const tenant = requireTenantContext(verifiedActor);
  const q = (params.q ?? "").trim();
  const { page, limit, skip } = normalizePagination(params, 20);

  const isDoctor = verifiedActor.role === "DOCTOR";
  const doctorId = verifiedActor.doctorId ?? "__unlinked_doctor__";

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
          { appointments: { some: { doctorId, status: { not: "CANCELLED" as const } } } },
          { consultations: { some: { doctorId } } },
          { admissions: { some: { attendingDoctorId: doctorId } } },
        ],
      }
    : undefined;

  const where =
    searchFilter && doctorFilter
      ? { AND: [searchFilter, doctorFilter] }
      : searchFilter ?? doctorFilter ?? {};

  const [patients, total] = await withTenantRead(tenant, async (tx) => {
    const rows = await tx.patient.findMany({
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
    });
    const count = await tx.patient.count({ where });
    return [rows, count] as const;
  });

  return { patients, total, page, limit };
}

export async function createPatient(
  input: {
    fullName: string;
    dateOfBirth?: string | null;
    ageYears: number;
    gender: Gender;
    phone: string;
    address: string;
    emergencyContactName: string;
    emergencyContactPhone: string;
    confirmDuplicate?: boolean;
    duplicateReviewReason?: string | null;
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "patients:write");
  const tenant = requireTenantContext(verifiedActor);
  const actorUserId = verifiedActor.id;
  const canonicalPhone = normalizeCanonicalPhone(input.phone);
  const canonicalName = normalizeCanonicalName(input.fullName);
  const cleanName = input.fullName.normalize("NFKC").trim().replace(/\s+/g, " ");
  const reviewReason = input.duplicateReviewReason?.trim() || null;

  if (input.confirmDuplicate && (!reviewReason || reviewReason.length < 10)) {
    throw badRequest(
      "A manual duplicate review reason of at least 10 characters is required",
      { duplicateReviewReason: ["Provide at least 10 characters"] }
    );
  }

  return withTenantTransaction(tenant, async (tx) => {
    await lockPatientIdentity(tx, canonicalName, canonicalPhone, tenant);

    const candidates = await tx.patient.findMany({
      where: {
        OR: [
          { canonicalName, canonicalPhone },
          { fullName: { equals: cleanName, mode: "insensitive" } },
        ],
      },
      select: { id: true, fullName: true, phone: true, uhid: true },
    });

    const duplicate = candidates.find(
      (c) =>
        normalizeCanonicalName(c.fullName) === canonicalName &&
        normalizeCanonicalPhone(c.phone) === canonicalPhone
    );

    if (duplicate && !input.confirmDuplicate) {
      throw conflict(
        `A patient with matching name and phone already exists (${duplicate.uhid})`,
        "DUPLICATE_PATIENT",
        { duplicateUhid: [duplicate.uhid] }
      );
    }

    const year = getIstYear();
    const seqNum = await nextUhidSequence(tx, year);
    const uhid = formatUhid(year, seqNum);

    const patient = await tx.patient.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        uhid,
        fullName: cleanName,
        canonicalName,
        dateOfBirth: input.dateOfBirth ? new Date(input.dateOfBirth) : null,
        ageYears: input.ageYears,
        gender: input.gender,
        phone: input.phone.trim(),
        canonicalPhone,
        address: input.address.trim(),
        emergencyContactName: input.emergencyContactName.trim(),
        emergencyContactPhone: input.emergencyContactPhone.trim(),
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: actorUserId ?? null,
        action: duplicate ? "PATIENT_DUPLICATE_CONFIRMED" : "PATIENT_CREATED",
        entityType: "Patient",
        entityId: patient.id,
        details: {
          uhid: patient.uhid,
          ...(duplicate
            ? {
                matchedExistingUhid: duplicate.uhid,
                duplicateReviewReason: reviewReason,
              }
            : {}),
        },
      },
    });

    return patient;
  });
}

export async function getPatientProfile(
  id: string,
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "patients:read");
  const tenant = requireTenantContext(verifiedActor);
  const actorRole = verifiedActor.role;
  const actorDoctorId = verifiedActor.doctorId ?? "__unlinked_doctor__";

  return withTenantRead(tenant, async (tx) => {
  if (actorRole === "DOCTOR") {
    // Scope relations and omit billing/contact columns inside SQL so unrelated
    // clinical records and financial tables are never loaded from Postgres.
    const scopedPatient = await tx.patient.findUnique({
      where: { id },
      select: {
        id: true,
        uhid: true,
        fullName: true,
        dateOfBirth: true,
        ageYears: true,
        gender: true,
        createdAt: true,
        updatedAt: true,
        appointments: {
          where: { doctorId: actorDoctorId },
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
          where: { doctorId: actorDoctorId },
          include: {
            doctor: { select: { id: true, name: true, department: true } },
            prescriptions: true,
          },
          orderBy: { createdAt: "desc" },
        },
        admissions: {
          where: { attendingDoctorId: actorDoctorId },
          include: {
            attendingDoctor: {
              select: { id: true, name: true, department: true },
            },
            bed: {
              include: { ward: true },
            },
            discharge: true,
          },
          orderBy: { admissionAt: "desc" },
        },
      },
    });

    if (!scopedPatient) {
      throw notFound("Patient not found");
    }

    const hasCareRelation =
      scopedPatient.appointments.some(
        (a) => a.doctor.id === actorDoctorId && a.status !== "CANCELLED"
      ) ||
      scopedPatient.consultations.some((c) => c.doctor.id === actorDoctorId) ||
      scopedPatient.admissions.some((adm) => adm.attendingDoctor.id === actorDoctorId);

    if (!hasCareRelation) {
      throw forbidden(
        "Doctors may only access clinical records for patients assigned to their care"
      );
    }

    return {
      ...scopedPatient,
      phone: null,
      address: null,
      emergencyContactName: null,
      emergencyContactPhone: null,
      appointments: scopedPatient.appointments.filter(
        (a) => a.doctor.id === actorDoctorId
      ),
      consultations: scopedPatient.consultations.filter(
        (c) => c.doctor.id === actorDoctorId
      ),
      admissions: scopedPatient.admissions
        .filter((adm) => adm.attendingDoctor.id === actorDoctorId)
        .map((adm) => ({
          ...adm,
          bill: null,
        })),
      bills: [],
    };
  }

  if (isClinicalTextRedactedRole(actorRole)) {
    // Omit clinical consultation text and prescription rows inside SQL for non-clinical roles
    // (RECEPTION, BILLING_CLERK, LAB_TECH, PRIVACY_OFFICER).
    const receptionPatient = await tx.patient.findUnique({
      where: { id },
      include: {
        appointments: {
          include: {
            doctor: {
              select: { id: true, name: true, department: true, speciality: true },
            },
            consultation: {
              select: { id: true, createdAt: true },
            },
          },
          orderBy: { scheduledAt: "desc" },
        },
        consultations: {
          select: {
            id: true,
            appointmentId: true,
            createdAt: true,
            doctor: { select: { id: true, name: true, department: true } },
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

    if (!receptionPatient) {
      throw notFound("Patient not found");
    }

    return {
      ...receptionPatient,
      appointments: receptionPatient.appointments.map((appt) => ({
        ...appt,
        consultation: appt.consultation
          ? {
              id: appt.consultation.id,
              createdAt: appt.consultation.createdAt,
              redacted: true as const,
            }
          : null,
      })),
      consultations: receptionPatient.consultations.map((c) => ({
        id: c.id,
        appointmentId: c.appointmentId,
        createdAt: c.createdAt,
        doctor: c.doctor,
        redacted: true as const,
      })),
    };
  }

  const patient = await tx.patient.findUnique({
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

  return patient;
  });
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
    confirmDuplicate: boolean;
    duplicateReviewReason: string | null;
  }>,
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "patients:write");
  const tenant = requireTenantContext(verifiedActor);
  const actorUserId = verifiedActor.id;
  const reviewReason = input.duplicateReviewReason?.trim() || null;
  if (input.confirmDuplicate && (!reviewReason || reviewReason.length < 10)) {
    throw badRequest(
      "A manual duplicate review reason of at least 10 characters is required",
      { duplicateReviewReason: ["Provide at least 10 characters"] }
    );
  }

  return withTenantTransaction(tenant, async (tx) => {
    const needsIdentityLock = input.fullName !== undefined || input.phone !== undefined;
    let lockedCanonicalName: string | null = null;
    let lockedCanonicalPhone: string | null = null;

    // Enforce global lock order (E-M01): pg_advisory_xact_lock(patient_identity) -> Patient FOR UPDATE
    // matching `matchOrCreatePatientInTx` to eliminate 40P01 deadlocks.
    if (needsIdentityLock) {
      const preview = await tx.patient.findFirst({
        where: { id, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
        select: { id: true, fullName: true, phone: true, mergedIntoPatientId: true },
      });
      if (!preview) {
        throw notFound("Patient not found");
      }
      if (preview.mergedIntoPatientId) {
        throw conflict("Cannot modify demographics of a merged patient record", "PATIENT_MERGED");
      }
      const candidateName = (input.fullName ?? preview.fullName)
        .normalize("NFKC")
        .trim()
        .replace(/\s+/g, " ");
      const candidatePhone = (input.phone ?? preview.phone).trim();
      lockedCanonicalName = normalizeCanonicalName(candidateName);
      lockedCanonicalPhone = normalizeCanonicalPhone(candidatePhone);
      await lockPatientIdentity(tx, lockedCanonicalName, lockedCanonicalPhone, tenant);
    }

    await lockPatientForUpdate(tx, id);

    const existing = await tx.patient.findFirst({
      where: { id, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true, uhid: true, fullName: true, phone: true, mergedIntoPatientId: true },
    });
    if (!existing) {
      throw notFound("Patient not found");
    }
    if (existing.mergedIntoPatientId) {
      throw conflict("Cannot modify demographics of a merged patient record", "PATIENT_MERGED");
    }

    const nextName = (input.fullName ?? existing.fullName)
      .normalize("NFKC")
      .trim()
      .replace(/\s+/g, " ");
    const nextPhone = (input.phone ?? existing.phone).trim();
    const canonicalName = normalizeCanonicalName(nextName);
    const canonicalPhone = normalizeCanonicalPhone(nextPhone);

    let duplicateMatchedUhid: string | null = null;
    if (needsIdentityLock) {
      if (canonicalName !== lockedCanonicalName || canonicalPhone !== lockedCanonicalPhone) {
        throw conflict(
          "Patient record was updated concurrently; please retry",
          "CONCURRENT_PATIENT_UPDATE"
        );
      }

      const candidates = await tx.patient.findMany({
        where: {
          id: { not: id },
          OR: [
            { canonicalName, canonicalPhone },
            { fullName: { equals: nextName, mode: "insensitive" } },
          ],
        },
        select: { id: true, fullName: true, phone: true, uhid: true },
      });

      const duplicate = candidates.find(
        (c) =>
          normalizeCanonicalName(c.fullName) === canonicalName &&
          normalizeCanonicalPhone(c.phone) === canonicalPhone
      );

      if (duplicate) {
        if (!input.confirmDuplicate) {
          throw conflict(
            `A patient with matching name and phone already exists (${duplicate.uhid})`,
            "DUPLICATE_PATIENT",
            { duplicateUhid: [duplicate.uhid] }
          );
        }
        duplicateMatchedUhid = duplicate.uhid;
      }
    }

    const changedFields = Object.entries(input)
      .filter(
        ([k, v]) =>
          v !== undefined &&
          k !== "confirmDuplicate" &&
          k !== "duplicateReviewReason"
      )
      .map(([k]) => k);

    const updated = await tx.patient.update({
      where: { id },
      data: {
        ...(input.fullName !== undefined ? { fullName: nextName, canonicalName } : {}),
        ...(input.dateOfBirth !== undefined
          ? { dateOfBirth: input.dateOfBirth ? new Date(input.dateOfBirth) : null }
          : {}),
        ...(input.ageYears !== undefined ? { ageYears: input.ageYears } : {}),
        ...(input.gender !== undefined ? { gender: input.gender } : {}),
        ...(input.phone !== undefined ? { phone: nextPhone, canonicalPhone } : {}),
        ...(input.address !== undefined ? { address: input.address.trim() } : {}),
        ...(input.emergencyContactName !== undefined
          ? { emergencyContactName: input.emergencyContactName.trim() }
          : {}),
        ...(input.emergencyContactPhone !== undefined
          ? { emergencyContactPhone: input.emergencyContactPhone.trim() }
          : {}),
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: actorUserId ?? null,
        action: duplicateMatchedUhid
          ? "PATIENT_DUPLICATE_CONFIRMED"
          : "PATIENT_UPDATED",
        entityType: "Patient",
        entityId: updated.id,
        details: {
          uhid: updated.uhid,
          changedFields,
          ...(duplicateMatchedUhid
            ? {
                matchedExistingUhid: duplicateMatchedUhid,
                duplicateReviewReason: reviewReason,
              }
            : {}),
        },
      },
    });

    return updated;
  });
}
