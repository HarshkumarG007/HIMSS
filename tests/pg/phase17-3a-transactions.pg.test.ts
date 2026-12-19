import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPgPrismaClient } from "@/lib/prisma-factory";
import { hashPassword } from "@/lib/password";
import type { AuthenticatedUser } from "@/lib/rbac";
import { recordPatientAllergy } from "@/services/clinical-safety-service";
import { saveConsultation } from "@/services/consultation-service";
import {
  callNextToken,
  issueTokenForSlot,
  transitionQueueToken,
} from "@/services/queue-service";
import {
  acceptWaitlistOffer,
  cancelWaitlistEntry,
  createWaitlistEntry,
} from "@/services/waitlist-service";
import { assertSafePgTestDatabaseUrl, createTestPrismaClient, runWithBarrier } from "./pg-test-helper";

assertSafePgTestDatabaseUrl();

const ownerPrisma = createTestPrismaClient({ max: 4 });
let appPrisma!: PrismaClient;

const tag = randomUUID().slice(0, 8);
const orgId = `org_p173a_${tag}`;
const facId = `fac_p173a_${tag}`;
const depId = `dep_p173a_${tag}`;

let admin!: AuthenticatedUser;
let reception!: AuthenticatedUser;
let doctor!: AuthenticatedUser;
let docId = "";
let todayLocal = "";
let patIds: string[] = [];
let slotSingleId = "";
let slotCancelRaceId = "";
let slotExpiredId = "";
let slotConsultId = "";
let slotDupLinkId = "";

