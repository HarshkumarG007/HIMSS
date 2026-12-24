import type { TeleconsultStatus } from "@/generated/prisma/client";
import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import { conflict, notFound } from "@/lib/errors";

export async function listTeleconsultSessions(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "consultations:read");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, (tx) =>
    tx.teleconsultSession.findMany({
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        doctor: { select: { id: true, name: true, speciality: true } },
      },
      orderBy: [{ createdAt: "desc" }],
      take: 100,
    })
  );
}

export async function createTeleconsultSession(
  input: { patientId: string; doctorId: string; meetingUrl?: string; notes?: string },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "appointments:write");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    const [patient, doctor] = await Promise.all([
      tx.patient.findFirst({ where: { id: input.patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId }, select: { id: true, uhid: true } }),
      tx.doctor.findFirst({ where: { id: input.doctorId, organizationId: tenant.organizationId, facilityId: tenant.facilityId }, select: { id: true, name: true } }),
    ]);
    if (!patient) throw notFound("Patient not found");
    if (!doctor) throw notFound("Doctor not found");

    const session = await tx.teleconsultSession.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        patientId: patient.id,
        doctorId: doctor.id,
        meetingUrl: input.meetingUrl || null,
        notes: input.notes || null,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "TELECONSULT_SCHEDULED",
        entityType: "TeleconsultSession",
        entityId: session.id,
        details: { uhid: patient.uhid, doctorId: doctor.id, hasHttpsUrl: Boolean(session.meetingUrl) },
      },
    });
    return session;
  });
}

const TELE_TRANSITIONS: Record<TeleconsultStatus, readonly TeleconsultStatus[]> = {
  SCHEDULED: ["CONSENTED", "IN_PROGRESS", "CANCELLED"],
  CONSENTED: ["IN_PROGRESS", "CANCELLED"],
  IN_PROGRESS: ["COMPLETED", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
};

export async function transitionTeleconsultSession(
  sessionId: string,
  input: {
    status: Exclude<TeleconsultStatus, "SCHEDULED">;
    patientConsentGiven?: boolean;
    identityVerified?: boolean;
    guidelinesChecked?: boolean;
    notes?: string;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "consultations:write");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    const existing = await tx.teleconsultSession.findFirst({
      where: { id: sessionId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
    });
    if (!existing) throw notFound("Telemedicine session not found");
    if (!TELE_TRANSITIONS[existing.status].includes(input.status)) {
      throw conflict(`Invalid teleconsult transition ${existing.status} -> ${input.status}`, "INVALID_TELECONSULT_TRANSITION");
    }

    const consent = input.patientConsentGiven ?? existing.patientConsentGiven;
    const idOk = input.identityVerified ?? existing.identityVerified;
    const guideOk = input.guidelinesChecked ?? existing.guidelinesChecked;

    if ((input.status === "IN_PROGRESS" || input.status === "COMPLETED") && (!consent || !idOk || !guideOk)) {
      throw conflict(
        "TPG 2020 checklist incomplete: patient consent, identity verification, and guidelines confirmation required before starting.",
        "TELECONSULT_CHECKLIST_INCOMPLETE"
      );
    }

    const updated = await tx.teleconsultSession.update({
      where: { id: existing.id },
      data: {
        status: input.status,
        patientConsentGiven: consent,
        identityVerified: idOk,
        guidelinesChecked: guideOk,
        ...(input.notes ? { notes: input.notes } : {}),
        ...(input.status === "IN_PROGRESS" ? { startedAt: new Date() } : {}),
        ...(input.status === "COMPLETED" ? { endedAt: new Date() } : {}),
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: `TELECONSULT_${input.status}`,
        entityType: "TeleconsultSession",
        entityId: existing.id,
        details: { from: existing.status, to: input.status },
      },
    });
    return updated;
  });
}
