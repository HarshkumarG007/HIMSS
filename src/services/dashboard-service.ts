import { prisma } from "@/lib/prisma";
import { getIstDayRange } from "@/lib/ist";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { normalizePagination } from "@/validators/common";
import type { AdmissionStatus, PaymentStatus } from "@prisma/client";

export async function getDashboardSummary(actor: AuthenticatedUser) {
  const verifiedActor = assertPermission(actor, "dashboard:read");
  const { gte: startOfDay, lte: endOfDay } = getIstDayRange();
  const isDoctor = verifiedActor.role === "DOCTOR";
  const doctorId = verifiedActor.doctorId ?? "__unlinked_doctor__";

  const doctorAppointmentScope = isDoctor ? { doctorId } : {};
  const doctorAdmissionScope = isDoctor ? { attendingDoctorId: doctorId } : {};
  const doctorPatientScope = isDoctor
    ? {
        OR: [
          { appointments: { some: { doctorId } } },
          { consultations: { some: { doctorId } } },
          { admissions: { some: { attendingDoctorId: doctorId } } },
        ],
      }
    : {};

  const [
    totalPatients,
    todaysAppointments,
    bedGroups,
    activeAdmissions,
    pendingBillsAgg,
    recentAppointments,
    activeInpatients,
  ] = await Promise.all([
    prisma.patient.count({ where: doctorPatientScope }),
    prisma.appointment.count({
      where: {
        ...doctorAppointmentScope,
        scheduledAt: { gte: startOfDay, lte: endOfDay },
        status: { not: "CANCELLED" },
      },
    }),
    prisma.bed.groupBy({
      by: ["status"],
      _count: { _all: true },
    }),
    prisma.admission.count({
      where: { status: "ADMITTED", ...doctorAdmissionScope },
    }),
    isDoctor
      ? Promise.resolve(null)
      : prisma.bill.aggregate({
          where: { balancePaise: { gt: 0 } },
          _sum: { balancePaise: true },
          _count: { _all: true },
        }),
    prisma.appointment.findMany({
      where: doctorAppointmentScope,
      take: 6,
      orderBy: { scheduledAt: "desc" },
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        doctor: { select: { id: true, name: true, department: true } },
      },
    }),
    prisma.admission.findMany({
      where: { status: "ADMITTED", ...doctorAdmissionScope },
      take: 6,
      orderBy: { admissionAt: "desc" },
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        attendingDoctor: { select: { id: true, name: true } },
        bed: { include: { ward: { select: { name: true } } } },
        ...(!isDoctor
          ? {
              bill: {
                select: {
                  id: true,
                  billNumber: true,
                  balancePaise: true,
                  paymentStatus: true,
                },
              },
            }
          : {}),
      },
    }),
  ]);

  const bedCounts = {
    AVAILABLE: 0,
    OCCUPIED: 0,
    CLEANING: 0,
    MAINTENANCE: 0,
  };
  for (const row of bedGroups) {
    bedCounts[row.status] = row._count._all;
  }

  return {
    kpis: {
      totalPatients,
      todaysAppointments,
      occupiedBeds: bedCounts.OCCUPIED,
      availableBeds: bedCounts.AVAILABLE,
      cleaningBeds: bedCounts.CLEANING,
      maintenanceBeds: bedCounts.MAINTENANCE,
      totalBeds:
        bedCounts.AVAILABLE +
        bedCounts.OCCUPIED +
        bedCounts.CLEANING +
        bedCounts.MAINTENANCE,
      activeAdmissions,
      pendingDuesPaise: pendingBillsAgg ? (pendingBillsAgg._sum.balancePaise ?? 0) : null,
      pendingBillsCount: pendingBillsAgg ? pendingBillsAgg._count._all : null,
    },
    recentAppointments,
    activeInpatients,
  };
}

export async function getOperationsReport(
  params: {
    q?: string;
    admissionStatus?: AdmissionStatus;
    paymentStatus?: PaymentStatus;
    page?: number;
    limit?: number;
  },
  actor: AuthenticatedUser
) {
  assertPermission(actor, "reports:read");
  const q = (params.q ?? "").trim();
  const { limit, skip } = normalizePagination(params, 100);

  return prisma.admission.findMany({
    where: {
      ...(params.admissionStatus ? { status: params.admissionStatus } : {}),
      ...(params.paymentStatus
        ? { bill: { paymentStatus: params.paymentStatus } }
        : {}),
      ...(q
        ? {
            OR: [
              { patient: { fullName: { contains: q, mode: "insensitive" } } },
              { patient: { uhid: { contains: q, mode: "insensitive" } } },
              { attendingDoctor: { name: { contains: q, mode: "insensitive" } } },
              { bed: { bedNumber: { contains: q, mode: "insensitive" } } },
              { bill: { billNumber: { contains: q, mode: "insensitive" } } },
            ],
          }
        : {}),
    },
    include: {
      patient: { select: { id: true, uhid: true, fullName: true, phone: true } },
      attendingDoctor: { select: { id: true, name: true, department: true } },
      bed: { include: { ward: { select: { name: true } } } },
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
      discharge: {
        select: {
          id: true,
          dischargeAt: true,
          adminOverrideUsed: true,
        },
      },
    },
    take: limit,
    skip,
    orderBy: { admissionAt: "desc" },
  });
}

export async function listAuditLogs(
  actor: AuthenticatedUser,
  params?: { page?: number; limit?: number }
) {
  assertPermission(actor, "audit:read");
  const { limit, skip } = normalizePagination(params, 100);
  return prisma.auditLog.findMany({
    take: limit,
    skip,
    orderBy: { createdAt: "desc" },
    include: {
      actor: { select: { id: true, name: true, email: true, role: true } },
    },
  });
}
