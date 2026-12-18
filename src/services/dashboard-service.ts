import { createPublicKey, randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { badRequest } from "@/lib/errors";
import { getIstDayRange } from "@/lib/ist";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { normalizePagination } from "@/validators/common";
import {
  AUDIT_GENESIS_PREV_HASH,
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
    orderBy: [{ createdAt: "desc" }, { seq: "desc" }],
    select: {
      id: true,
      actorUserId: true,
      action: true,
      entityType: true,
      entityId: true,
      details: true,
      createdAt: true,
      actor: { select: { id: true, name: true, email: true, role: true } },
    },
  });
}

const DEFAULT_UI_AUDIT_EXPORT_LIMIT = 2000;
const MAX_UI_AUDIT_EXPORT_LIMIT = 3000;

const MAX_INT8_CURSOR = BigInt("9223372036854775807");

const auditExportCursorSchema = z
  .string()
  .trim()
  .regex(
    /^[1-9]\d{0,18}$/,
    "Invalid audit export cursor; expected positive 64-bit integer sequence"
  )
  .transform((val) => BigInt(val))
  .refine(
    (val) => val <= MAX_INT8_CURSOR,
    "Invalid audit export cursor; exceeds PostgreSQL INT8 range"
  );

function parseAuditExportCursor(rawCursor?: string): bigint | null {
  if (rawCursor === undefined) {
    return null;
  }
  const parsed = auditExportCursorSchema.safeParse(rawCursor);
  if (!parsed.success) {
    throw badRequest(
      parsed.error.issues[0]?.message ??
        "Invalid audit export cursor; expected positive integer sequence"
    );
  }
  return parsed.data;
}

