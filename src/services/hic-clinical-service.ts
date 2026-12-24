import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Prisma, type CarePlanReviewDecision, type CareServiceCategory } from "@/generated/prisma/client";
import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { conflict, notFound } from "@/lib/errors";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import { lockPatientForShare } from "@/lib/db-locks";
import {
  SERVICE_CATEGORY_TO_CAPABILITY,
  assertPractitionerCapability,
} from "@/lib/hic-capabilities";
import {
  detectCarePlanConflicts,
  evaluateFoodAllergenSafety,
  evaluateInterventionsContraindications,
  evaluatePreventiveTriggers,
} from "@/lib/hic-safety";
import { assertDoctorPatientCareRelationship } from "./clinical-safety-service";
import { loadPractitionerContext } from "./hic-service";

function doctorPatientFilter(actor: AuthenticatedUser) {
  if (actor.role !== "DOCTOR") return undefined;
  const doctorId = actor.doctorId ?? "__unlinked_doctor__";
  return {
    OR: [
      { appointments: { some: { doctorId, status: { not: "CANCELLED" as const } } } },
      { consultations: { some: { doctorId } } },
      { admissions: { some: { attendingDoctorId: doctorId } } },
    ],
  };
}

function hashAccessCode(raw: string): string {
  return createHash("sha256").update(`hic-group-checkin:${raw}`).digest("hex");
}

function timingSafeHexEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

// =============================================================================
// Phase 19 — Nutrition & Dietetics + Versioned Append-Only Care Plans
// =============================================================================

export async function listDietaryAssessments(actor: AuthenticatedUser, patientId?: string) {
  const verifiedActor = assertPermission(actor, "hic:read");
  const tenant = requireTenantContext(verifiedActor);
  const careFilter = doctorPatientFilter(verifiedActor);
  return withTenantRead(tenant, async (tx) => {
    if (verifiedActor.role === "DOCTOR" && patientId) {
      await assertDoctorPatientCareRelationship(tx, verifiedActor, tenant, patientId);
    }
    return tx.dietaryAssessment.findMany({
      where: {
        ...(patientId ? { patientId } : {}),
        ...(careFilter && !patientId ? { patient: careFilter } : {}),
      },
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        author: { select: { id: true, name: true } },
      },
      orderBy: [{ createdAt: "desc" }],
      take: 100,
    });
  });
}

export async function createDietaryAssessment(
  input: {
    patientId: string;
    dietaryPattern: string;
    foodAllergens: string[];
    restrictions: string[];
    notes: string;
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "hic:plans_write");
  const tenant = requireTenantContext(verifiedActor);
  return withTenantTransaction(tenant, async (tx) => {
    const practitioner = await loadPractitionerContext(tx, tenant.facilityId, verifiedActor.id);
    assertPractitionerCapability(practitioner, "NUTRITION_PLAN_WRITE", tenant.facilityId);

    await lockPatientForShare(tx, tenant, input.patientId);
    const patient = await tx.patient.findUnique({
      where: { id: input.patientId },
      select: { id: true, mergedIntoPatientId: true },
    });
    if (!patient) throw notFound("Patient not found in this facility");
    if (patient.mergedIntoPatientId) throw conflict("Cannot record assessment for a merged patient");

    const assessment = await tx.dietaryAssessment.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        patientId: input.patientId,
        authorUserId: verifiedActor.id,
        dietaryPattern: input.dietaryPattern,
        foodAllergens: input.foodAllergens,
        restrictions: input.restrictions,
        notes: input.notes,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verifiedActor.id,
        action: "DIETARY_ASSESSMENT_CREATED",
        entityType: "DietaryAssessment",
        entityId: assessment.id,
        details: {
          patientId: input.patientId,
          allergenCount: input.foodAllergens.length,
        },
      },
    });
    return assessment;
  });
}

