import { createHash } from "node:crypto";
import { withMentalHealthTransaction, withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { conflict, forbidden, notFound } from "@/lib/errors";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import { lockPatientForShare } from "@/lib/db-locks";
import {
  assertPractitionerCapability,
  describeMentalHealthTier,
  evaluatePractitionerCapability,
} from "@/lib/hic-capabilities";
import { WELLNESS_SCREENING_DISCLAIMER } from "@/lib/hic-safety";
import { assertDoctorPatientCareRelationship } from "./clinical-safety-service";
import { loadPractitionerContext } from "./hic-service";

/**
 * Phase 21 — Confidential Mental Health Records Service (ADR-032, CH-16, CH-17).
 *
 * MANDATORY PRIVACY & SAFETY INVARIANTS:
 *  - Every read/write of `MentalHealthNote` MUST execute inside `withMentalHealthTransaction(tenant, ...)`
 *    so PostgreSQL restrictive FORCE RLS checks `app.current_doctor_id` OR an active, unrevoked,
 *    unexpired `MentalHealthAccessGrant`.
 *  - Zero standing `ADMIN` `SELECT` access over note bodies (RBAC + PostgreSQL RLS).
 *  - Audit logs record ONLY IDs and SHA-256 content hashes — NEVER note body text.
 *  - `WellnessAssessment` stores ONLY instrument code, version, total score, screening band,
 *    and `"Screening band, not diagnosis."` — ZERO copyrighted PHQ-9 / GAD-7 item text.
 *  - Crisis flags fail closed with `409 ESCALATION_REQUIRED` unless escalation outcome and
 *    responsible clinician are recorded.
 */

function sha256Hex(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

export async function listMentalHealthNotes(
  actor: AuthenticatedUser,
  patientId?: string,
  auditAction: "MH_NOTE_READ" | "MH_NOTE_EXPORT" = "MH_NOTE_READ"
) {
  const verifiedActor = assertPermission(actor, "hic:mental_health_read");
  const tenant = requireTenantContext(verifiedActor);

  return withMentalHealthTransaction(tenant, async (tx) => {
    const notes = await tx.mentalHealthNote.findMany({
      where: patientId ? { patientId } : undefined,
      select: {
        id: true,
        patientId: true,
        doctorId: true,
        authorUserId: true,
        supersedesNoteId: true,
        noteBody: true,
        contentSha256: true,
        crisisFlag: true,
        escalationOutcome: true,
        escalatedToUserId: true,
        escalatedAt: true,
        createdAt: true,
      },
      orderBy: [{ createdAt: "desc" }],
      take: 100,
    });

    // Record IDs + SHA-256 hashes ONLY (zero note body text in immutable AuditLog!)
    if (notes.length > 0) {
      await tx.auditLog.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId: verifiedActor.id,
          action: auditAction,
          entityType: "MentalHealthNote",
          entityId: patientId ?? "batch",
          details: {
            noteCount: notes.length,
            noteRefs: notes.map((n) => ({
              id: n.id,
              sha256: n.contentSha256,
            })),
          },
        },
      });
    }

    return notes;
  });
}

