import { createPublicKey, randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { getIstDayRange } from "@/lib/ist";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { normalizePagination } from "@/validators/common";
import {
  buildAuditExportBundle,
  type AuditSigningConfig,
} from "@/lib/audit-export";
import type { AdmissionStatus, PaymentStatus } from "@/generated/prisma/client";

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

const MAX_UI_AUDIT_EXPORT_LIMIT = 10000;

function normalizePemEnv(raw?: string): string | undefined {
  const trimmed = raw?.trim();
  return trimmed ? trimmed.replace(/\\n/g, "\n") : undefined;
}

function resolveRuntimeAuditSigning(): {
  signing: AuditSigningConfig;
  publicKeyPem: string | null;
} {
  const privateKeyPem = normalizePemEnv(process.env.AUDIT_SIGNING_PRIVATE_KEY_PEM);
  if (privateKeyPem) {
    const explicitPublicKey = normalizePemEnv(
      process.env.AUDIT_SIGNING_PUBLIC_KEY_PEM
    );
    const publicKeyPem =
      explicitPublicKey ??
      createPublicKey(privateKeyPem)
        .export({ type: "spki", format: "pem" })
        .toString();
    return {
      signing: { mode: "ed25519", privateKeyPem, publicKeyPem },
      publicKeyPem,
    };
  }

  const hmacSecret = process.env.AUDIT_EXPORT_HMAC_KEY?.trim();
  if (hmacSecret) {
    return {
      signing: { mode: "hmac-sha256", secret: hmacSecret },
      publicKeyPem: null,
    };
  }

  return {
    signing: { mode: "unsigned" },
    publicKeyPem: null,
  };
}

export async function exportAuditLogsSnapshot(
  actor: AuthenticatedUser,
  params?: { limit?: number }
) {
  const verifiedActor = assertPermission(actor, "audit:read");
  const rawLimit = params?.limit;
  const limit =
    typeof rawLimit === "number" && Number.isFinite(rawLimit) && rawLimit >= 1
      ? Math.min(MAX_UI_AUDIT_EXPORT_LIMIT, Math.floor(rawLimit))
      : MAX_UI_AUDIT_EXPORT_LIMIT;

  const [totalRecords, records] = await Promise.all([
    prisma.auditLog.count(),
    prisma.auditLog.findMany({
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: limit,
      select: {
        id: true,
        actorUserId: true,
        action: true,
        entityType: true,
        entityId: true,
        details: true,
        createdAt: true,
      },
    }),
  ]);

  const exportId = `exp_${randomUUID()}`;
  const { signing, publicKeyPem } = resolveRuntimeAuditSigning();
  const bundle = buildAuditExportBundle(records, {
    exportId,
    sourceRole: "hims_app",
    signing,
  });

  await prisma.auditLog.create({
    data: {
      actorUserId: verifiedActor.id,
      action: "AUDIT_LOG_EXPORTED",
      entityType: "AuditLog",
      entityId: exportId,
      details: {
        exportedCount: bundle.manifest.metadata.recordCount,
        totalRecords,
        truncated: totalRecords > bundle.records.length,
        algorithm: bundle.manifest.signature.algorithm,
        lastRecordHash: bundle.manifest.integrity.lastRecordHash,
        recordsSha256: bundle.manifest.integrity.recordsSha256,
        manifestSha256: bundle.manifest.integrity.manifestSha256,
      },
    },
  });

  return {
    exportId,
    filePrefix: `audit-export-${exportId}`,
    jsonlContent: bundle.jsonlContent,
    manifest: bundle.manifest,
    publicKeyPem,
    keyCustody: {
      runtimeSigned: bundle.manifest.signature.algorithm !== "unsigned",
      algorithm: bundle.manifest.signature.algorithm,
      note:
        bundle.manifest.signature.algorithm === "ed25519"
          ? "Signed with server-configured Ed25519 private key. Verify offline with npm run audit:verify and public-key.pem."
          : bundle.manifest.signature.algorithm === "hmac-sha256"
            ? "Signed with server-configured HMAC-SHA256 secret. Verify offline with AUDIT_EXPORT_HMAC_KEY."
            : "Runtime connects as restricted hims_app without external signing private keys (Milestone 03 key separation). Snapshot is deterministically SHA-256 hash-chained; run npm run audit:verify -- --allow-unsigned or execute npm run audit:export outside Neon with an Ed25519 key.",
    },
    totalRecords,
    truncated: totalRecords > bundle.records.length,
  };
}