export async function listCarePlans(
  actor: AuthenticatedUser,
  filters?: { patientId?: string; serviceCategory?: CareServiceCategory }
) {
  const verifiedActor = assertPermission(actor, "hic:read");
  const tenant = requireTenantContext(verifiedActor);
  const careFilter = doctorPatientFilter(verifiedActor);
  return withTenantRead(tenant, async (tx) => {
    if (verifiedActor.role === "DOCTOR" && filters?.patientId) {
      await assertDoctorPatientCareRelationship(tx, verifiedActor, tenant, filters.patientId);
    }
    return tx.carePlan.findMany({
      where: {
        ...(filters?.patientId ? { patientId: filters.patientId } : {}),
        ...(filters?.serviceCategory ? { serviceCategory: filters.serviceCategory } : {}),
        ...(careFilter && !filters?.patientId ? { patient: careFilter } : {}),
      },
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        author: { select: { id: true, name: true } },
        items: { orderBy: { createdAt: "asc" } },
        reviews: {
          include: { reviewer: { select: { id: true, name: true } } },
          orderBy: { createdAt: "desc" },
        },
      },
      orderBy: [{ createdAt: "desc" }],
      take: 100,
    });
  });
}

export async function createCarePlan(
  input: {
    patientId: string;
    serviceCategory: CareServiceCategory;
    supersedesPlanId?: string | null;
    title: string;
    summary: string;
    items: Array<{
      itemType: string;
      label: string;
      guidance: string;
      frequency?: string | null;
      duration?: string | null;
    }>;
    foodConflictAck?: { acknowledged: true; reason: string; digest: string };
    physicianReviewAcknowledged?: boolean;
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "hic:plans_write");
  const tenant = requireTenantContext(verifiedActor);
  return withTenantTransaction(tenant, async (tx) => {
    const requiredCap = SERVICE_CATEGORY_TO_CAPABILITY[input.serviceCategory];
    const practitioner = await loadPractitionerContext(tx, tenant.facilityId, verifiedActor.id);
    const capCheck = assertPractitionerCapability(practitioner, requiredCap, tenant.facilityId);

    await lockPatientForShare(tx, tenant, input.patientId);
    const patient = await tx.patient.findUnique({
      where: { id: input.patientId },
      select: { id: true, mergedIntoPatientId: true },
    });
    if (!patient) throw notFound("Patient not found in this facility");
    if (patient.mergedIntoPatientId) throw conflict("Cannot create care plan for a merged patient");

    // Determine strictly linear append-only version chain (no branching forks)
    let version = 1;
    if (input.supersedesPlanId) {
      const prior = await tx.carePlan.findUnique({
        where: { id: input.supersedesPlanId },
        select: { id: true, patientId: true, serviceCategory: true, version: true },
      });
      if (!prior || prior.patientId !== input.patientId || prior.serviceCategory !== input.serviceCategory) {
        throw notFound("Superseded care plan not found for this patient/service");
      }
      const existingChild = await tx.carePlan.findFirst({
        where: { supersedesPlanId: input.supersedesPlanId },
        select: { id: true },
      });
      if (existingChild) {
        throw conflict(
          "This care plan version has already been superseded; chain from the latest version instead.",
          "PLAN_ALREADY_SUPERSEDED"
        );
      }
      version = prior.version + 1;
    }

    // Food allergen screening uses dedicated FOOD_ALLERGEN_SYNONYMS (never drug classes)
    const [latestDiet, patientAllergies, recentConsults] = await Promise.all([
      tx.dietaryAssessment.findFirst({
        where: { patientId: input.patientId },
        orderBy: { createdAt: "desc" },
        select: { foodAllergens: true },
      }),
      tx.patientAllergy.findMany({
        where: { patientId: input.patientId, status: "ACTIVE" },
        select: { substance: true },
      }),
      tx.consultation.findMany({
        where: { patientId: input.patientId },
        orderBy: { createdAt: "desc" },
        take: 50,
        select: {
          prescriptions: { select: { medicineName: true } },
        },
      }),
    ]);

    const recordedFoodAllergens = [
      ...(Array.isArray(latestDiet?.foodAllergens)
        ? latestDiet.foodAllergens.filter((x): x is string => typeof x === "string")
        : []),
      ...patientAllergies.map((a) => a.substance),
    ];

    const foodCheck = evaluateFoodAllergenSafety(recordedFoodAllergens, input.items);
    let foodConflictAcked = false;
    let foodConflictReason: string | null = null;
    if (foodCheck.hasConflict) {
      if (!input.foodConflictAck) {
        throw conflict(
          "Care plan triggers food allergen safety alerts. Clinician acknowledgement required.",
          "FOOD_ALLERGY_CONFLICT_REQUIRES_ACK",
          { digest: foodCheck.digest, alerts: foodCheck.alerts }
        );
      }
      if (input.foodConflictAck.digest !== foodCheck.digest) {
        throw conflict(
          "Food allergen acknowledgement digest is stale or does not match current items/allergens.",
          "FOOD_ACK_STALE_OR_MISMATCH",
          { digest: foodCheck.digest, alerts: foodCheck.alerts }
        );
      }
      foodConflictAcked = true;
      foodConflictReason = input.foodConflictAck.reason;
    }

    // Cross-professional conflict detector (flag ONLY — never modifies PrescriptionItem!)
    const activeMeds = recentConsults.flatMap((c) =>
      c.prescriptions.map((p) => p.medicineName)
    );
    const conflictFlags = detectCarePlanConflicts(activeMeds, input.items);
    const requiresPhysReview = conflictFlags.length > 0;
    if (requiresPhysReview && !input.physicianReviewAcknowledged) {
      throw conflict(
        "Cross-professional conflict flagged with active medications. Save as pending physician review after acknowledging flags.",
        "PLAN_REQUIRES_PHYSICIAN_REVIEW",
        { conflictFlags }
      );
    }

    const plan = await tx.carePlan.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        patientId: input.patientId,
        serviceCategory: input.serviceCategory,
        version,
        supersedesPlanId: input.supersedesPlanId ?? null,
        authorUserId: verifiedActor.id,
        authorCredentialId: capCheck.credentialId,
        title: input.title,
        summary: input.summary,
        reviewStatus: requiresPhysReview ? "PENDING_PHYSICIAN_REVIEW" : "DRAFT",
        requiresPhysReview,
        foodConflictAcked,
        foodConflictReason,
        foodConflictDetails: foodCheck.hasConflict ? (JSON.parse(JSON.stringify(foodCheck.alerts)) as Prisma.InputJsonValue) : Prisma.DbNull,
        conflictFlags: JSON.parse(JSON.stringify(conflictFlags)) as Prisma.InputJsonValue,
        items: {
          create: input.items.map((item) => ({
            organizationId: tenant.organizationId,
            facilityId: tenant.facilityId,
            itemType: item.itemType,
            label: item.label,
            guidance: item.guidance,
            frequency: item.frequency ?? null,
            duration: item.duration ?? null,
          })),
        },
      },
      include: { items: true },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verifiedActor.id,
        action: "CARE_PLAN_CREATED",
        entityType: "CarePlan",
        entityId: plan.id,
        details: {
          patientId: input.patientId,
          serviceCategory: input.serviceCategory,
          version,
          foodConflictAcked,
          requiresPhysReview,
          conflictCount: conflictFlags.length,
        },
      },
    });
    return plan;
  });
}