describe("Phase 17.3-A — Transactional Integrity (Real PostgreSQL)", () => {
  beforeAll(async () => {
    const explicitApp = process.env.PG_APP_TEST_DATABASE_URL;
    if (!explicitApp) throw new Error("Set PG_APP_TEST_DATABASE_URL");
    appPrisma = createPgPrismaClient(explicitApp, { max: 4, connectionTimeoutMillis: 5_000 });
    const pwHash = await hashPassword("P173ATest@123");
    todayLocal = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());

    await ownerPrisma.$transaction(async (tx) => {
      await tx.organization.create({
        data: { id: orgId, slug: `p173a-${tag}`, name: "P17.3-A Hospital" },
      });
      await tx.facility.create({
        data: { id: facId, organizationId: orgId, code: `P173${tag.slice(0, 3).toUpperCase()}`, name: "P17.3-A Campus", timezone: "Asia/Kolkata" },
      });
      await tx.department.create({
        data: { id: depId, organizationId: orgId, facilityId: facId, code: "MED", name: "Internal Medicine" },
      });
      await tx.priorityPolicy.create({
        data: { organizationId: orgId, facilityId: facId, departmentId: depId, maxConsecutiveOnsite: 2 },
      });

      const uAdm = await tx.user.create({ data: { name: "P173A Adm", email: `p173a.adm.${tag}@hims.test`, passwordHash: pwHash, role: "ADMIN" } });
      const uRec = await tx.user.create({ data: { name: "P173A Rec", email: `p173a.rec.${tag}@hims.test`, passwordHash: pwHash, role: "RECEPTION" } });
      const uDoc = await tx.user.create({ data: { name: "P173A Doc", email: `p173a.doc.${tag}@hims.test`, passwordHash: pwHash, role: "DOCTOR" } });
      const doc = await tx.doctor.create({
        data: {
          organizationId: orgId, facilityId: facId, departmentId: depId, userId: uDoc.id,
          name: "Dr. Atomic", department: "Internal Medicine", speciality: "IM",
          phone: "+91-9000400001", email: `p173a.dr.${tag}@hims.test`, availability: "Mon-Sat",
        },
      });
      docId = doc.id;

      await tx.facilityMembership.createMany({
        data: [
          { userId: uAdm.id, organizationId: orgId, facilityId: facId, role: "ADMIN" },
          { userId: uRec.id, organizationId: orgId, facilityId: facId, role: "RECEPTION" },
          { userId: uDoc.id, organizationId: orgId, facilityId: facId, role: "DOCTOR" },
        ],
      });

      const createdPats: string[] = [];
      for (let i = 0; i < 8; i++) {
        const p = await tx.patient.create({
          data: {
            organizationId: orgId, facilityId: facId, uhid: `P173A-${tag}-${i}`,
            fullName: `Atomic Patient ${i}`, ageYears: 36 + i, gender: i % 2 === 0 ? "FEMALE" : "MALE",
            phone: `+91-981140000${i}`, address: "Tx Integrity Lane",
            emergencyContactName: "Kin", emergencyContactPhone: "+91-9811499999",
          },
        });
        createdPats.push(p.id);
      }
      patIds = createdPats;

      const mkSlot = (startIso: string, endIso: string, cap: number) =>
        tx.slotInstance.create({
          data: {
            organizationId: orgId, facilityId: facId, departmentId: depId, doctorId: doc.id,
            serviceDateLocal: todayLocal, timezone: "Asia/Kolkata",
            startAt: new Date(startIso), endAt: new Date(endIso),
            effectiveCapacity: cap, onsiteQuota: 0, followupQuota: 0, remoteQuota: 0,
            releaseAt: new Date("2020-01-01T00:00:00.000Z"), status: "OPEN",
          },
        });
      slotSingleId = (await mkSlot("2026-12-27T04:00:00.000Z", "2026-12-27T04:30:00.000Z", 1)).id;
      slotCancelRaceId = (await mkSlot("2026-12-27T04:30:00.000Z", "2026-12-27T05:00:00.000Z", 1)).id;
      slotExpiredId = (await mkSlot("2026-12-27T05:00:00.000Z", "2026-12-27T05:30:00.000Z", 1)).id;
      slotConsultId = (await mkSlot("2026-12-27T05:30:00.000Z", "2026-12-27T06:00:00.000Z", 5)).id;
      slotDupLinkId = (await mkSlot("2026-12-27T06:00:00.000Z", "2026-12-27T06:30:00.000Z", 2)).id;

      admin = { id: uAdm.id, name: uAdm.name, email: uAdm.email, role: "ADMIN", active: true, organizationId: orgId, facilityId: facId };
      reception = { id: uRec.id, name: uRec.name, email: uRec.email, role: "RECEPTION", active: true, organizationId: orgId, facilityId: facId };
      doctor = { id: uDoc.id, name: uDoc.name, email: uDoc.email, role: "DOCTOR", active: true, doctorId: doc.id, organizationId: orgId, facilityId: facId };
    });
  });

  afterAll(async () => {
    try {
      await ownerPrisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
        await tx.auditLog.deleteMany({ where: { organizationId: orgId } });
        await tx.notificationDelivery.deleteMany({ where: { organizationId: orgId } });
        await tx.queueEvent.deleteMany({ where: { organizationId: orgId } });
        await tx.waitlistEntry.deleteMany({ where: { organizationId: orgId } });
        await tx.prescriptionItem.deleteMany({ where: { organizationId: orgId } });
        await tx.consultation.deleteMany({ where: { organizationId: orgId } });
        await tx.patientAllergy.deleteMany({ where: { organizationId: orgId } });
        await tx.queueToken.deleteMany({ where: { organizationId: orgId } });
        await tx.appointment.deleteMany({ where: { organizationId: orgId } });
        await tx.queueSession.deleteMany({ where: { organizationId: orgId } });
        await tx.slotInstance.deleteMany({ where: { organizationId: orgId } });
        await tx.priorityPolicy.deleteMany({ where: { organizationId: orgId } });
        await tx.patient.deleteMany({ where: { organizationId: orgId } });
        await tx.doctor.deleteMany({ where: { organizationId: orgId } });
        await tx.facilityMembership.deleteMany({ where: { organizationId: orgId } });
        await tx.user.deleteMany({ where: { email: { contains: tag } } });
        await tx.department.deleteMany({ where: { organizationId: orgId } });
        await tx.facility.deleteMany({ where: { organizationId: orgId } });
        await tx.organization.deleteMany({ where: { id: orgId } });
      });
    } finally {
      await appPrisma.$disconnect();
      await ownerPrisma.$disconnect();
    }
  });

  it("1. accepts waitlist offer atomically on fresh QueueSession, commits expiry cleanly, and prevents double-accept & accept/cancel races", async () => {
    // 1a. Expired offer persists EXPIRED + audit log while throwing 409 WAITLIST_OFFER_EXPIRED (zero booking!)
    const expEntry = await createWaitlistEntry(
      { departmentId: depId, doctorId: docId, patientId: patIds[0], visitType: "NEW", preferredDateLocal: todayLocal },
      reception
    );
    await ownerPrisma.waitlistEntry.update({
      where: { id: expEntry.id },
      data: { status: "OFFERED", offeredSlotId: slotExpiredId, offerExpiresAt: new Date(Date.now() - 10_000) },
    });
    await expect(acceptWaitlistOffer(expEntry.id, undefined, reception)).rejects.toMatchObject({
      statusCode: 409,
      code: "WAITLIST_OFFER_EXPIRED",
    });
    const expAfter = await ownerPrisma.waitlistEntry.findUniqueOrThrow({ where: { id: expEntry.id } });
    expect(expAfter.status).toBe("EXPIRED");
    expect(await ownerPrisma.appointment.count({ where: { slotId: slotExpiredId } })).toBe(0);
    expect(await ownerPrisma.queueSession.count({ where: { facilityId: facId } })).toBe(0);

    // 1b. Concurrent accept x2 on 1-seat slot (with NO pre-existing QueueSession!)
    const wA = await createWaitlistEntry(
      { departmentId: depId, doctorId: docId, patientId: patIds[1], visitType: "NEW", preferredDateLocal: todayLocal },
      reception
    );
    const wB = await createWaitlistEntry(
      { departmentId: depId, doctorId: docId, patientId: patIds[2], visitType: "NEW", preferredDateLocal: todayLocal },
      reception
    );
    const futureExpiry = new Date(Date.now() + 20 * 60_000);
    await ownerPrisma.waitlistEntry.updateMany({
      where: { id: { in: [wA.id, wB.id] } },
      data: { status: "OFFERED", offeredSlotId: slotSingleId, offerExpiresAt: futureExpiry },
    });

    const acceptRace = await runWithBarrier([
      () => acceptWaitlistOffer(wA.id, undefined, reception),
      () => acceptWaitlistOffer(wB.id, undefined, reception),
    ]);
    const wins = acceptRace.filter((r) => r.status === "fulfilled");
    const fails = acceptRace.filter((r) => r.status === "rejected");
    expect(wins).toHaveLength(1);
    expect(fails).toHaveLength(1);
    expect(String((fails[0] as PromiseRejectedResult).reason)).toMatch(/SLOT_FULL|full/i);

    const slotSingleAfter = await ownerPrisma.slotInstance.findUniqueOrThrow({ where: { id: slotSingleId } });
    expect(slotSingleAfter.sharedBooked).toBe(1);
    expect(await ownerPrisma.appointment.count({ where: { slotId: slotSingleId } })).toBe(1);
    expect(await ownerPrisma.queueToken.count({ where: { slotId: slotSingleId } })).toBe(1);
    const qsAfter = await ownerPrisma.queueSession.findFirstOrThrow({ where: { facilityId: facId } });
    expect(qsAfter.lastTokenSeq).toBe(1);
    const winnerId = (wins[0] as PromiseFulfilledResult<{ entry: { id: string } }>).value.entry.id;
    const loserId = winnerId === wA.id ? wB.id : wA.id;
    expect((await ownerPrisma.waitlistEntry.findUniqueOrThrow({ where: { id: loserId } })).status).toBe("OFFERED");

    // 1c. Duplicate Waitlist_acceptedApptId_key via shared idempotencyKey -> 409 WAITLIST_ALREADY_LINKED, entry remains OFFERED
    const dup1 = await createWaitlistEntry(
      { departmentId: depId, doctorId: docId, patientId: patIds[3], visitType: "NEW", preferredDateLocal: todayLocal },
      reception
    );
    const dup2 = await createWaitlistEntry(
      { departmentId: depId, doctorId: docId, patientId: patIds[3], visitType: "NEW", preferredDateLocal: todayLocal },
      reception
    );
    await ownerPrisma.waitlistEntry.updateMany({
      where: { id: { in: [dup1.id, dup2.id] } },
      data: { status: "OFFERED", offeredSlotId: slotDupLinkId, offerExpiresAt: futureExpiry },
    });
    const sharedKey = `wl-dup-link-${tag}`;
    const firstAccepted = await acceptWaitlistOffer(dup1.id, sharedKey, reception);
    expect(firstAccepted.entry.status).toBe("ACCEPTED");
    await expect(acceptWaitlistOffer(dup2.id, sharedKey, reception)).rejects.toMatchObject({
      statusCode: 409,
      code: "WAITLIST_ALREADY_LINKED",
    });
    expect((await ownerPrisma.waitlistEntry.findUniqueOrThrow({ where: { id: dup2.id } })).status).toBe("OFFERED");
    expect(await ownerPrisma.appointment.count({ where: { slotId: slotDupLinkId } })).toBe(1);

    // 1d. Concurrent accept vs cancel on the same OFFERED entry -> zero deadlocks, strictly consistent outcome
    const raceEntry = await createWaitlistEntry(
      { departmentId: depId, doctorId: docId, patientId: patIds[4], visitType: "NEW", preferredDateLocal: todayLocal },
      reception
    );
    await ownerPrisma.waitlistEntry.update({
      where: { id: raceEntry.id },
      data: { status: "OFFERED", offeredSlotId: slotCancelRaceId, offerExpiresAt: futureExpiry },
    });
    const acceptCancelRace = await runWithBarrier<unknown>([
      () => acceptWaitlistOffer(raceEntry.id, undefined, reception),
      () => cancelWaitlistEntry(raceEntry.id, reception),
    ]);
    const acWins = acceptCancelRace.filter((r) => r.status === "fulfilled");
    expect(acWins).toHaveLength(1);
    const raceAfter = await ownerPrisma.waitlistEntry.findUniqueOrThrow({ where: { id: raceEntry.id } });
    const raceSlotAppts = await ownerPrisma.appointment.count({ where: { slotId: slotCancelRaceId } });
    const raceSlotTokens = await ownerPrisma.queueToken.count({ where: { slotId: slotCancelRaceId } });
    const raceSlot = await ownerPrisma.slotInstance.findUniqueOrThrow({ where: { id: slotCancelRaceId } });
    if (raceAfter.status === "ACCEPTED") {
      expect(raceSlotAppts).toBe(1);
      expect(raceSlotTokens).toBe(1);
      expect(raceSlot.sharedBooked).toBe(1);
    } else {
      expect(raceAfter.status).toBe("CANCELLED");
      expect(raceSlotAppts).toBe(0);
      expect(raceSlotTokens).toBe(0);
      expect(raceSlot.sharedBooked).toBe(0);
    }
  });

  it("2. synchronizes saveConsultation and queue completion atomically, rolls back on allergy conflict, and survives concurrent COMPLETE/CANCEL races", async () => {
    const t1 = await issueTokenForSlot(
      { slotId: slotConsultId, patientId: patIds[5], visitType: "NEW", channel: "RECEPTION", reason: "Allergy tx test", autoCheckIn: true },
      { kind: "STAFF", actor: reception }
    );
    // Record allergy as assigned doctor (care relationship now established by t1!)
    await recordPatientAllergy(
      patIds[5],
      { substance: "Penicillin", reaction: "Rash", severity: "MODERATE" },
      doctor
    );
    const called1 = await callNextToken(t1.token.queueSessionId, doctor);
    expect(called1.called?.id).toBe(t1.token.id);
    await transitionQueueToken(t1.token.id, "START_CONSULT", undefined, doctor);

    const sessionBefore = await ownerPrisma.queueSession.findUniqueOrThrow({ where: { id: t1.token.queueSessionId } });
    expect(sessionBefore.currentTokenId).toBe(t1.token.id);

    // Unacknowledged allergy conflict MUST roll back appointment, token, session & events!
    let algErr: unknown;
    try {
      await saveConsultation(
        {
          appointmentId: t1.appointment.id,
          symptoms: "Sore throat",
          diagnosis: "Tonsillitis",
          notes: "Checked",
          advice: "Hydrate",
          prescriptions: [{ medicineName: "Amoxicillin 500mg", dosage: "1 tab", frequency: "TDS", duration: "5d" }],
        },
        doctor
      );
    } catch (e) {
      algErr = e;
    }
    expect(algErr).toMatchObject({ statusCode: 409, code: "ALLERGY_CONFLICT_REQUIRES_ACK" });
    expect((await ownerPrisma.queueToken.findUniqueOrThrow({ where: { id: t1.token.id } })).status).toBe("IN_CONSULTATION");
    expect((await ownerPrisma.queueSession.findUniqueOrThrow({ where: { id: t1.token.queueSessionId } })).currentTokenId).toBe(t1.token.id);
    expect(await ownerPrisma.queueEvent.count({ where: { tokenId: t1.token.id, eventType: "COMPLETED" } })).toBe(0);

    // Acknowledge conflict -> commits Consultation + Appointment + QueueToken + QueueSession + QueueEvent atomically!
    const digest = String(((algErr as { details?: Record<string, unknown> }).details ?? {}).conflictDigest ?? "");
    const saved1 = await saveConsultation(
      {
        appointmentId: t1.appointment.id,
        symptoms: "Sore throat",
        diagnosis: "Tonsillitis",
        notes: "Checked",
        advice: "Monitor",
        prescriptions: [{ medicineName: "Amoxicillin 500mg", dosage: "1 tab", frequency: "TDS", duration: "5d" }],
        allergyConflictAck: { acknowledged: true, reason: "Negative skin test documented", conflictDigest: digest },
      },
      doctor
    );
    const tok1After = await ownerPrisma.queueToken.findUniqueOrThrow({ where: { id: t1.token.id } });
    const ses1After = await ownerPrisma.queueSession.findUniqueOrThrow({ where: { id: t1.token.queueSessionId } });
    const appt1After = await ownerPrisma.appointment.findUniqueOrThrow({ where: { id: t1.appointment.id } });
    expect(tok1After.status).toBe("COMPLETED");
    expect(tok1After.completedAt).toBeTruthy();
    expect(appt1After.status).toBe("COMPLETED");
    expect(ses1After.currentTokenId).toBeNull();
    expect(ses1After.version).toBeGreaterThan(sessionBefore.version);
    const completedEvts1 = await ownerPrisma.queueEvent.findMany({
      where: { tokenId: t1.token.id, eventType: "COMPLETED" },
    });
    expect(completedEvts1).toHaveLength(1);
    expect(completedEvts1[0].metadata).toMatchObject({ consultationId: saved1.id, syncedFromConsultation: true });
    const audit1 = await ownerPrisma.auditLog.findFirstOrThrow({
      where: { entityType: "Consultation", entityId: saved1.id },
    });
    expect(audit1.details).toMatchObject({ queueTokenId: t1.token.id, queueSyncedFromStatus: "IN_CONSULTATION" });

    // 2b. Concurrent saveConsultation vs transitionQueueToken("COMPLETE") on same IN_CONSULTATION token
    const t2 = await issueTokenForSlot(
      { slotId: slotConsultId, patientId: patIds[6], visitType: "NEW", channel: "RECEPTION", reason: "Complete race", autoCheckIn: true },
      { kind: "STAFF", actor: reception }
    );
    await callNextToken(t2.token.queueSessionId, doctor);
    await transitionQueueToken(t2.token.id, "START_CONSULT", undefined, doctor);

    const completeRace = await runWithBarrier<unknown>([
      () =>
        saveConsultation(
          {
            appointmentId: t2.appointment.id,
            symptoms: "Cough",
            diagnosis: "URI",
            notes: "Examined",
            advice: "Rest",
            prescriptions: [],
          },
          doctor
        ),
      () => transitionQueueToken(t2.token.id, "COMPLETE", "Manual complete", doctor),
    ]);
    expect(completeRace.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(completeRace.filter((r) => r.status === "rejected")).toHaveLength(1);
    expect((await ownerPrisma.queueToken.findUniqueOrThrow({ where: { id: t2.token.id } })).status).toBe("COMPLETED");
    expect((await ownerPrisma.appointment.findUniqueOrThrow({ where: { id: t2.appointment.id } })).status).toBe("COMPLETED");
    expect((await ownerPrisma.queueSession.findUniqueOrThrow({ where: { id: t2.token.queueSessionId } })).currentTokenId).toBeNull();
    expect(await ownerPrisma.queueEvent.count({ where: { tokenId: t2.token.id, eventType: "COMPLETED" } })).toBe(1);

    // 2c. Concurrent saveConsultation vs transitionQueueToken("CANCEL") on WAITING token (no deadlock, consistent state!)
    const t3 = await issueTokenForSlot(
      { slotId: slotConsultId, patientId: patIds[7], visitType: "NEW", channel: "RECEPTION", reason: "Cancel race", autoCheckIn: true },
      { kind: "STAFF", actor: reception }
    );
    const bookedBefore = (await ownerPrisma.slotInstance.findUniqueOrThrow({ where: { id: slotConsultId } })).sharedBooked;

    const cancelRace = await runWithBarrier<unknown>([
      () =>
        saveConsultation(
          {
            appointmentId: t3.appointment.id,
            symptoms: "Headache",
            diagnosis: "Tension",
            notes: "Checked",
            advice: "Rest",
            prescriptions: [],
          },
          doctor
        ),
      () => transitionQueueToken(t3.token.id, "CANCEL", "Patient left", reception),
    ]);
    expect(cancelRace.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const t3After = await ownerPrisma.queueToken.findUniqueOrThrow({ where: { id: t3.token.id } });
    const a3After = await ownerPrisma.appointment.findUniqueOrThrow({ where: { id: t3.appointment.id } });
    const c3Count = await ownerPrisma.consultation.count({ where: { appointmentId: t3.appointment.id } });
    const bookedAfter = (await ownerPrisma.slotInstance.findUniqueOrThrow({ where: { id: slotConsultId } })).sharedBooked;
    if (t3After.status === "COMPLETED") {
      expect(a3After.status).toBe("COMPLETED");
      expect(c3Count).toBe(1);
      expect(bookedAfter).toBe(bookedBefore);
    } else {
      expect(t3After.status).toBe("CANCELLED");
      expect(a3After.status).toBe("CANCELLED");
      expect(c3Count).toBe(0);
      expect(bookedAfter).toBe(bookedBefore - 1);
    }
    expect(admin.id).toBeTruthy();
  });
});
