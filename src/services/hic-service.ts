import { createHash } from "node:crypto";
import type {
  CareReferralStatus,
  CareServiceCategory,
  CredentialType,
  CredentialVerificationStatus,
  ReferralMode,
  RequiredReviewKind,
} from "@/generated/prisma/client";
import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { conflict, notFound, unprocessable } from "@/lib/errors";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import { lockPatientForShare } from "@/lib/db-locks";
import type { PractitionerContext } from "@/lib/hic-capabilities";
import { assertDoctorPatientCareRelationship } from "./clinical-safety-service";

export const DEFAULT_HIC_SERVICES: ReadonlyArray<{
  category: CareServiceCategory;
  code: string;
  nameEn: string;
  nameHi: string;
  defaultMode: ReferralMode;
  defaultReviewKind: RequiredReviewKind | null;
  feePaise: number;
  requiresPhysicianReview: boolean;
}> = [
  {
    category: "MEDICAL_ALLOPATHIC",
    code: "MED_ALLOPATHY",
    nameEn: "General Medicine & Specialist Care",
    nameHi: "सामान्य चिकित्सा एवं विशेषज्ञ परामर्श",
    defaultMode: "AVAILABLE",
    defaultReviewKind: null,
    feePaise: 50000,
    requiresPhysicianReview: false,
  },
  {
    category: "NUTRITION_DIETETICS",
    code: "NUTRITION_RD",
    nameEn: "Clinical Nutrition & Dietetics",
    nameHi: "नैदानिक पोषण एवं आहार विज्ञान",
    defaultMode: "AVAILABLE",
    defaultReviewKind: null,
    feePaise: 30000,
    requiresPhysicianReview: true,
  },
  {
    category: "PHYSIOTHERAPY_REHAB",
    code: "PHYSIO_REHAB",
    nameEn: "Physiotherapy & Rehabilitation",
    nameHi: "फिजियोथेरेपी एवं पुनर्वास",
    defaultMode: "AVAILABLE",
    defaultReviewKind: null,
    feePaise: 40000,
    requiresPhysicianReview: true,
  },
  {
    category: "YOGA_NATUROPATHY",
    code: "YOGA_NATURO",
    nameEn: "Yoga Therapy & Naturopathy",
    nameHi: "योग चिकित्सा एवं प्राकृतिक चिकित्सा",
    defaultMode: "AVAILABLE",
    defaultReviewKind: null,
    feePaise: 25000,
    requiresPhysicianReview: true,
  },
  {
    category: "MENTAL_WELLNESS",
    code: "MENTAL_WELLNESS",
    nameEn: "Mental Health & Emotional Wellness",
    nameHi: "मानसिक स्वास्थ्य एवं भावनात्मक कल्याण",
    defaultMode: "AVAILABLE",
    defaultReviewKind: null,
    feePaise: 60000,
    requiresPhysicianReview: false,
  },
  {
    category: "PREVENTIVE_HEALTH",
    code: "PREVENTIVE_MED",
    nameEn: "Preventive Health & Risk Screening",
    nameHi: "निवारक स्वास्थ्य एवं जोखिम जांच",
    defaultMode: "RECOMMENDED",
    defaultReviewKind: null,
    feePaise: 35000,
    requiresPhysicianReview: false,
  },
  {
    category: "LIFESTYLE_MANAGEMENT",
    code: "LIFESTYLE_SOL",
    nameEn: "Science of Living & Lifestyle Counselling",
    nameHi: "जीवन विज्ञान एवं जीवनशैली परामर्श",
    defaultMode: "AVAILABLE",
    defaultReviewKind: null,
    feePaise: 25000,
    requiresPhysicianReview: false,
  },
];