// =============================================================================
// Phase 20 — Yoga, Naturopathy, Physiotherapy & Group Sessions
// =============================================================================

export async function listPhysioYogaAssessments(actor: AuthenticatedUser, patientId?: string) {
  const verifiedActor = assertPermission(actor, "hic:read");
  const tenant = requireTenantContext(verifiedActor);
  const careFilter = doctorPatientFilter(verifiedActor);
  return withTenantRead(tenant, async (tx) => {
    if (verifiedActor.role === "DOCTOR" && patientId) {
      await assertDoctorPatientCareRelationship(tx, verifiedActor, tenant, patientId);
    }
    return tx.physioYogaAssessment.findMany({
      where: {
        ...(patientId ? { patientId } : {}),
        ...(careFilter && !patientId ? { patient: careFilter } : {}),
      },
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        author: { select: { id: true, name: true } },
      },
      orderBy: [{ createdAt: "desc" }],
      take: 100,
    });
  });
}

export async function createPhysioYogaAssessment(
  input: {
    patientId: string;
    serviceCategory: "PHYSIOTHERAPY_REHAB" | "YOGA_NATUROPATHY" | "LIFESTYLE_MANAGEMENT";
    conditionFlags: string[];
    proposedInterventions: string[];
    functionalNotes: string;
    contraindicationAck?: { acknowledged: true; reason: string; digest: string };
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "hic:plans_write");
  const tenant = requireTenantContext(verifiedActor);
  return withTenantTransaction(tenant, async (tx) => {
    const cap = SERVICE_CATEGORY_TO_CAPABILITY[input.serviceCategory];
    const practitioner = await loadPractitionerContext(tx, tenant.facilityId, verifiedActor.id);
    assertPractitionerCapability(practitioner, cap, tenant.facilityId);

    await lockPatientForShare(tx, tenant, input.patientId);
    const patient = await tx.patient.findUnique({
      where: { id: input.patientId },
      select: { id: true, mergedIntoPatientId: true },
    });
    if (!patient) throw notFound("Patient not found in this facility");
    if (patient.mergedIntoPatientId) throw conflict("Cannot record assessment for a merged patient");

    const screen = evaluateInterventionsContraindications(
      input.conditionFlags,
      input.proposedInterventions
    );
    let contraindicationAcked = false;
    let contraindicationReason: string | null = null;
    if (screen.hasContraindication) {
      if (!input.contraindicationAck || input.contraindicationAck.digest !== screen.digest) {
        throw conflict(
          "Condition-flag contraindication detected. Explicit practitioner acknowledgement required.",
          "CONTRAINDICATION_REQUIRES_ACK",
          { digest: screen.digest, alerts: screen.alerts }
        );
      }
      contraindicationAcked = true;
      contraindicationReason = input.contraindicationAck.reason;
    }

    const row = await tx.physioYogaAssessment.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        patientId: input.patientId,
        serviceCategory: input.serviceCategory,
        authorUserId: verifiedActor.id,
        conditionFlags: input.conditionFlags,
        proposedInterventions: input.proposedInterventions,
        functionalNotes: input.functionalNotes,
        contraindicationAcked,
        contraindicationReason,
        contraindicationDetails: screen.hasContraindication
          ? (JSON.parse(JSON.stringify(screen.alerts)) as Prisma.InputJsonValue)
          : Prisma.DbNull,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verifiedActor.id,
        action: "PHYSIO_YOGA_ASSESSMENT_CREATED",
        entityType: "PhysioYogaAssessment",
        entityId: row.id,
        details: {
          patientId: input.patientId,
          serviceCategory: input.serviceCategory,
          contraindicationAcked,
          alertCount: screen.alerts.length,
        },
      },
    });
    return row;
  });
}