export async function createMentalHealthNote(
  input: {
    patientId: string;
    supersedesNoteId?: string | null;
    noteBody: string;
    crisisFlag: boolean;
    escalationOutcome?: string;
    escalatedToUserId?: string;
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "hic:mental_health_write");
  const tenant = requireTenantContext(verifiedActor);

  if (
    input.crisisFlag &&
    (!input.escalationOutcome || input.escalationOutcome.trim().length < 5 || !input.escalatedToUserId)
  ) {
    throw conflict(
      "Crisis-flagged mental health note requires documented escalationOutcome and escalatedToUserId.",
      "ESCALATION_REQUIRED"
    );
  }

  return withMentalHealthTransaction(tenant, async (tx) => {
    const practitioner = await loadPractitionerContext(tx, tenant.facilityId, verifiedActor.id);
    if (!practitioner) {
      throw forbidden("Only a linked practitioner profile may author mental health notes");
    }
    const capCheck = assertPractitionerCapability(
      practitioner,
      "MENTAL_HEALTH_THERAPY_NOTES",
      tenant.facilityId
    );

    if (tenant.doctorId && tenant.doctorId !== practitioner.doctorId) {
      throw forbidden("Session doctor context mismatch");
    }

    await lockPatientForShare(tx, tenant, input.patientId);
    const patient = await tx.patient.findUnique({
      where: { id: input.patientId },
      select: { id: true, mergedIntoPatientId: true },
    });
    if (!patient) throw notFound("Patient not found in this facility");
    if (patient.mergedIntoPatientId) throw conflict("Cannot create note for a merged patient record");

    if (input.supersedesNoteId) {
      const prior = await tx.mentalHealthNote.findUnique({
        where: { id: input.supersedesNoteId },
        select: { id: true, patientId: true },
      });
      if (!prior || prior.patientId !== input.patientId) {
        throw notFound("Prior mental health note not found or inaccessible");
      }
    }

    if (input.escalatedToUserId) {
      if (input.escalatedToUserId === verifiedActor.id) {
        throw conflict(
          "Crisis-flagged note cannot be self-escalated. Select an independent active clinician.",
          "ESCALATION_REQUIRED"
        );
      }
      const targetUser = await tx.user.findUnique({
        where: { id: input.escalatedToUserId },
        select: { id: true, active: true, role: true },
      });
      if (!targetUser || !targetUser.active || targetUser.role !== "DOCTOR") {
        throw notFound("Active clinical escalation target (DOCTOR) not found");
      }
    }

    const bodyTrimmed = input.noteBody.trim();
    const contentSha256 = sha256Hex(bodyTrimmed);

    const note = await tx.mentalHealthNote.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        patientId: input.patientId,
        doctorId: practitioner.doctorId,
        authorUserId: verifiedActor.id,
        supersedesNoteId: input.supersedesNoteId ?? null,
        noteBody: bodyTrimmed,
        contentSha256,
        crisisFlag: input.crisisFlag,
        escalationOutcome: input.crisisFlag ? input.escalationOutcome!.trim() : null,
        escalatedToUserId: input.crisisFlag ? input.escalatedToUserId! : null,
        escalatedAt: input.crisisFlag ? new Date() : null,
      },
      select: {
        id: true,
        patientId: true,
        doctorId: true,
        supersedesNoteId: true,
        contentSha256: true,
        crisisFlag: true,
        escalationOutcome: true,
        escalatedToUserId: true,
        escalatedAt: true,
        createdAt: true,
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verifiedActor.id,
        action: input.supersedesNoteId ? "MH_NOTE_AMEND" : "MH_NOTE_CREATE",
        entityType: "MentalHealthNote",
        entityId: note.id,
        details: {
          patientId: note.patientId,
          contentSha256,
          crisisFlag: note.crisisFlag,
          authorTier: describeMentalHealthTier(capCheck.credentialType),
        },
      },
    });

    return {
      ...note,
      authorTier: describeMentalHealthTier(capCheck.credentialType),
    };
  });
}

export async function listMentalHealthGrants(actor: AuthenticatedUser, patientId?: string) {
  const verifiedActor = assertPermission(actor, "hic:mh_grant_manage");
  const tenant = requireTenantContext(verifiedActor);
  const isDoctor = verifiedActor.role === "DOCTOR";
  return withTenantRead(tenant, async (tx) => {
    if (isDoctor && patientId) {
      await assertDoctorPatientCareRelationship(tx, verifiedActor, tenant, patientId);
    }
    return tx.mentalHealthAccessGrant.findMany({
      where: {
        ...(patientId ? { patientId } : {}),
        ...(isDoctor
          ? {
              OR: [
                { grantedByUserId: verifiedActor.id },
                { granteeUserId: verifiedActor.id },
              ],
            }
          : {}),
      },
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        grantee: { select: { id: true, name: true, role: true } },
        grantedBy: { select: { id: true, name: true } },
      },
      orderBy: [{ createdAt: "desc" }],
      take: 100,
    });
  });
}

