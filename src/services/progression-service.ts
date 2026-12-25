import type { FollowUpCategory, FollowUpStatus, Prisma } from "@/generated/prisma/client";
import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { badRequest, conflict, notFound } from "@/lib/errors";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import { isDemoExternalDispatchBlocked } from "@/lib/reality/demo-enforcement";
import { assertDoctorPatientCareRelationship } from "./clinical-safety-service";

export async function listFollowUps(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "followups:manage");
  const tenant = requireTenantContext(verified);

  return withTenantRead(tenant, async (tx) => {
    const items = await tx.followUpReminder.findMany({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      orderBy: [{ status: "asc" }, { dueDate: "asc" }],
      take: 100,
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        createdBy: { select: { name: true, role: true } },
      },
    });
    return {
      items,
      demoDispatchBlocked: isDemoExternalDispatchBlocked(),
    };
  });
}

export async function createFollowUp(
  input: {
    patientId: string;
    category: FollowUpCategory;
    title: string;
    dueDate: string;
    notes?: string | null;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "followups:manage");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    await assertDoctorPatientCareRelationship(tx, verified, tenant, input.patientId);
    const patient = await tx.patient.findFirst({
      where: { id: input.patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true },
    });
    if (!patient) throw notFound("Patient not found in active facility");

    const row = await tx.followUpReminder.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        patientId: input.patientId,
        category: input.category,
        title: input.title.trim(),
        dueDate: new Date(input.dueDate),
        notes: input.notes?.trim() || null,
        createdById: verified.id,
      },
      include: { patient: { select: { id: true, uhid: true, fullName: true } } },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "FOLLOWUP_REMINDER_CREATED",
        entityType: "FollowUpReminder",
        entityId: row.id,
        details: { patientId: input.patientId, category: input.category },
      },
    });
    return row;
  });
}

export async function transitionFollowUp(
  id: string,
  input: {
    status: Exclude<FollowUpStatus, "DUE">;
    channel?: "SMS_DEMO" | "WHATSAPP_DEMO" | "PHONE_DESK";
    notes?: string | null;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "followups:manage");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const existing = await tx.followUpReminder.findFirst({
      where: { id, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true, status: true },
    });
    if (!existing) throw notFound("Follow-up reminder not found");
    if (existing.status === "COMPLETED" || existing.status === "CANCELLED") {
      throw conflict("Completed or cancelled follow-up cannot be transitioned.", "FOLLOWUP_CLOSED");
    }

    const now = new Date();
    const isReminder = input.status === "REMINDED_DEMO_NOOP";
    const updated = await tx.followUpReminder.update({
      where: { id },
      data: {
        status: input.status,
        ...(isReminder
          ? {
              lastChannel: input.channel ?? "SMS_DEMO",
              remindedAt: now,
            }
          : {
              resolvedById: verified.id,
              resolvedAt: now,
            }),
        ...(input.notes !== undefined ? { notes: input.notes?.trim() || null } : {}),
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "FOLLOWUP_REMINDER_UPDATED",
        entityType: "FollowUpReminder",
        entityId: id,
        details: {
          fromStatus: existing.status,
          toStatus: input.status,
          demoNoOp: isReminder && isDemoExternalDispatchBlocked(),
        },
      },
    });

    return {
      followUp: updated,
      externalDispatched: false,
      note: isReminder
        ? "Recorded as REMINDED_DEMO_NOOP — live SMS/WhatsApp dispatch disabled in ₹0 prototype."
        : "Follow-up status updated.",
    };
  });
}

export async function listAbdmConsents(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "abdm:consent_manage");
  const tenant = requireTenantContext(verified);

  return withTenantRead(tenant, async (tx) => {
    const records = await tx.abdmConsentRecord.findMany({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: {
        id: true,
        patientId: true,
        artefactRef: true,
        purposeCode: true,
        hiTypes: true,
        mentalHealthExcluded: true,
        status: true,
        validFrom: true,
        validUntil: true,
        revokedReason: true,
        revokedAt: true,
        createdAt: true,
        recordedBy: { select: { name: true, role: true } },
      },
    });
    return {
      records,
      liveNhaConnected: false,
      notice: "Local DPDP/ABDM consent ledger only — ZERO live NHA ABDM network calls.",
    };
  });
}

export async function createAbdmConsent(
  input: {
    patientId: string;
    artefactRef: string;
    purposeCode: string;
    hiTypes: string[];
    mentalHealthExcluded: true;
    validFrom: string;
    validUntil: string;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "abdm:consent_manage");
  const tenant = requireTenantContext(verified);
  const from = new Date(input.validFrom);
  const until = new Date(input.validUntil);
  if (!(until.getTime() > from.getTime())) {
    throw badRequest("validUntil must be later than validFrom");
  }

  return withTenantTransaction(tenant, async (tx) => {
    const patient = await tx.patient.findFirst({
      where: { id: input.patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true },
    });
    if (!patient) throw notFound("Patient not found in active facility");

    const row = await tx.abdmConsentRecord.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        patientId: input.patientId,
        artefactRef: input.artefactRef.trim(),
        purposeCode: input.purposeCode,
        hiTypes: input.hiTypes as Prisma.InputJsonValue,
        mentalHealthExcluded: true,
        validFrom: from,
        validUntil: until,
        recordedById: verified.id,
      },
      select: {
        id: true,
        artefactRef: true,
        purposeCode: true,
        hiTypes: true,
        mentalHealthExcluded: true,
        status: true,
        validFrom: true,
        validUntil: true,
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "ABDM_LOCAL_CONSENT_RECORDED",
        entityType: "AbdmConsentRecord",
        entityId: row.id,
        details: {
          purposeCode: input.purposeCode,
          mentalHealthExcluded: true,
          liveNhaConnected: false,
        },
      },
    });
    return row;
  });
}

export async function revokeAbdmConsent(
  id: string,
  input: { reason: string },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "abdm:consent_manage");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const existing = await tx.abdmConsentRecord.findFirst({
      where: { id, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true, status: true },
    });
    if (!existing) throw notFound("Consent record not found");
    if (existing.status === "REVOKED") {
      throw conflict("Consent record is already revoked.", "CONSENT_ALREADY_REVOKED");
    }

    const updated = await tx.abdmConsentRecord.update({
      where: { id },
      data: {
        status: "REVOKED",
        revokedReason: input.reason.trim(),
        revokedAt: new Date(),
      },
      select: { id: true, status: true, revokedAt: true, revokedReason: true },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "ABDM_LOCAL_CONSENT_REVOKED",
        entityType: "AbdmConsentRecord",
        entityId: id,
        details: { status: "REVOKED" },
      },
    });

    return updated;
  });
}