export async function listGroupSessions(actor: AuthenticatedUser) {
  const verifiedActor = assertPermission(actor, "hic:read");
  const tenant = requireTenantContext(verifiedActor);
  const isDoctor = verifiedActor.role === "DOCTOR";
  const doctorId = verifiedActor.doctorId ?? "__unlinked_doctor__";
  return withTenantRead(tenant, async (tx) => {
    return tx.groupSession.findMany({
      where: isDoctor ? { doctorId } : undefined,
      include: {
        doctor: { select: { id: true, name: true, practitionerType: true } },
        attendees: {
          select: {
            id: true,
            patientId: true,
            checkedInAt: true,
            patient: { select: { id: true, uhid: true, fullName: true } },
          },
        },
      },
      orderBy: [{ scheduledAt: "desc" }],
      take: 100,
    });
  });
}

export async function createGroupSession(
  input: {
    serviceCategory: CareServiceCategory;
    doctorId: string;
    title: string;
    scheduledAt: string;
    maxAttendees: number;
    patientIds: string[];
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "hic:group_manage");
  const tenant = requireTenantContext(verifiedActor);
  return withTenantTransaction(tenant, async (tx) => {
    const doctor = await tx.doctor.findUnique({
      where: { id: input.doctorId },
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
          where: { facilityId: tenant.facilityId },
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
    if (!doctor || !doctor.active) throw notFound("Practitioner not found or inactive");
    assertPractitionerCapability(
      {
        doctorId: doctor.id,
        facilityId: doctor.facilityId,
        practitionerType: doctor.practitionerType,
        active: doctor.active,
        legacyGrandfathered: doctor.legacyGrandfathered,
        legacyGrandfatheredAt: doctor.legacyGrandfatheredAt,
        legacyGrandfatheredUntil: doctor.legacyGrandfatheredUntil,
        legacyGrandfatheredApprovedById: doctor.legacyGrandfatheredApprovedById,
        credentials: doctor.credentials,
      },
      "GROUP_SESSION_LEAD",
      tenant.facilityId
    );

    const uniquePatients = [...new Set(input.patientIds)];
    if (uniquePatients.length > input.maxAttendees) {
      throw conflict("Enrolled patient count exceeds maxAttendees");
    }

    const session = await tx.groupSession.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        serviceCategory: input.serviceCategory,
        doctorId: input.doctorId,
        title: input.title,
        scheduledAt: new Date(input.scheduledAt),
        maxAttendees: input.maxAttendees,
      },
    });

    // Opaque 64-hex hashed QR check-in codes returned ONCE at creation (never stored plaintext!)
    const issuedPasses: Array<{ patientId: string; accessCode: string }> = [];
    for (const patientId of uniquePatients) {
      await lockPatientForShare(tx, tenant, patientId);
      const exists = await tx.patient.findUnique({
        where: { id: patientId },
        select: { id: true, mergedIntoPatientId: true },
      });
      if (!exists || exists.mergedIntoPatientId) continue;

      const rawCode = randomBytes(24).toString("hex");
      const hash = hashAccessCode(rawCode);
      await tx.groupSessionAttendee.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          groupSessionId: session.id,
          patientId,
          accessCodeHash: hash,
        },
      });
      issuedPasses.push({ patientId, accessCode: rawCode });
    }

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verifiedActor.id,
        action: "GROUP_SESSION_CREATED",
        entityType: "GroupSession",
        entityId: session.id,
        details: {
          serviceCategory: session.serviceCategory,
          attendeeCount: issuedPasses.length,
        },
      },
    });
    return { session, issuedPasses };
  });
}