export async function loadPractitionerContext(
  tx: Parameters<Parameters<typeof withTenantRead>[1]>[0],
  facilityId: string,
  userId: string
): Promise<PractitionerContext | null> {
  const doctor = await tx.doctor.findFirst({
    where: { facilityId, userId },
    select: {
      id: true,
      facilityId: true,
      practitionerType: true,
      active: true,
      legacyGrandfathered: true,
      legacyGrandfatheredAt: true,
      legacyGrandfatheredUntil: true,
      legacyGrandfatheredApprovedById: true,
      credentials: {
        where: { facilityId },
        select: {
          id: true,
          facilityId: true,
          credentialType: true,
          verificationStatus: true,
          expiresAt: true,
        },
      },
    },
  });
  if (!doctor) return null;
  return {
    doctorId: doctor.id,
    facilityId: doctor.facilityId,
    practitionerType: doctor.practitionerType,
    active: doctor.active,
    legacyGrandfathered: doctor.legacyGrandfathered,
    legacyGrandfatheredAt: doctor.legacyGrandfatheredAt,
    legacyGrandfatheredUntil: doctor.legacyGrandfatheredUntil,
    legacyGrandfatheredApprovedById: doctor.legacyGrandfatheredApprovedById,
    credentials: doctor.credentials,
  };
}

export async function listPractitioners(actor: AuthenticatedUser) {
  const verifiedActor = assertPermission(actor, "doctors:read");
  const tenant = requireTenantContext(verifiedActor);
  return withTenantRead(tenant, async (tx) => {
    return tx.doctor.findMany({
      where: { active: true },
      select: {
        id: true,
        name: true,
        department: true,
        speciality: true,
        practitionerType: true,
        availability: true,
        consultationFeePaise: true,
        active: true,
        legacyGrandfathered: true,
        legacyGrandfatheredUntil: true,
        credentials: {
          select: {
            id: true,
            credentialType: true,
            issuingBody: true,
            jurisdiction: true,
            verificationStatus: true,
            expiresAt: true,
          },
        },
      },
      orderBy: [{ practitionerType: "asc" }, { name: "asc" }],
      take: 200,
    });
  });
}

export async function listCareServices(actor: AuthenticatedUser) {
  const verifiedActor = assertPermission(actor, "hic:read");
  const tenant = requireTenantContext(verifiedActor);
  return withTenantRead(tenant, async (tx) => {
    const existing = await tx.careService.findMany({
      orderBy: [{ category: "asc" }, { code: "asc" }],
      take: 100,
    });
    if (existing.length > 0) return existing;
    return DEFAULT_HIC_SERVICES.map((svc, idx) => ({
      id: `default_${idx + 1}`,
      organizationId: tenant.organizationId,
      facilityId: tenant.facilityId,
      ...svc,
      active: true,
      clinicalLeadName: null,
      sopReference: null,
      isTemplateOnly: true,
    }));
  });
}

export async function seedDefaultCareServices(actor: AuthenticatedUser) {
  const verifiedActor = assertPermission(actor, "hic:credentials_manage");
  const tenant = requireTenantContext(verifiedActor);
  return withTenantTransaction(tenant, async (tx) => {
    const results = [];
    for (const svc of DEFAULT_HIC_SERVICES) {
      const row = await tx.careService.upsert({
        where: {
          facilityId_code: {
            facilityId: tenant.facilityId,
            code: svc.code,
          },
        },
        update: {},
        create: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          ...svc,
        },
      });
      results.push(row);
    }
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verifiedActor.id,
        action: "HIC_SERVICES_INITIALIZED",
        entityType: "CareService",
        entityId: tenant.facilityId,
        details: { count: results.length },
      },
    });
    return results;
  });
}

export async function createCareService(
  input: {
    category: CareServiceCategory;
    code: string;
    nameEn: string;
    nameHi: string;
    defaultMode: ReferralMode;
    defaultReviewKind?: RequiredReviewKind | null;
    feePaise: number;
    requiresPhysicianReview: boolean;
    clinicalLeadName?: string | null;
    sopReference?: string | null;
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "hic:credentials_manage");
  const tenant = requireTenantContext(verifiedActor);
  return withTenantTransaction(tenant, async (tx) => {
    const service = await tx.careService.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        category: input.category,
        code: input.code,
        nameEn: input.nameEn,
        nameHi: input.nameHi,
        defaultMode: input.defaultMode,
        defaultReviewKind: input.defaultReviewKind ?? null,
        feePaise: input.feePaise,
        requiresPhysicianReview: input.requiresPhysicianReview,
        clinicalLeadName: input.clinicalLeadName ?? null,
        sopReference: input.sopReference ?? null,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verifiedActor.id,
        action: "HIC_SERVICE_CREATED",
        entityType: "CareService",
        entityId: service.id,
        details: { code: service.code, category: service.category, feePaise: service.feePaise },
      },
    });
    return service;
  });
}