export async function createMentalHealthGrant(
  input: {
    patientId: string;
    granteeUserId: string;
    justification: string;
    durationHours: number;
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "hic:mh_grant_manage");
  const tenant = requireTenantContext(verifiedActor);

  // CH-16: Strictly prohibit self-grant break-glass bypass at app layer (and DB CHECK/RLS).
  if (input.granteeUserId === verifiedActor.id) {
    throw forbidden("Self-granting mental health break-glass access is strictly prohibited");
  }

  return withTenantTransaction(tenant, async (tx) => {
    if (verifiedActor.role === "DOCTOR") {
      const issuer = await loadPractitionerContext(tx, tenant.facilityId, verifiedActor.id);
      const hasMhCred = evaluatePractitionerCapability(
        issuer,
        "MENTAL_HEALTH_THERAPY_NOTES",
        tenant.facilityId
      ).allowed;
      if (!hasMhCred) {
        await assertDoctorPatientCareRelationship(tx, verifiedActor, tenant, input.patientId);
      }
    }

    await lockPatientForShare(tx, tenant, input.patientId);
    const patient = await tx.patient.findUnique({
      where: { id: input.patientId },
      select: { id: true },
    });
    if (!patient) throw notFound("Patient not found in this facility");

    const grantee = await tx.user.findUnique({
      where: { id: input.granteeUserId },
      select: { id: true, active: true, role: true },
    });
    if (!grantee || !grantee.active) throw notFound("Grantee user not found or inactive");
    if (grantee.role !== "DOCTOR") {
      throw conflict("Break-glass mental health access grants may only target active DOCTOR accounts");
    }

    const granteePractitioner = await loadPractitionerContext(
      tx,
      tenant.facilityId,
      input.granteeUserId
    );
    const granteeEligible =
      evaluatePractitionerCapability(granteePractitioner, "MENTAL_HEALTH_THERAPY_NOTES", tenant.facilityId).allowed ||
      evaluatePractitionerCapability(granteePractitioner, "ALLOPATHIC_PRESCRIBE", tenant.facilityId).allowed;
    if (!granteeEligible) {
      throw conflict(
        "Grantee clinician must hold an active verified mental-health or allopathic credential.",
        "CREDENTIAL_UNVERIFIED"
      );
    }

    const grantedAt = new Date();
    const expiresAt = new Date(
      grantedAt.getTime() + Math.min(Math.max(input.durationHours, 1), 72) * 3600 * 1000
    );

    const grant = await tx.mentalHealthAccessGrant.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        patientId: input.patientId,
        granteeUserId: input.granteeUserId,
        grantedByUserId: verifiedActor.id,
        justification: input.justification,
        grantedAt,
        expiresAt,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verifiedActor.id,
        action: "MH_BREAK_GLASS_GRANT_CREATED",
        entityType: "MentalHealthAccessGrant",
        entityId: grant.id,
        details: {
          patientId: grant.patientId,
          granteeUserId: grant.granteeUserId,
          expiresAt: expiresAt.toISOString(),
          justificationSha256: sha256Hex(input.justification),
        },
      },
    });
    return grant;
  });
}

