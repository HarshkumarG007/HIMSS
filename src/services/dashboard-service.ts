import { createPublicKey, randomUUID } from "node:crypto";
import { z } from "zod";
import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { badRequest } from "@/lib/errors";
import { getIstDayRange } from "@/lib/ist";
import {
  assertPermission,
  canViewFinancialSummary,
  type AuthenticatedUser,
} from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import { normalizePagination } from "@/validators/common";
import {
  AUDIT_GENESIS_PREV_HASH,
  buildAuditExportBundle,
  type AuditSigningConfig,
} from "@/lib/audit-export";
import type { AdmissionStatus, PaymentStatus } from "@/generated/prisma/client";

export async function getDashboardSummary(actor: AuthenticatedUser) {
  const verifiedActor = assertPermission(actor, "dashboard:read");
  const tenant = requireTenantContext(verifiedActor);
  const { gte: startOfDay, lte: endOfDay } = getIstDayRange();
  const isDoctor = verifiedActor.role === "DOCTOR";
  const isPrivacyOfficer = verifiedActor.role === "PRIVACY_OFFICER";
  const showFinancials = canViewFinancialSummary(verifiedActor.role);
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
  ] = await withTenantRead(tenant, async (tx) => {
    const tPatients = await tx.patient.count({ where: doctorPatientScope });
    const tAppts = await tx.appointment.count({
      where: {
        ...doctorAppointmentScope,
        scheduledAt: { gte: startOfDay, lte: endOfDay },
        status: { not: "CANCELLED" },
      },
    });
    const bGroups = await tx.bed.groupBy({
      by: ["status"],
      _count: { _all: true },
    });
    const actAdms = await tx.admission.count({
      where: { status: "ADMITTED", ...doctorAdmissionScope },
    });
    const pendAgg = !showFinancials
      ? null
      : await tx.bill.aggregate({
          where: { balancePaise: { gt: 0 } },
          _sum: { balancePaise: true },
          _count: { _all: true },
        });
    const recAppts = isPrivacyOfficer
      ? []
      : await tx.appointment.findMany({
      where: doctorAppointmentScope,
      take: 6,
      orderBy: { scheduledAt: "desc" },
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        doctor: { select: { id: true, name: true, department: true } },
      },
    });
    const actInp = isPrivacyOfficer
      ? []
      : await tx.admission.findMany({
      where: { status: "ADMITTED", ...doctorAdmissionScope },
      take: 6,
      orderBy: { admissionAt: "desc" },
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        attendingDoctor: { select: { id: true, name: true } },
        bed: { include: { ward: { select: { name: true } } } },
        ...(showFinancials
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
    });
    return [tPatients, tAppts, bGroups, actAdms, pendAgg, recAppts, actInp] as const;
  });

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
  const verifiedActor = assertPermission(actor, "reports:read");
  const tenant = requireTenantContext(verifiedActor);
  const q = (params.q ?? "").trim();
  const { limit, skip } = normalizePagination(params, 100);

  return withTenantRead(tenant, (tx) =>
    tx.admission.findMany({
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
  })
  );
}

export async function listAuditLogs(
  actor: AuthenticatedUser,
  params?: { page?: number; limit?: number }
) {
  const verifiedActor = assertPermission(actor, "audit:read");
  const tenant = requireTenantContext(verifiedActor);
  const { limit, skip } = normalizePagination(params, 100);
  return withTenantRead(tenant, (tx) =>
    tx.auditLog.findMany({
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
    })
  );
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
  const tenant = requireTenantContext(verifiedActor);
  const rawLimit = params?.limit;
  const limit =
    typeof rawLimit === "number" && Number.isFinite(rawLimit) && rawLimit >= 1
      ? Math.min(MAX_UI_AUDIT_EXPORT_LIMIT, Math.floor(rawLimit))
      : DEFAULT_UI_AUDIT_EXPORT_LIMIT;
  const fromSeq = parseAuditExportCursor(params?.cursor);

  return withTenantTransaction(tenant, async (tx) => {
    const fetchedRows = await tx.auditLog.findMany({
      where: fromSeq !== null ? { seq: { gt: fromSeq } } : {},
      orderBy: [{ seq: "asc" }],
      take: limit + 1,
      select: {
        id: true,
        seq: true,
        organizationId: true,
        facilityId: true,
        hashVersion: true,
        actorUserId: true,
        action: true,
        entityType: true,
        entityId: true,
        details: true,
        createdAt: true,
      },
    });
    const prevCheckpoint =
      fromSeq !== null
        ? await tx.auditExport.findFirst({
            where: { lastSeq: fromSeq, status: "COMPLETE" },
            orderBy: { createdAt: "desc" },
            select: {
              lastRecordHash: true,
              startSeq: true,
              recordCount: true,
            },
          })
        : null;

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
    if (fromSeq !== null && !prevCheckpoint?.lastRecordHash) {
      throw badRequest(
        `No COMPLETE prior AuditExport checkpoint found matching cursor seq=${fromSeq.toString()}`
      );
    }
    const startSeq =
      fromSeq !== null && prevCheckpoint
        ? prevCheckpoint.startSeq + prevCheckpoint.recordCount
        : 0;

    // Never leak cross-tenant pg_class.reltuples estimates; always count strictly under RLS.
    const totalRecords =
      fromSeq === null && !hasMore ? records.length : await tx.auditLog.count();
    const totalRecordsExact = true;

    const exportId = `exp_${randomUUID()}`;
    const { signing, publicKeyPem } = resolveRuntimeAuditSigning();
    const bundle = buildAuditExportBundle(
      records.map((r, idx) => ({
        id: r.id,
        dbSeq: r.seq !== undefined ? BigInt(r.seq) : idx,
        organizationId: r.organizationId ?? tenant.organizationId,
        facilityId: r.facilityId ?? tenant.facilityId,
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
        hashVersion: 2,
        signing,
      }
    );

    try {
      await tx.auditExport.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId: verifiedActor.id,
          mode: bundle.manifest.signature.algorithm,
          fromSeq,
          lastSeq: lastDbSeq,
          recordCount: bundle.records.length,
          totalRecords,
          truncated: hasMore,
          startSeq,
          lastRecordHash: bundle.manifest.integrity.lastRecordHash,
          hashVersion: 2,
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
  });
}
