import type {
  AllergySeverity,
  ConditionCodeSystem,
  ConditionStatus,
  MedicationSource,
  MedicationStatus,
  PatientDocumentCategory,
} from "@/generated/prisma/client";
import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { badRequest, conflict, notFound } from "@/lib/errors";
import { lockPatientForShare } from "@/lib/db-locks";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import {
  buildOpaqueStorageKey,
  computeBufferSha256,
  readPrivateDocumentBytes,
  resolveConfiguredStorageDriver,
  sanitizeDocumentFileName,
  verifyAllowedMimeAndMagicBytes,
  writePrivateDocumentBytes,
} from "@/lib/document-storage";
import { assertDoctorPatientCareRelationship } from "./clinical-safety-service";

async function assertPatientActiveForWrite(
  tx: Parameters<Parameters<typeof withTenantTransaction>[1]>[0],
  patientId: string,
  organizationId: string,
  facilityId: string
) {
  await lockPatientForShare(tx, { organizationId, facilityId }, patientId);
  const patient = await tx.patient.findFirst({
    where: { id: patientId, organizationId, facilityId },
    select: { id: true, mergedIntoPatientId: true },
  });
  if (!patient) throw notFound("Patient not found");
  if (patient.mergedIntoPatientId) {
    throw conflict(
      "Cannot modify records on a merged patient profile. Open the target record instead.",
      "PATIENT_MERGED"
    );
  }
}

export async function listPatientConditions(patientId: string, actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "consultations:read");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, async (tx) => {
    await assertDoctorPatientCareRelationship(tx, verified, tenant, patientId);
    return tx.patientCondition.findMany({
      where: { patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
      include: { recordedBy: { select: { id: true, name: true, role: true } } },
    });
  });
}

export async function createPatientCondition(
  patientId: string,
  input: {
    codeSystem: ConditionCodeSystem;
    code?: string | null;
    displayName: string;
    status: ConditionStatus;
    severity?: AllergySeverity | null;
    onsetDate?: string | null;
    resolvedDate?: string | null;
    notes?: string | null;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "ehr:conditions_write");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    await assertPatientActiveForWrite(tx, patientId, tenant.organizationId, tenant.facilityId);
    await assertDoctorPatientCareRelationship(tx, verified, tenant, patientId);

    const row = await tx.patientCondition.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        patientId,
        codeSystem: input.codeSystem,
        code: input.code ?? null,
        displayName: input.displayName,
        status: input.status,
        severity: input.severity ?? null,
        onsetDate: input.onsetDate ? new Date(input.onsetDate) : null,
        resolvedDate: input.resolvedDate ? new Date(input.resolvedDate) : null,
        notes: input.notes ?? null,
        recordedById: verified.id,
      },
      include: { recordedBy: { select: { id: true, name: true, role: true } } },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "PATIENT_CONDITION_RECORDED",
        entityType: "PatientCondition",
        entityId: row.id,
        details: { patientId, codeSystem: row.codeSystem, status: row.status },
      },
    });
    return row;
  });
}

export async function updatePatientConditionStatus(
  patientId: string,
  conditionId: string,
  input: { status: ConditionStatus; resolvedDate?: string | null; notes?: string | null },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "ehr:conditions_write");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    await assertPatientActiveForWrite(tx, patientId, tenant.organizationId, tenant.facilityId);
    await assertDoctorPatientCareRelationship(tx, verified, tenant, patientId);

    const existing = await tx.patientCondition.findFirst({
      where: {
        id: conditionId,
        patientId,
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
      },
      select: { id: true, status: true, onsetDate: true },
    });
    if (!existing) throw notFound("Patient condition not found");

    const resolvedDate =
      input.resolvedDate !== undefined
        ? input.resolvedDate
          ? new Date(input.resolvedDate)
          : null
        : input.status === "RESOLVED"
          ? new Date()
          : undefined;
    if (resolvedDate && existing.onsetDate && resolvedDate < existing.onsetDate) {
      throw badRequest("resolvedDate cannot be earlier than onsetDate");
    }

    const updated = await tx.patientCondition.update({
      where: { id: conditionId },
      data: {
        status: input.status,
        ...(resolvedDate !== undefined ? { resolvedDate } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "PATIENT_CONDITION_UPDATED",
        entityType: "PatientCondition",
        entityId: updated.id,
        details: { patientId, fromStatus: existing.status, toStatus: updated.status },
      },
    });
    return updated;
  });
}