export async function listCredentials(actor: AuthenticatedUser, doctorId?: string) {
  const verifiedActor = assertPermission(actor, "hic:read");
  const tenant = requireTenantContext(verifiedActor);
  const canSeeSensitive = verifiedActor.role === "ADMIN" || verifiedActor.role === "DOCTOR";
  return withTenantRead(tenant, async (tx) => {
    const rows = await tx.practitionerCredential.findMany({
      where: doctorId ? { doctorId } : undefined,
      include: {
        doctor: {
          select: {
            id: true,
            name: true,
            practitionerType: true,
            active: true,
            legacyGrandfathered: true,
            legacyGrandfatheredUntil: true,
          },
        },
      },
      orderBy: [{ verificationStatus: "asc" }, { createdAt: "desc" }],
      take: 200,
    });
    if (canSeeSensitive) return rows;
    return rows.map((r) => ({
      id: r.id,
      doctorId: r.doctorId,
      credentialType: r.credentialType,
      issuingBody: r.issuingBody,
      registrationNumber: "[Redacted]",
      jurisdiction: r.jurisdiction,
      verificationStatus: r.verificationStatus,
      expiresAt: r.expiresAt,
      evidenceReference: null,
      doctor: r.doctor,
    }));
  });
}

export async function createCredential(
  input: {
    doctorId: string;
    credentialType: CredentialType;
    issuingBody: string;
    registrationNumber: string;
    jurisdiction: string;
    issuedAt: string;
    expiresAt?: string | null;
    evidenceReference?: string | null;
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "hic:credentials_manage");
  const tenant = requireTenantContext(verifiedActor);
  return withTenantTransaction(tenant, async (tx) => {
    const doctor = await tx.doctor.findUnique({
      where: { id: input.doctorId },
      select: { id: true, name: true },
    });
    if (!doctor) throw notFound("Practitioner not found in this facility");

    const issuedAt = new Date(input.issuedAt);
    const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
    if (expiresAt && expiresAt.getTime() <= issuedAt.getTime()) {
      throw unprocessable("Credential expiry must be after issue date");
    }

    const cred = await tx.practitionerCredential.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        doctorId: input.doctorId,
        credentialType: input.credentialType,
        issuingBody: input.issuingBody,
        registrationNumber: input.registrationNumber,
        jurisdiction: input.jurisdiction,
        issuedAt,
        expiresAt,
        evidenceReference: input.evidenceReference ?? null,
        verificationStatus: "PENDING",
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verifiedActor.id,
        action: "PRACTITIONER_CREDENTIAL_CREATED",
        entityType: "PractitionerCredential",
        entityId: cred.id,
        details: {
          doctorId: cred.doctorId,
          credentialType: cred.credentialType,
          verificationStatus: cred.verificationStatus,
        },
      },
    });
    return cred;
  });
}

export async function updateCredentialStatus(
  id: string,
  input: {
    verificationStatus: CredentialVerificationStatus;
    statusReason: string;
    evidenceReference?: string | null;
    expiresAt?: string | null;
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "hic:credentials_manage");
  const tenant = requireTenantContext(verifiedActor);
  return withTenantTransaction(tenant, async (tx) => {
    const existing = await tx.practitionerCredential.findUnique({
      where: { id },
      select: { id: true, doctorId: true, credentialType: true, verificationStatus: true, issuedAt: true },
    });
    if (!existing) throw notFound("Credential not found in this facility");

    const expiresAt =
      input.expiresAt === undefined
        ? undefined
        : input.expiresAt === null
          ? null
          : new Date(input.expiresAt);
    if (expiresAt && expiresAt.getTime() <= existing.issuedAt.getTime()) {
      throw unprocessable("Credential expiry must be after issue date");
    }

    const updated = await tx.practitionerCredential.update({
      where: { id },
      data: {
        verificationStatus: input.verificationStatus,
        statusReason: input.statusReason,
        ...(input.evidenceReference !== undefined
          ? { evidenceReference: input.evidenceReference }
          : {}),
        ...(expiresAt !== undefined ? { expiresAt } : {}),
        ...(input.verificationStatus === "VERIFIED"
          ? { verifiedById: verifiedActor.id, verifiedAt: new Date(), lastRevalidatedAt: new Date() }
          : {}),
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verifiedActor.id,
        action: "PRACTITIONER_CREDENTIAL_UPDATED",
        entityType: "PractitionerCredential",
        entityId: updated.id,
        details: {
          doctorId: existing.doctorId,
          credentialType: existing.credentialType,
          fromStatus: existing.verificationStatus,
          toStatus: updated.verificationStatus,
          reason: input.statusReason,
        },
      },
    });
    return updated;
  });
}