async function approxAuditLogRowCount(fallbackCount: number): Promise<number> {
  if (typeof (prisma as { $queryRaw?: unknown }).$queryRaw !== "function") {
    return fallbackCount;
  }
  try {
    const rows = await prisma.$queryRaw<Array<{ est: bigint | number | null }>>`
      SELECT CASE
        WHEN c.reltuples < 0 THEN -1::bigint
        ELSE c.reltuples::bigint
      END AS est
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = 'AuditLog'
      LIMIT 1
    `;
    const raw = rows[0]?.est;
    const est = raw !== null && raw !== undefined ? Number(raw) : -1;
    return Number.isFinite(est) && est >= 0
      ? Math.max(est, fallbackCount)
      : fallbackCount;
  } catch {
    return fallbackCount;
  }
}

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
  params?: { limit?: number; cursor?: string }
) {
  const verifiedActor = assertPermission(actor, "audit:read");
  const rawLimit = params?.limit;
  const limit =
    typeof rawLimit === "number" && Number.isFinite(rawLimit) && rawLimit >= 1
      ? Math.min(MAX_UI_AUDIT_EXPORT_LIMIT, Math.floor(rawLimit))
      : DEFAULT_UI_AUDIT_EXPORT_LIMIT;
  const fromSeq = parseAuditExportCursor(params?.cursor);

  const [fetchedRows, prevCheckpoint] = await Promise.all([
    prisma.auditLog.findMany({
      where: fromSeq !== null ? { seq: { gt: fromSeq } } : {},
      orderBy: [{ seq: "asc" }],
      take: limit + 1,
      select: {
        id: true,
        seq: true,
        actorUserId: true,
        action: true,
        entityType: true,
        entityId: true,
        details: true,
        createdAt: true,
      },
    }),
    fromSeq !== null
      ? prisma.auditExport.findFirst({
          where: { lastSeq: fromSeq, status: "COMPLETE" },
          orderBy: { createdAt: "desc" },
          select: {
            lastRecordHash: true,
            startSeq: true,
            recordCount: true,
          },
        })
      : Promise.resolve(null),
  ]);

  const hasMore = fetchedRows.length > limit;
  const records = hasMore ? fetchedRows.slice(0, limit) : fetchedRows;
  const nextBoundaryRow = hasMore ? fetchedRows[limit] : null;
  const lastDbSeq =
    records.length > 0 && records[records.length - 1].seq !== undefined
      ? BigInt(records[records.length - 1].seq)
      : null;
  const nextCursor = hasMore && lastDbSeq !== null ? lastDbSeq.toString() : null;

  const chainStartAnchor =
    fromSeq !== null && prevCheckpoint?.lastRecordHash
      ? prevCheckpoint.lastRecordHash
      : AUDIT_GENESIS_PREV_HASH;
  const startSeq =
    fromSeq !== null && prevCheckpoint
      ? prevCheckpoint.startSeq + prevCheckpoint.recordCount
      : 0;

  let totalRecords: number;
  let totalRecordsExact: boolean;
  if (hasMore) {
    totalRecords = await prisma.auditLog.count();
    totalRecordsExact = true;
  } else if (fromSeq === null) {
    totalRecords = records.length;
    totalRecordsExact = true;
  } else {
    totalRecords = await approxAuditLogRowCount(startSeq + records.length);
    totalRecordsExact = false;
  }

  const exportId = `exp_${randomUUID()}`;
  const { signing, publicKeyPem } = resolveRuntimeAuditSigning();
  const bundle = buildAuditExportBundle(
    records.map((r, idx) => ({
      id: r.id,
      dbSeq: r.seq !== undefined ? BigInt(r.seq) : idx,
      actorUserId: r.actorUserId,
      action: r.action,
      entityType: r.entityType,
      entityId: r.entityId,
      details: r.details,
      createdAt: r.createdAt,
    })),
    {
      exportId,
      sourceRole: "hims_app",
      chainStartAnchor,
      predecessorLastRecordHash:
        fromSeq !== null ? (prevCheckpoint?.lastRecordHash ?? null) : null,
      nextExpectedDbSeq:
        nextBoundaryRow?.seq !== undefined ? String(nextBoundaryRow.seq) : null,
      totalRecords,
      totalRecordsExact,
      startSeq,
      ordering: "seq ASC",
      signing,
    }
  );

  try {
    await prisma.auditExport.create({
      data: {
        actorUserId: verifiedActor.id,
        mode: bundle.manifest.signature.algorithm,
        fromSeq,
        lastSeq: lastDbSeq,
        recordCount: bundle.records.length,
        totalRecords,
        truncated: hasMore,
        startSeq,
        lastRecordHash: bundle.manifest.integrity.lastRecordHash,
        status: "COMPLETE",
      },
    });
  } catch (err) {
    console.error(
      "[DB_SECURITY_ALERT]",
      JSON.stringify({
        category: "AUDIT_EXPORT_CHECKPOINT_FAILED",
        exportId,
        actorUserId: verifiedActor.id,
        timestamp: new Date().toISOString(),
      })
    );
    throw err;
  }

  return {
    exportId,
    filePrefix: `audit-export-${exportId}`,
    jsonlContent: bundle.jsonlContent,
    records: bundle.records,
    manifest: bundle.manifest,
    publicKeyPem,
    keyCustody: {
      runtimeSigned: bundle.manifest.signature.algorithm !== "unsigned",
      algorithm: bundle.manifest.signature.algorithm,
      note:
        bundle.manifest.signature.algorithm === "ed25519"
          ? "Signed with server-configured Ed25519 private key. Verify offline with npm run audit:verify -- --require-signature and public-key.pem."
          : bundle.manifest.signature.algorithm === "hmac-sha256"
            ? "Signed with server-configured HMAC-SHA256 secret. Verify offline with AUDIT_EXPORT_HMAC_KEY."
            : "Runtime connects as restricted hims_app without external signing private keys (Milestone 03 key separation). Snapshot is deterministically SHA-256 hash-chained (level: hash-chain-only); run npm run audit:verify -- --allow-unsigned or execute npm run audit:export outside Neon with an Ed25519 key.",
    },
    totalRecords,
    totalRecordsExact,
    truncated: hasMore,
    hasMore,
    nextCursor,
  };
}