export async function checkInGroupAttendee(
  sessionId: string,
  accessCode: string,
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "hic:group_manage");
  const tenant = requireTenantContext(verifiedActor);
  return withTenantTransaction(tenant, async (tx) => {
    const session = await tx.groupSession.findUnique({
      where: { id: sessionId },
      select: { id: true, status: true, rosterLockedAt: true },
    });
    if (!session) throw notFound("Group session not found");
    if (session.status === "LOCKED" || session.rosterLockedAt) {
      throw conflict("Group session roster is locked", "ROSTER_LOCKED");
    }

    const candidateHash = hashAccessCode(accessCode.trim());
    const attendees = await tx.groupSessionAttendee.findMany({
      where: { groupSessionId: sessionId },
      select: { id: true, accessCodeHash: true, checkedInAt: true, patientId: true },
    });
    const matched = attendees.find((a) => timingSafeHexEquals(a.accessCodeHash, candidateHash));
    if (!matched) throw notFound("Invalid check-in QR pass for this group session");
    if (matched.checkedInAt) {
      return { attendeeId: matched.id, alreadyCheckedIn: true, checkedInAt: matched.checkedInAt };
    }

    const updated = await tx.groupSessionAttendee.update({
      where: { id: matched.id },
      data: { checkedInAt: new Date() },
      select: { id: true, checkedInAt: true, patientId: true },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verifiedActor.id,
        action: "GROUP_SESSION_CHECK_IN",
        entityType: "GroupSession",
        entityId: sessionId,
        details: { attendeeId: updated.id },
      },
    });
    return { attendeeId: updated.id, alreadyCheckedIn: false, checkedInAt: updated.checkedInAt };
  });
}