export async function listCareReferrals(
  actor: AuthenticatedUser,
  filters?: { patientId?: string; status?: CareReferralStatus }
) {
  const verifiedActor = assertPermission(actor, "hic:read");
  const tenant = requireTenantContext(verifiedActor);
  const isDoctor = verifiedActor.role === "DOCTOR";
  const isReception = verifiedActor.role === "RECEPTION";
  const doctorId = verifiedActor.doctorId ?? "__unlinked_doctor__";
  return withTenantRead(tenant, async (tx) => {
    if (isDoctor && filters?.patientId) {
      await assertDoctorPatientCareRelationship(tx, verifiedActor, tenant, filters.patientId);
    }
    const rows = await tx.careReferral.findMany({
      where: {
        ...(filters?.patientId ? { patientId: filters.patientId } : {}),
        ...(filters?.status ? { status: filters.status } : {}),
        ...(isDoctor && !filters?.patientId
          ? {
              OR: [
                { targetDoctorId: doctorId },
                { createdById: verifiedActor.id },
                {
                  patient: {
                    OR: [
                      { appointments: { some: { doctorId, status: { not: "CANCELLED" } } } },
                      { consultations: { some: { doctorId } } },
                      { admissions: { some: { attendingDoctorId: doctorId } } },
                    ],
                  },
                },
              ],
            }
          : {}),
      },
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        careService: { select: { id: true, code: true, nameEn: true, nameHi: true, category: true, feePaise: true } },
        targetDoctor: { select: { id: true, name: true, practitionerType: true } },
      },
      orderBy: [{ createdAt: "desc" }],
      take: 200,
    });
    if (!isReception) return rows;
    return rows.map((r) => ({ ...r, clinicalReason: "[Redacted — Clinical]" }));
  });
}

export async function createCareReferral(
  input: {
    patientId: string;
    appointmentId?: string | null;
    careServiceId: string;
    targetDoctorId?: string | null;
    initiatedBy: "PATIENT" | "DOCTOR" | "FACILITY_POLICY";
    mode?: ReferralMode;
    requiredReviewKind?: RequiredReviewKind | null;
    clinicalReason: string;
    emergencyOverride: boolean;
    prepaidPaymentId?: string | null;
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "hic:referrals_manage");
  const tenant = requireTenantContext(verifiedActor);
  return withTenantTransaction(tenant, async (tx) => {
    await lockPatientForShare(tx, tenant, input.patientId);
    const patient = await tx.patient.findUnique({
      where: { id: input.patientId },
      select: { id: true, mergedIntoPatientId: true },
    });
    if (!patient) throw notFound("Patient not found in this facility");
    if (patient.mergedIntoPatientId) throw conflict("Cannot create referral for a merged patient record");

    const service = await tx.careService.findUnique({
      where: { id: input.careServiceId },
      select: {
        id: true,
        active: true,
        category: true,
        defaultMode: true,
        defaultReviewKind: true,
        feePaise: true,
      },
    });
    if (!service || !service.active) {
      throw notFound("Active care service not found in this facility");
    }

    if (input.targetDoctorId) {
      const targetDoc = await tx.doctor.findUnique({
        where: { id: input.targetDoctorId },
        select: { id: true, active: true },
      });
      if (!targetDoc || !targetDoc.active) {
        throw notFound("Target practitioner not found or inactive");
      }
    }

    if (input.appointmentId) {
      const appt = await tx.appointment.findUnique({
        where: { id: input.appointmentId },
        select: { id: true, patientId: true },
      });
      if (!appt || appt.patientId !== input.patientId) {
        throw unprocessable("appointmentId must belong to the same patient");
      }
    }

    if (input.prepaidPaymentId) {
      const payment = await tx.payment.findUnique({
        where: { id: input.prepaidPaymentId },
        select: { id: true, kind: true, bill: { select: { patientId: true } } },
      });
      if (!payment || payment.kind !== "PAYMENT" || payment.bill.patientId !== input.patientId) {
        throw unprocessable("prepaidPaymentId must reference a valid PAYMENT for this patient");
      }
    }

    const mode = input.mode ?? service.defaultMode;
    const requiredReviewKind =
      mode === "REQUIRED_REVIEW"
        ? (input.requiredReviewKind ?? service.defaultReviewKind ?? "REQUIRED_ASSESSMENT")
        : null;

    // CH-10: Never force treatment on a non-consenting patient via REQUIRED_REVIEW.
    // Emergency override is explicitly audited and never blocks emergency care.
    const referral = await tx.careReferral.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        patientId: input.patientId,
        appointmentId: input.appointmentId ?? null,
        careServiceId: input.careServiceId,
        targetDoctorId: input.targetDoctorId ?? null,
        initiatedBy: input.initiatedBy,
        mode,
        requiredReviewKind,
        feePaiseSnapshot: service.feePaise,
        clinicalReason: input.clinicalReason,
        emergencyOverride: input.emergencyOverride,
        prepaidPaymentId: input.prepaidPaymentId ?? null,
        createdById: verifiedActor.id,
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verifiedActor.id,
        action: input.emergencyOverride ? "CARE_REFERRAL_EMERGENCY_OVERRIDE" : "CARE_REFERRAL_CREATED",
        entityType: "CareReferral",
        entityId: referral.id,
        details: {
          patientId: referral.patientId,
          careServiceId: referral.careServiceId,
          mode: referral.mode,
          requiredReviewKind: referral.requiredReviewKind,
          feePaiseSnapshot: referral.feePaiseSnapshot,
          initiatedBy: referral.initiatedBy,
        },
      },
    });
    return referral;
  });
}