export async function listActiveMedications(patientId: string, actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "consultations:read");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, async (tx) => {
    await assertDoctorPatientCareRelationship(tx, verified, tenant, patientId);
    return tx.activeMedication.findMany({
      where: { patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      orderBy: [{ status: "asc" }, { startedAt: "desc" }],
      include: { recordedBy: { select: { id: true, name: true, role: true } } },
    });
  });
}

export async function createActiveMedication(
  patientId: string,
  input: {
    medicationName: string;
    dosage: string;
    frequency: string;
    route?: string | null;
    source: MedicationSource;
    startedAt?: string;
    sourcePrescriptionId?: string | null;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "ehr:conditions_write");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    await assertPatientActiveForWrite(tx, patientId, tenant.organizationId, tenant.facilityId);
    await assertDoctorPatientCareRelationship(tx, verified, tenant, patientId);

    const row = await tx.activeMedication.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        patientId,
        medicationName: input.medicationName,
        dosage: input.dosage,
        frequency: input.frequency,
        route: input.route ?? null,
        source: input.source,
        status: "ACTIVE",
        startedAt: input.startedAt ? new Date(input.startedAt) : new Date(),
        sourcePrescriptionId: input.sourcePrescriptionId ?? null,
        recordedById: verified.id,
      },
      include: { recordedBy: { select: { id: true, name: true, role: true } } },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "ACTIVE_MEDICATION_ADDED",
        entityType: "ActiveMedication",
        entityId: row.id,
        details: { patientId, source: row.source },
      },
    });
    return row;
  });
}

export async function updateActiveMedicationStatus(
  patientId: string,
  medicationId: string,
  input: { status: MedicationStatus; endedAt?: string | null; stopReason?: string | null },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "ehr:conditions_write");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    await assertPatientActiveForWrite(tx, patientId, tenant.organizationId, tenant.facilityId);
    await assertDoctorPatientCareRelationship(tx, verified, tenant, patientId);

    const existing = await tx.activeMedication.findFirst({
      where: {
        id: medicationId,
        patientId,
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
      },
      select: { id: true, status: true, startedAt: true },
    });
    if (!existing) throw notFound("Active medication not found");

    const endedAt =
      input.endedAt !== undefined
        ? input.endedAt
          ? new Date(input.endedAt)
          : null
        : input.status === "STOPPED" || input.status === "COMPLETED"
          ? new Date()
          : undefined;
    if (endedAt && endedAt < existing.startedAt) {
      throw badRequest("endedAt cannot be earlier than startedAt");
    }

    const updated = await tx.activeMedication.update({
      where: { id: medicationId },
      data: {
        status: input.status,
        ...(endedAt !== undefined ? { endedAt } : {}),
        ...(input.stopReason !== undefined ? { stopReason: input.stopReason } : {}),
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "ACTIVE_MEDICATION_UPDATED",
        entityType: "ActiveMedication",
        entityId: updated.id,
        details: { patientId, fromStatus: existing.status, toStatus: updated.status },
      },
    });
    return updated;
  });
}

export async function listPatientDocuments(patientId: string, actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "documents:read");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, async (tx) => {
    await assertDoctorPatientCareRelationship(tx, verified, tenant, patientId);
    return tx.patientDocument.findMany({
      where: { patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      orderBy: [{ createdAt: "desc" }, { version: "desc" }],
      select: {
        id: true,
        category: true,
        title: true,
        version: true,
        supersedesDocumentId: true,
        fileName: true,
        mimeType: true,
        sizeBytes: true,
        sha256Hex: true,
        storageDriver: true,
        expiresAt: true,
        createdAt: true,
        uploadedBy: { select: { id: true, name: true, role: true } },
      },
    });
  });
}