export async function lockGroupSessionRoster(sessionId: string, actor: AuthenticatedUser) {
  const verifiedActor = assertPermission(actor, "hic:group_manage");
  const tenant = requireTenantContext(verifiedActor);
  return withTenantTransaction(tenant, async (tx) => {
    const session = await tx.groupSession.findUnique({
      where: { id: sessionId },
      select: { id: true, status: true, rosterLockedAt: true },
    });
    if (!session) throw notFound("Group session not found");
    if (session.status === "LOCKED" || session.rosterLockedAt) {
      throw conflict("Group session roster is already locked", "ROSTER_LOCKED");
    }
    const updated = await tx.groupSession.update({
      where: { id: sessionId },
      data: { status: "LOCKED", rosterLockedAt: new Date() },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verifiedActor.id,
        action: "GROUP_SESSION_ROSTER_LOCKED",
        entityType: "GroupSession",
        entityId: updated.id,
        details: { rosterLockedAt: updated.rosterLockedAt?.toISOString() ?? null },
      },
    });
    return updated;
  });
}

// =============================================================================
// Phase 22 — Cross-Professional Reviews & Deterministic Preventive Triggers
// =============================================================================

export async function listCarePlanReviews(actor: AuthenticatedUser, carePlanId?: string) {
  const verifiedActor = assertPermission(actor, "hic:read");
  const tenant = requireTenantContext(verifiedActor);
  const careFilter = doctorPatientFilter(verifiedActor);
  return withTenantRead(tenant, async (tx) => {
    return tx.carePlanReview.findMany({
      where: {
        ...(carePlanId ? { carePlanId } : {}),
        ...(careFilter ? { carePlan: { patient: careFilter } } : {}),
      },
      include: {
        carePlan: { select: { id: true, title: true, serviceCategory: true, version: true, patientId: true } },
        reviewer: { select: { id: true, name: true } },
      },
      orderBy: [{ createdAt: "desc" }],
      take: 100,
    });
  });
}

export async function submitCarePlanReview(
  input: {
    carePlanId: string;
    decision: CarePlanReviewDecision;
    reviewNotes: string;
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "hic:plans_review");
  const tenant = requireTenantContext(verifiedActor);
  return withTenantTransaction(tenant, async (tx) => {
    const practitioner = await loadPractitionerContext(tx, tenant.facilityId, verifiedActor.id);
    assertPractitionerCapability(practitioner, "CARE_PLAN_PHYSICIAN_REVIEW", tenant.facilityId);

    const plan = await tx.carePlan.findUnique({
      where: { id: input.carePlanId },
      select: { id: true, patientId: true, conflictFlags: true },
    });
    if (!plan) throw notFound("Care plan not found in this facility");

    // Append-only CarePlanReview row (never mutates PrescriptionItem or auto-resolves conflicts)
    const review = await tx.carePlanReview.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        carePlanId: input.carePlanId,
        reviewerUserId: verifiedActor.id,
        decision: input.decision,
        conflictFlags: (plan.conflictFlags ?? []) as Prisma.InputJsonValue,
        reviewNotes: input.reviewNotes,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verifiedActor.id,
        action: "CARE_PLAN_REVIEWED",
        entityType: "CarePlanReview",
        entityId: review.id,
        details: {
          carePlanId: input.carePlanId,
          patientId: plan.patientId,
          decision: input.decision,
        },
      },
    });
    return review;
  });
}

export async function getPreventiveTriggersForPatient(
  actor: AuthenticatedUser,
  patientId: string,
  opts?: { sedentary?: boolean; mhScreenRequested?: boolean }
) {
  const verifiedActor = assertPermission(actor, "hic:read");
  const tenant = requireTenantContext(verifiedActor);
  return withTenantRead(tenant, async (tx) => {
    if (verifiedActor.role === "DOCTOR") {
      await assertDoctorPatientCareRelationship(tx, verifiedActor, tenant, patientId);
    }
    const patient = await tx.patient.findUnique({
      where: { id: patientId },
      select: { id: true, ageYears: true },
    });
    if (!patient) throw notFound("Patient not found");
    const latestVital = await tx.patientVital.findFirst({
      where: { patientId },
      orderBy: { recordedAt: "desc" },
      select: { weightGrams: true, heightCmTenths: true },
    });
    return evaluatePreventiveTriggers({
      ageYears: patient.ageYears,
      weightGrams: latestVital?.weightGrams ?? null,
      heightCmTenths: latestVital?.heightCmTenths ?? null,
      sedentary: opts?.sedentary,
      mentalHealthScreenRequested: opts?.mhScreenRequested,
    });
  });
}