export async function resolveCareReferral(
  id: string,
  input: {
    status: "COMPLETED" | "DECLINED" | "EXEMPTED" | "SERVICE_UNAVAILABLE";
    exitReason: string;
    emergencyOverride?: boolean;
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "hic:referrals_manage");
  const tenant = requireTenantContext(verifiedActor);
  return withTenantTransaction(tenant, async (tx) => {
    const existing = await tx.careReferral.findUnique({
      where: { id },
      select: { id: true, status: true, patientId: true, prepaidPaymentId: true },
    });
    if (!existing) throw notFound("Care referral not found in this facility");
    if (existing.status !== "OPEN") {
      throw conflict(`Referral is already resolved with status ${existing.status}`);
    }

    const updated = await tx.careReferral.update({
      where: { id },
      data: {
        status: input.status,
        exitReason: input.exitReason,
        ...(input.emergencyOverride !== undefined
          ? { emergencyOverride: input.emergencyOverride }
          : {}),
        resolvedById: verifiedActor.id,
        resolvedAt: new Date(),
      },
    });

    // CH-10: Auditable non-coercive exit; prepaid refunds must be issued via PaymentKind.REFUND
    // in billing-service (never silently deleted).
    const refundNote =
      existing.prepaidPaymentId &&
      (input.status === "DECLINED" || input.status === "EXEMPTED" || input.status === "SERVICE_UNAVAILABLE")
        ? "PREPAID_REFUND_ELIGIBLE"
        : null;

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verifiedActor.id,
        action: "CARE_REFERRAL_RESOLVED",
        entityType: "CareReferral",
        entityId: updated.id,
        details: {
          patientId: existing.patientId,
          status: updated.status,
          exitReason: input.exitReason,
          ...(refundNote ? { refundStatus: refundNote, prepaidPaymentId: existing.prepaidPaymentId } : {}),
        },
      },
    });
    return { ...updated, refundEligible: Boolean(refundNote) };
  });
}

