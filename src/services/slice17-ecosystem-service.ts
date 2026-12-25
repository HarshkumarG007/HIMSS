import { createHash, randomBytes } from "node:crypto";
import type {
  BloodGroup,
  ClinicalIncidentCategory,
  ClinicalIncidentSeverity,
  OrganAuthorityBody,
  Prisma,
  RecordShareRecipientKind,
  RuralReferralStatus,
  RuralReferralUrgency,
} from "@/generated/prisma/client";
import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { conflict, notFound } from "@/lib/errors";
import { assertNotMentalHealthContent } from "@/lib/ai/deidentify";
import {
  assertNoMentalHealthScope,
  generateShareAccessToken,
  hashDonorPhone,
  SLICE17_DISCLAIMERS,
} from "@/lib/slice17-coordination";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import { assertDoctorPatientCareRelationship } from "./clinical-safety-service";

function genRef(prefix: string): string {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${randomBytes(2).toString("hex").toUpperCase()}`;
}

function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: string; message?: string };
  return e.code === "P2002" || (typeof e.message === "string" && e.message.includes("23505"));
}

function ruralHash(input: { patientId: string; sourceClinicName: string; specialtyNeeded: string; clinicalSummary: string }): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        patientId: input.patientId,
        sourceClinicName: input.sourceClinicName.trim(),
        specialtyNeeded: input.specialtyNeeded.trim(),
        clinicalSummary: input.clinicalSummary.trim(),
      })
    )
    .digest("hex");
}

export async function listRuralReferrals(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "rural:referrals_manage");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, async (tx) => {
    const referrals = await tx.ruralClinicReferral.findMany({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      orderBy: [{ status: "asc" }, { urgency: "desc" }, { createdAt: "desc" }],
      take: 80,
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        createdBy: { select: { name: true, role: true } },
      },
    });
    return { referrals, disclaimer: SLICE17_DISCLAIMERS.rural };
  });
}

export async function createRuralReferral(
  input: {
    patientId: string;
    idempotencyKey: string;
    sourceClinicName: string;
    chwName?: string | null;
    specialtyNeeded: string;
    urgency: RuralReferralUrgency;
    clinicalSummary: string;
    attachedDocumentId?: string | null;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "rural:referrals_manage");
  const tenant = requireTenantContext(verified);
  assertNotMentalHealthContent({ text: input.clinicalSummary });
  const idemKey = input.idempotencyKey.trim();
  const reqHash = ruralHash(input);

  const run = () =>
    withTenantTransaction(tenant, async (tx) => {
      await assertDoctorPatientCareRelationship(tx, verified, tenant, input.patientId);
      const existing = await tx.ruralClinicReferral.findFirst({
        where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId, idempotencyKey: idemKey },
      });
      if (existing) {
        if (existing.requestHash !== reqHash) {
          throw conflict("Idempotency key reused with a different rural referral payload.", "IDEMPOTENCY_KEY_PAYLOAD_MISMATCH");
        }
        return { referral: existing, idempotentReplay: true };
      }

      const patient = await tx.patient.findFirst({
        where: { id: input.patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
        select: { id: true },
      });
      if (!patient) throw notFound("Patient not found in active facility");

      if (input.attachedDocumentId) {
        const doc = await tx.patientDocument.findFirst({
          where: { id: input.attachedDocumentId, patientId: input.patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
          select: { id: true },
        });
        if (!doc) throw notFound("Attached patient document not found");
      }

      const referral = await tx.ruralClinicReferral.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          patientId: input.patientId,
          referralNumber: genRef("RUR"),
          idempotencyKey: idemKey,
          requestHash: reqHash,
          sourceClinicName: input.sourceClinicName.trim(),
          chwName: input.chwName?.trim() || null,
          specialtyNeeded: input.specialtyNeeded.trim(),
          urgency: input.urgency,
          clinicalSummary: input.clinicalSummary.trim(),
          attachedDocumentId: input.attachedDocumentId ?? null,
          createdById: verified.id,
        },
      });
      await tx.auditLog.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId: verified.id,
          action: "RURAL_REFERRAL_CREATED",
          entityType: "RuralClinicReferral",
          entityId: referral.id,
          details: { patientId: input.patientId, urgency: input.urgency },
        },
      });
      return { referral, idempotentReplay: false };
    });

  try {
    return await run();
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      const winner = await withTenantRead(tenant, (tx) =>
        tx.ruralClinicReferral.findFirst({
          where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId, idempotencyKey: idemKey },
        })
      );
      if (winner) {
        if (winner.requestHash !== reqHash) {
          throw conflict("Idempotency key reused with a different rural referral payload.", "IDEMPOTENCY_KEY_PAYLOAD_MISMATCH");
        }
        return { referral: winner, idempotentReplay: true };
      }
    }
    throw err;
  }
}

export async function transitionRuralReferral(
  id: string,
  input: { expectedVersion: number; status: Exclude<RuralReferralStatus, "OPEN">; resolutionNote: string },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "rural:referrals_manage");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const existing = await tx.ruralClinicReferral.findFirst({
      where: { id, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
    });
    if (!existing) throw notFound("Rural referral not found");
    if (existing.version !== input.expectedVersion) {
      throw conflict("Stale referral version; reload before updating.", "STALE_VERSION");
    }
    const cas = await tx.ruralClinicReferral.updateMany({
      where: { id, version: input.expectedVersion },
      data: {
        status: input.status,
        version: { increment: 1 },
        resolutionNote: input.resolutionNote.trim(),
        resolvedById: verified.id,
        resolvedAt: new Date(),
      },
    });
    if (cas.count !== 1) throw conflict("Concurrent update; please refresh.", "CONCURRENT_MODIFICATION");
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "RURAL_REFERRAL_UPDATED",
        entityType: "RuralClinicReferral",
        entityId: id,
        details: { fromStatus: existing.status, toStatus: input.status },
      },
    });
    return tx.ruralClinicReferral.findFirstOrThrow({ where: { id } });
  });
}

export async function listClinicalIncidents(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "incidents:read");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, async (tx) => {
    const incidents = await tx.clinicalIncident.findMany({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      orderBy: { createdAt: "desc" },
      take: 80,
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        reportedBy: { select: { name: true, role: true } },
      },
    });
    return { incidents, disclaimer: SLICE17_DISCLAIMERS.incidents };
  });
}

export async function createClinicalIncident(
  input: {
    patientId?: string | null;
    category: ClinicalIncidentCategory;
    severity: ClinicalIncidentSeverity;
    summary: string;
    immediateAction: string;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "incidents:report");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    if (input.patientId) {
      const exists = await tx.patient.findFirst({
        where: { id: input.patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
        select: { id: true },
      });
      if (!exists) throw notFound("Patient not found in active facility");
    }
    const row = await tx.clinicalIncident.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        patientId: input.patientId ?? null,
        incidentNumber: genRef("INC"),
        category: input.category,
        severity: input.severity,
        summary: input.summary.trim(),
        immediateAction: input.immediateAction.trim(),
        reportedById: verified.id,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "CLINICAL_INCIDENT_REPORTED",
        entityType: "ClinicalIncident",
        entityId: row.id,
        details: { category: input.category, severity: input.severity },
      },
    });
    return row;
  });
}

export async function listRecordShareGrants(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "sharing:manage");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, async (tx) => {
    const grants = await tx.sharedHealthRecordGrant.findMany({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      orderBy: { createdAt: "desc" },
      take: 80,
      select: {
        id: true,
        grantRef: true,
        recipientLabel: true,
        recipientKind: true,
        allowedScopesJson: true,
        mentalHealthExcluded: true,
        expiresAt: true,
        status: true,
        revokedReason: true,
        revokedAt: true,
        createdAt: true,
        patient: { select: { id: true, uhid: true, fullName: true } },
        grantedBy: { select: { name: true, role: true } },
      },
    });
    return { grants, disclaimer: SLICE17_DISCLAIMERS.sharing };
  });
}

export async function createRecordShareGrant(
  input: {
    patientId: string;
    recipientLabel: string;
    recipientKind: RecordShareRecipientKind;
    allowedScopes: string[];
    mentalHealthExcluded: true;
    expiresInHours: number;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "sharing:manage");
  const tenant = requireTenantContext(verified);
  assertNoMentalHealthScope(input.allowedScopes);
  const { rawToken, accessCodeHash } = generateShareAccessToken();
  const expiresAt = new Date(Date.now() + input.expiresInHours * 3_600_000);

  const grant = await withTenantTransaction(tenant, async (tx) => {
    await assertDoctorPatientCareRelationship(tx, verified, tenant, input.patientId);
    const patient = await tx.patient.findFirst({
      where: { id: input.patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true },
    });
    if (!patient) throw notFound("Patient not found in active facility");

    const row = await tx.sharedHealthRecordGrant.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        patientId: input.patientId,
        grantRef: genRef("SHG"),
        recipientLabel: input.recipientLabel.trim(),
        recipientKind: input.recipientKind,
        allowedScopesJson: input.allowedScopes as Prisma.InputJsonValue,
        mentalHealthExcluded: true,
        accessCodeHash,
        expiresAt,
        grantedById: verified.id,
      },
      select: {
        id: true,
        grantRef: true,
        recipientLabel: true,
        recipientKind: true,
        allowedScopesJson: true,
        mentalHealthExcluded: true,
        expiresAt: true,
        status: true,
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "RECORD_SHARE_GRANT_CREATED",
        entityType: "SharedHealthRecordGrant",
        entityId: row.id,
        details: { patientId: input.patientId, recipientKind: input.recipientKind, mentalHealthExcluded: true },
      },
    });
    return row;
  });

  // Opaque token displayed ONCE — never stored in DB or returned on list endpoints
  return { grant, oneTimeShareToken: rawToken, disclaimer: SLICE17_DISCLAIMERS.sharing };
}

export async function revokeRecordShareGrant(
  id: string,
  reason: string,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "sharing:manage");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    const existing = await tx.sharedHealthRecordGrant.findFirst({
      where: { id, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true, status: true },
    });
    if (!existing) throw notFound("Record share grant not found");
    if (existing.status === "REVOKED") throw conflict("Grant is already revoked.", "GRANT_ALREADY_REVOKED");

    const updated = await tx.sharedHealthRecordGrant.update({
      where: { id },
      data: { status: "REVOKED", revokedReason: reason.trim(), revokedAt: new Date() },
      select: { id: true, status: true, revokedAt: true, revokedReason: true },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "RECORD_SHARE_GRANT_REVOKED",
        entityType: "SharedHealthRecordGrant",
        entityId: id,
        details: { status: "REVOKED" },
      },
    });
    return updated;
  });
}

export async function listBloodDonors(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "coordination:registry_manage");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, async (tx) => {
    const donors = await tx.voluntaryBloodDonor.findMany({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      orderBy: [{ active: "desc" }, { bloodGroup: "asc" }],
      take: 100,
      select: {
        id: true,
        donorCode: true,
        displayAlias: true,
        bloodGroup: true,
        consentObtained: true,
        eligibleAfterDate: true,
        active: true,
        createdAt: true,
      },
    });
    return { donors, disclaimer: SLICE17_DISCLAIMERS.bloodDonors };
  });
}

export async function createBloodDonor(
  input: {
    displayAlias: string;
    bloodGroup: BloodGroup;
    phone: string;
    consentObtained: true;
    eligibleAfterDate: string;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "coordination:registry_manage");
  const tenant = requireTenantContext(verified);
  const phoneHash = hashDonorPhone(input.phone);

  return withTenantTransaction(tenant, async (tx) => {
    const row = await tx.voluntaryBloodDonor.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        donorCode: genRef("DNR"),
        displayAlias: input.displayAlias.trim(),
        bloodGroup: input.bloodGroup,
        phoneHash,
        consentObtained: true,
        eligibleAfterDate: new Date(input.eligibleAfterDate),
        recordedById: verified.id,
      },
      select: {
        id: true,
        donorCode: true,
        displayAlias: true,
        bloodGroup: true,
        consentObtained: true,
        eligibleAfterDate: true,
        active: true,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "VOLUNTARY_DONOR_REGISTERED",
        entityType: "VoluntaryBloodDonor",
        entityId: row.id,
        details: { bloodGroup: input.bloodGroup, plaintextPhoneStored: false },
      },
    });
    return row;
  });
}

export async function listOrganReferrals(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "coordination:registry_manage");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, async (tx) => {
    const referrals = await tx.organReferralLog.findMany({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      orderBy: { createdAt: "desc" },
      take: 60,
      include: { loggedBy: { select: { name: true, role: true } } },
    });
    return { referrals, disclaimer: SLICE17_DISCLAIMERS.organReferrals };
  });
}

export async function createOrganReferral(
  input: {
    patientId?: string | null;
    idempotencyKey: string;
    authorizedBody: OrganAuthorityBody;
    organCategory: string;
    externalRefCode: string;
    notes?: string | null;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "coordination:registry_manage");
  const tenant = requireTenantContext(verified);
  const idemKey = input.idempotencyKey.trim();

  return withTenantTransaction(tenant, async (tx) => {
    const existing = await tx.organReferralLog.findFirst({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId, idempotencyKey: idemKey },
    });
    if (existing) return { referral: existing, idempotentReplay: true };

    const row = await tx.organReferralLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        patientId: input.patientId ?? null,
        referralCode: genRef("ORG"),
        idempotencyKey: idemKey,
        authorizedBody: input.authorizedBody,
        organCategory: input.organCategory.trim(),
        externalRefCode: input.externalRefCode.trim(),
        notes: input.notes?.trim() || null,
        loggedById: verified.id,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "ORGAN_REFERRAL_LOGGED",
        entityType: "OrganReferralLog",
        entityId: row.id,
        details: { authorizedBody: input.authorizedBody, autonomousAllocation: false },
      },
    });
    return { referral: row, idempotentReplay: false };
  });
}