export async function registerPatientDocument(
  patientId: string,
  input: {
    category: PatientDocumentCategory;
    title: string;
    fileName: string;
    mimeType: "application/pdf" | "image/png" | "image/jpeg";
    sizeBytes?: number;
    sha256Hex?: string;
    contentBase64?: string;
    supersedesDocumentId?: string | null;
    expiresAt?: string | null;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "documents:write");
  const tenant = requireTenantContext(verified);
  const safeName = sanitizeDocumentFileName(input.fileName);
  const driver = resolveConfiguredStorageDriver();

  let bytesToWrite: Buffer | null = null;
  let sizeBytes = input.sizeBytes ?? 0;
  let sha256Hex = input.sha256Hex ?? "";

  if (input.contentBase64) {
    bytesToWrite = Buffer.from(input.contentBase64, "base64");
    verifyAllowedMimeAndMagicBytes(input.mimeType, bytesToWrite);
    sizeBytes = bytesToWrite.length;
    sha256Hex = computeBufferSha256(bytesToWrite);
  }

  const storageKey = buildOpaqueStorageKey(
    tenant.organizationId,
    tenant.facilityId,
    patientId,
    input.mimeType
  );

  // Persist bytes BEFORE committing metadata only if driver accepts writes; fail closed otherwise.
  if (bytesToWrite && driver !== "METADATA_ONLY") {
    await writePrivateDocumentBytes(driver, storageKey, bytesToWrite);
  }

  return withTenantTransaction(tenant, async (tx) => {
    await assertPatientActiveForWrite(tx, patientId, tenant.organizationId, tenant.facilityId);
    await assertDoctorPatientCareRelationship(tx, verified, tenant, patientId);

    let version = 1;
    if (input.supersedesDocumentId) {
      const prev = await tx.patientDocument.findFirst({
        where: {
          id: input.supersedesDocumentId,
          patientId,
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
        },
        select: { id: true, version: true },
      });
      if (!prev) {
        throw notFound("Referenced prior document version not found for this patient");
      }
      version = prev.version + 1;
    }

    const row = await tx.patientDocument.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        patientId,
        category: input.category,
        title: input.title,
        version,
        supersedesDocumentId: input.supersedesDocumentId ?? null,
        fileName: safeName,
        mimeType: input.mimeType,
        sizeBytes,
        sha256Hex,
        storageDriver: bytesToWrite && driver !== "METADATA_ONLY" ? driver : "METADATA_ONLY",
        storageKey,
        expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
        uploadedById: verified.id,
      },
      select: {
        id: true,
        category: true,
        title: true,
        version: true,
        supersedesDocumentId: true,
        fileName: true,
        mimeType: true,
        sizeBytes: true,
        sha256Hex: true,
        storageDriver: true,
        expiresAt: true,
        createdAt: true,
        uploadedBy: { select: { id: true, name: true, role: true } },
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "DOCUMENT_REGISTERED",
        entityType: "PatientDocument",
        entityId: row.id,
        details: {
          patientId,
          category: row.category,
          version: row.version,
          storageDriver: row.storageDriver,
          sha256Hex: row.sha256Hex,
        },
      },
    });
    return row;
  });
}

export async function getPatientDocumentAccess(
  patientId: string,
  documentId: string,
  withBytes: boolean,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "documents:read");
  const tenant = requireTenantContext(verified);
  const meta = await withTenantTransaction(tenant, async (tx) => {
    await assertDoctorPatientCareRelationship(tx, verified, tenant, patientId);
    const doc = await tx.patientDocument.findFirst({
      where: {
        id: documentId,
        patientId,
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
      },
      include: { uploadedBy: { select: { id: true, name: true, role: true } } },
    });
    if (!doc) throw notFound("Patient document not found");

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: withBytes ? "DOCUMENT_DOWNLOADED" : "DOCUMENT_METADATA_VIEWED",
        entityType: "PatientDocument",
        entityId: doc.id,
        details: {
          patientId,
          category: doc.category,
          version: doc.version,
          sha256Hex: doc.sha256Hex,
        },
      },
    });
    return doc;
  });

  if (!withBytes) {
    return { document: meta, bytes: null };
  }
  const bytes = await readPrivateDocumentBytes(
    meta.storageDriver,
    meta.storageKey,
    meta.sha256Hex
  );
  return { document: meta, bytes };
}