export async function listCareConsents(actor: AuthenticatedUser, patientId?: string) {
  const verifiedActor = assertPermission(actor, "hic:read");
  const tenant = requireTenantContext(verifiedActor);
  const isDoctor = verifiedActor.role === "DOCTOR";
  const doctorId = verifiedActor.doctorId ?? "__unlinked_doctor__";
  return withTenantRead(tenant, async (tx) => {
    if (isDoctor && patientId) {
      await assertDoctorPatientCareRelationship(tx, verifiedActor, tenant, patientId);
    }
    return tx.careConsent.findMany({
      where: {
        ...(patientId ? { patientId } : {}),
        ...(isDoctor && !patientId
          ? {
              patient: {
                OR: [
                  { appointments: { some: { doctorId, status: { not: "CANCELLED" } } } },
                  { consultations: { some: { doctorId } } },
                  { admissions: { some: { attendingDoctorId: doctorId } } },
                ],
              },
            }
          : {}),
      },
      include: {
        careService: { select: { id: true, code: true, nameEn: true, nameHi: true, category: true } },
      },
      orderBy: [{ createdAt: "desc" }],
      take: 200,
    });
  });
}

export async function recordCareConsent(
  input: {
    patientId: string;
    careServiceId: string;
    version: string;
    language: "EN" | "HI";
    consentGiven: boolean;
    consentText: string;
    revokedReason?: string;
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "hic:consent_write");
  const tenant = requireTenantContext(verifiedActor);
  return withTenantTransaction(tenant, async (tx) => {
    await lockPatientForShare(tx, tenant, input.patientId);
    const patient = await tx.patient.findUnique({
      where: { id: input.patientId },
      select: { id: true, mergedIntoPatientId: true },
    });
    if (!patient) throw notFound("Patient not found in this facility");
    if (patient.mergedIntoPatientId) throw conflict("Cannot record consent for a merged patient record");

    const service = await tx.careService.findUnique({
      where: { id: input.careServiceId },
      select: { id: true, feePaise: true, code: true },
    });
    if (!service) throw notFound("Care service not found in this facility");

    const consentTextHash = createHash("sha256")
      .update(`${input.language}|${input.version}|${service.feePaise}|${input.consentText.trim()}`)
      .digest("hex");

    const now = new Date();
    const consent = await tx.careConsent.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        patientId: input.patientId,
        careServiceId: input.careServiceId,
        version: input.version,
        language: input.language,
        feePaiseDisclosed: service.feePaise,
        consentGiven: input.consentGiven,
        consentTextHash,
        recordedById: verifiedActor.id,
        consentedAt: input.consentGiven ? now : null,
        revokedAt: input.consentGiven ? null : now,
        revokedReason: input.consentGiven ? null : (input.revokedReason ?? "Patient declined or withdrew consent"),
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verifiedActor.id,
        action: input.consentGiven ? "CARE_CONSENT_GRANTED" : "CARE_CONSENT_REVOKED",
        entityType: "CareConsent",
        entityId: consent.id,
        details: {
          patientId: consent.patientId,
          serviceCode: service.code,
          language: consent.language,
          version: consent.version,
          feePaiseDisclosed: consent.feePaiseDisclosed,
          consentTextHash: consent.consentTextHash,
        },
      },
    });
    return consent;
  });
}

export async function listStalledReferralsReport(actor: AuthenticatedUser, hours = 24) {
  const verifiedActor = assertPermission(actor, "hic:read");
  const tenant = requireTenantContext(verifiedActor);
  const isDoctor = verifiedActor.role === "DOCTOR";
  const isReception = verifiedActor.role === "RECEPTION";
  const doctorId = verifiedActor.doctorId ?? "__unlinked_doctor__";
  const cutoff = new Date(Date.now() - Math.max(1, hours) * 3600 * 1000);
  return withTenantRead(tenant, async (tx) => {
    const raw = await tx.careReferral.findMany({
      where: {
        status: "OPEN",
        createdAt: { lt: cutoff },
        ...(isDoctor
          ? {
              OR: [
                { targetDoctorId: doctorId },
                { createdById: verifiedActor.id },
                {
                  patient: {
                    OR: [
                      { appointments: { some: { doctorId, status: { not: "CANCELLED" } } } },
                      { consultations: { some: { doctorId } } },
                      { admissions: { some: { attendingDoctorId: doctorId } } },
                    ],
                  },
                },
              ],
            }
          : {}),
      },
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        careService: { select: { id: true, code: true, nameEn: true, category: true } },
      },
      orderBy: [{ createdAt: "asc" }],
      take: 200,
    });
    const stalled = isReception
      ? raw.map((r) => ({ ...r, clinicalReason: "[Redacted — Clinical]" }))
      : raw;
    return { thresholdHours: hours, cutoffIso: cutoff.toISOString(), count: stalled.length, stalled };
  });
}