export async function revokeMentalHealthGrant(grantId: string, actor: AuthenticatedUser) {
  const verifiedActor = assertPermission(actor, "hic:mh_grant_manage");
  const tenant = requireTenantContext(verifiedActor);
  return withTenantTransaction(tenant, async (tx) => {
    const existing = await tx.mentalHealthAccessGrant.findUnique({
      where: { id: grantId },
      select: {
        id: true,
        revokedAt: true,
        patientId: true,
        granteeUserId: true,
        grantedByUserId: true,
      },
    });
    if (!existing) throw notFound("Access grant not found in this facility");
    if (
      verifiedActor.role !== "ADMIN" &&
      verifiedActor.role !== "PRIVACY_OFFICER" &&
      existing.grantedByUserId !== verifiedActor.id
    ) {
      throw forbidden("Only the issuing clinician, ADMIN, or PRIVACY_OFFICER may revoke this grant");
    }
    if (existing.revokedAt) {
      throw conflict("Access grant is already revoked");
    }
    const updated = await tx.mentalHealthAccessGrant.update({
      where: { id: grantId },
      data: { revokedAt: new Date(), revokedByUserId: verifiedActor.id },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verifiedActor.id,
        action: "MH_BREAK_GLASS_GRANT_REVOKED",
        entityType: "MentalHealthAccessGrant",
        entityId: updated.id,
        details: {
          patientId: existing.patientId,
          granteeUserId: existing.granteeUserId,
        },
      },
    });
    return updated;
  });
}

export async function listWellnessAssessments(actor: AuthenticatedUser, patientId?: string) {
  const verifiedActor = assertPermission(actor, "hic:mental_health_read");
  const tenant = requireTenantContext(verifiedActor);
  const doctorId = verifiedActor.doctorId ?? "__unlinked_doctor__";
  return withTenantRead(tenant, async (tx) => {
    if (verifiedActor.role === "DOCTOR" && patientId) {
      await assertDoctorPatientCareRelationship(tx, verifiedActor, tenant, patientId);
    }
    return tx.wellnessAssessment.findMany({
      where: {
        ...(patientId ? { patientId } : {}),
        ...(verifiedActor.role === "DOCTOR" && !patientId
          ? {
              OR: [
                { authorUserId: verifiedActor.id },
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
        author: { select: { id: true, name: true } },
      },
      orderBy: [{ createdAt: "desc" }],
      take: 100,
    });
  });
}

export async function recordWellnessAssessment(
  input: {
    patientId: string;
    instrumentCode: string;
    instrumentVersion: string;
    language: "EN" | "HI";
    totalScore: number;
    screeningBand: string;
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "hic:mental_health_write");
  const tenant = requireTenantContext(verifiedActor);
  return withTenantTransaction(tenant, async (tx) => {
    const practitioner = await loadPractitionerContext(tx, tenant.facilityId, verifiedActor.id);
    assertPractitionerCapability(
      practitioner,
      "MENTAL_HEALTH_WELLNESS_COUNSELLING",
      tenant.facilityId
    );

    await lockPatientForShare(tx, tenant, input.patientId);
    const patient = await tx.patient.findUnique({
      where: { id: input.patientId },
      select: { id: true, mergedIntoPatientId: true },
    });
    if (!patient) throw notFound("Patient not found in this facility");
    if (patient.mergedIntoPatientId) throw conflict("Cannot record assessment for a merged patient");

    // Stores code, version, total score, screening band, and mandatory non-diagnostic disclaimer ONLY.
    // Zero copyrighted questionnaire item text is stored anywhere.
    const row = await tx.wellnessAssessment.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        patientId: input.patientId,
        authorUserId: verifiedActor.id,
        instrumentCode: input.instrumentCode,
        instrumentVersion: input.instrumentVersion,
        language: input.language,
        totalScore: input.totalScore,
        screeningBand: input.screeningBand,
        disclaimer: WELLNESS_SCREENING_DISCLAIMER,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verifiedActor.id,
        action: "WELLNESS_ASSESSMENT_RECORDED",
        entityType: "WellnessAssessment",
        entityId: row.id,
        details: {
          patientId: input.patientId,
          instrumentCode: input.instrumentCode,
          instrumentVersion: input.instrumentVersion,
          screeningBand: input.screeningBand,
        },
      },
    });
    return row;
  });
}
