import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { hashPassword } from "@/lib/password";
import { createPgPrismaClient } from "@/lib/prisma-factory";
import type { AuthenticatedUser } from "@/lib/rbac";
import { createAppointment, updateAppointmentStatus } from "@/services/appointment-service";
import { mergeDuplicatePatients } from "@/services/clinical-safety-service";
import { saveConsultation } from "@/services/consultation-service";
import {
  callNextToken,
  issueTokenForSlot,
  transitionQueueToken,
} from "@/services/queue-service";
import { updateUser } from "@/services/user-service";
import { assertSafePgTestDatabaseUrl, createTestPrismaClient, futureSlotWindow, runWithBarrier } from "./pg-test-helper";

assertSafePgTestDatabaseUrl();

const ownerPrisma = createTestPrismaClient({ max: 4 });
let appPrisma!: PrismaClient;
let auditReaderPrisma!: PrismaClient;

const tag = randomUUID().slice(0, 8);
const orgAId = `org_p173c_a_${tag}`;
const facAId = `fac_p173c_a_${tag}`;
const facA2Id = `fac_p173c_a2_${tag}`;
const depAId = `dep_p173c_a_${tag}`;
const orgBId = `org_p173c_b_${tag}`;
const facBId = `fac_p173c_b_${tag}`;

let adminA!: AuthenticatedUser;
let receptionA!: AuthenticatedUser;
let doctorA!: AuthenticatedUser;
let docAId = "";
let uMultiId = "";
let uSameOrgMultiId = "";
let uForeignBId = "";
let originalMultiPwHash = "";
let patTargetId = "";
let patSrcApptId = "";
let patSrcTokId = "";
let patCancel1Id = "";
let patCancel2Id = "";
let patCancel3Id = "";
let patCancel4Id = "";
let slotId = "";
let todayLocal = "";

async function expectErrorMatching(fn: () => Promise<unknown>, pattern: RegExp) {
  let caught: unknown;
  try {
    await fn();
  } catch (e) {
    caught = e;
  }
  expect(caught).toBeTruthy();
  const text = String(caught) + " " + JSON.stringify(caught, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
  expect(text).toMatch(pattern);
}

describe("Phase 17.3-C — Identity Merge Locking, Cross-Org Auth & Appointment Cancel Sync", () => {
  beforeAll(async () => {
    const explicitApp = process.env.PG_APP_TEST_DATABASE_URL;
    const explicitReader = process.env.PG_AUDIT_READER_TEST_DATABASE_URL;
    if (!explicitApp || !explicitReader) {
      throw new Error("Set PG_APP_TEST_DATABASE_URL and PG_AUDIT_READER_TEST_DATABASE_URL");
    }
    appPrisma = createPgPrismaClient(explicitApp, { max: 4, connectionTimeoutMillis: 5_000 });
    auditReaderPrisma = createPgPrismaClient(explicitReader, { max: 2, connectionTimeoutMillis: 5_000 });
    const pwHash = await hashPassword("P173CTest@123");
    originalMultiPwHash = pwHash;
    const wSlot = futureSlotWindow(7, 9, 30, 30);
    todayLocal = wSlot.serviceDateLocal;

    await ownerPrisma.$transaction(async (tx) => {
      await tx.organization.createMany({
        data: [
          { id: orgAId, slug: `p173c-a-${tag}`, name: "P17.3-C Org A" },
          { id: orgBId, slug: `p173c-b-${tag}`, name: "P17.3-C Org B" },
        ],
      });
      await tx.facility.createMany({
        data: [
          { id: facAId, organizationId: orgAId, code: `P3CA${tag.slice(0, 3).toUpperCase()}`, name: "Fac A", timezone: "Asia/Kolkata" },
          { id: facA2Id, organizationId: orgAId, code: `P3C2${tag.slice(0, 3).toUpperCase()}`, name: "Fac A2", timezone: "Asia/Kolkata" },
          { id: facBId, organizationId: orgBId, code: `P3CB${tag.slice(0, 3).toUpperCase()}`, name: "Fac B", timezone: "Asia/Kolkata" },
        ],
      });
      await tx.department.create({
        data: { id: depAId, organizationId: orgAId, facilityId: facAId, code: "GEN", name: "General Medicine" },
      });
      await tx.priorityPolicy.create({
        data: { organizationId: orgAId, facilityId: facAId, departmentId: depAId, maxConsecutiveOnsite: 2 },
      });

      const uAdmA = await tx.user.create({ data: { name: "Adm A", email: `p173c.adma.${tag}@hims.test`, passwordHash: pwHash, role: "ADMIN" } });
      const uRecA = await tx.user.create({ data: { name: "Rec A", email: `p173c.reca.${tag}@hims.test`, passwordHash: pwHash, role: "RECEPTION" } });
      const uDocA = await tx.user.create({ data: { name: "Doc A", email: `p173c.doca.${tag}@hims.test`, passwordHash: pwHash, role: "DOCTOR" } });
      const uMulti = await tx.user.create({ data: { name: "Multi User", email: `p173c.multi.${tag}@hims.test`, passwordHash: pwHash, role: "DOCTOR" } });
      const uSameOrgMulti = await tx.user.create({ data: { name: "Same Org Multi", email: `p173c.sameorg.${tag}@hims.test`, passwordHash: pwHash, role: "DOCTOR" } });
      const uForeignB = await tx.user.create({ data: { name: "Foreign B", email: `p173c.forb.${tag}@hims.test`, passwordHash: pwHash, role: "ADMIN" } });
      uMultiId = uMulti.id;
      uSameOrgMultiId = uSameOrgMulti.id;
      uForeignBId = uForeignB.id;

      const docA = await tx.doctor.create({
        data: {
          organizationId: orgAId, facilityId: facAId, departmentId: depAId, userId: uDocA.id,
          name: "Dr. Identity", department: "General Medicine", speciality: "IM",
          phone: "+91-9000600001", email: `p173c.dr.${tag}@hims.test`, availability: "Mon-Sat",
        },
      });
      docAId = docA.id;

      await tx.facilityMembership.createMany({
        data: [
          { userId: uAdmA.id, organizationId: orgAId, facilityId: facAId, role: "ADMIN" },
          { userId: uRecA.id, organizationId: orgAId, facilityId: facAId, role: "RECEPTION" },
          { userId: uDocA.id, organizationId: orgAId, facilityId: facAId, role: "DOCTOR" },
          { userId: uMulti.id, organizationId: orgAId, facilityId: facAId, role: "DOCTOR" },
          { userId: uMulti.id, organizationId: orgBId, facilityId: facBId, role: "ADMIN" },
          { userId: uSameOrgMulti.id, organizationId: orgAId, facilityId: facAId, role: "DOCTOR" },
          { userId: uSameOrgMulti.id, organizationId: orgAId, facilityId: facA2Id, role: "DOCTOR" },
          { userId: uForeignB.id, organizationId: orgBId, facilityId: facBId, role: "ADMIN" },
        ],
      });

      const mkPat = (idx: string, name: string) =>
        tx.patient.create({
          data: {
            organizationId: orgAId, facilityId: facAId, uhid: `P173C-${tag}-${idx}`, fullName: name,
            ageYears: 38, gender: "FEMALE", phone: `+91-98116000${idx}`, address: "Auth Lane",
            emergencyContactName: "Kin", emergencyContactPhone: "+91-9811699999",
          },
        });
      patTargetId = (await mkPat("01", "Primary Target")).id;
      patSrcApptId = (await mkPat("02", "Merge Race Appt")).id;
      patSrcTokId = (await mkPat("03", "Merge Race Token")).id;
      patCancel1Id = (await mkPat("04", "Cancel Sync 1")).id;
      patCancel2Id = (await mkPat("05", "Cancel Consult Race")).id;
      patCancel3Id = (await mkPat("06", "Cancel Double Race")).id;
      patCancel4Id = (await mkPat("07", "Cancel InConsult")).id;

      const slot = await tx.slotInstance.create({
        data: {
          organizationId: orgAId, facilityId: facAId, departmentId: depAId, doctorId: docA.id,
          serviceDateLocal: todayLocal, timezone: "Asia/Kolkata",
          startAt: wSlot.startAt, endAt: wSlot.endAt,
          effectiveCapacity: 10, onsiteQuota: 0, followupQuota: 0, remoteQuota: 0,
          releaseAt: new Date("2020-01-01T00:00:00.000Z"), status: "OPEN",
        },
      });
      slotId = slot.id;

      adminA = { id: uAdmA.id, name: uAdmA.name, email: uAdmA.email, role: "ADMIN", active: true, organizationId: orgAId, facilityId: facAId };
      receptionA = { id: uRecA.id, name: uRecA.name, email: uRecA.email, role: "RECEPTION", active: true, organizationId: orgAId, facilityId: facAId };
      doctorA = { id: uDocA.id, name: uDocA.name, email: uDocA.email, role: "DOCTOR", active: true, doctorId: docA.id, organizationId: orgAId, facilityId: facAId };
    });
  });

  afterAll(async () => {
    try {
      await ownerPrisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
        await tx.auditLog.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.queueEvent.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.prescriptionItem.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.consultation.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.queueToken.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.appointment.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.queueSession.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.slotInstance.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.priorityPolicy.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.patientMergeLog.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.patient.updateMany({ where: { organizationId: { in: [orgAId, orgBId] } }, data: { mergedIntoPatientId: null } });
        await tx.patient.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.doctor.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.facilityMembership.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.user.deleteMany({ where: { email: { contains: tag } } });
        await tx.department.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.facility.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.organization.deleteMany({ where: { id: { in: [orgAId, orgBId] } } });
      });
    } finally {
      await appPrisma.$disconnect();
      await auditReaderPrisma.$disconnect();
      await ownerPrisma.$disconnect();
    }
  });

  it("1. serializes PATIENT_MERGED FOR SHARE against concurrent merge for appointments and queue tokens", async () => {
    const apptTime = new Date(Date.now() + 2 * 60 * 60_000).toISOString();
    const apptRace = await runWithBarrier<unknown>([
      () => mergeDuplicatePatients({ sourcePatientId: patSrcApptId, targetPatientId: patTargetId, reason: "Merge vs appt race" }, adminA),
      () => createAppointment({ patientId: patSrcApptId, doctorId: docAId, department: "General Medicine", scheduledAt: apptTime, reason: "Race appt" }, receptionA),
    ]);
    expect(apptRace[0].status).toBe("fulfilled");
    const srcApptAfter = await ownerPrisma.patient.findUniqueOrThrow({ where: { id: patSrcApptId } });
    expect(srcApptAfter.mergedIntoPatientId).toBe(patTargetId);
    const createdAppts = await ownerPrisma.appointment.count({ where: { patientId: patSrcApptId } });
    if (apptRace[1].status === "rejected") {
      expect(apptRace[1].reason).toMatchObject({ statusCode: 409, code: "PATIENT_MERGED" });
      expect(createdAppts).toBe(0);
    } else {
      expect(createdAppts).toBe(1);
    }

    const tokRace = await runWithBarrier<unknown>([
      () => mergeDuplicatePatients({ sourcePatientId: patSrcTokId, targetPatientId: patTargetId, reason: "Merge vs token race" }, adminA),
      () => issueTokenForSlot({ slotId, patientId: patSrcTokId, visitType: "NEW", channel: "RECEPTION", reason: "Race token", autoCheckIn: false }, { kind: "STAFF", actor: receptionA }),
    ]);
    expect(tokRace[0].status).toBe("fulfilled");
    const srcTokAfter = await ownerPrisma.patient.findUniqueOrThrow({ where: { id: patSrcTokId } });
    expect(srcTokAfter.mergedIntoPatientId).toBe(patTargetId);
    const tokCount = await ownerPrisma.queueToken.count({ where: { patientId: patSrcTokId } });
    if (tokRace[1].status === "rejected") {
      expect(tokRace[1].reason).toMatchObject({ statusCode: 409, code: "PATIENT_MERGED" });
      expect(tokCount).toBe(0);
    } else {
      expect(tokCount).toBe(1);
    }
  });

  it("2. enforces narrow user_has_other_org_membership SECURITY DEFINER RPC and blocks cross-org takeover", async () => {
    // RECEPTION & DOCTOR rejected (42501)
    for (const caller of [receptionA, doctorA]) {
      await expectErrorMatching(
        () =>
          appPrisma.$transaction(async (tx) => {
            await tx.$queryRaw`
              SELECT set_config('app.current_org_id', ${orgAId}, true),
                     set_config('app.current_facility_id', ${facAId}, true),
                     set_config('app.current_user_id', ${caller.id}, true)
            `;
            await tx.$queryRaw`SELECT public.user_has_other_org_membership(${uMultiId})`;
          }),
        /42501|Active tenant ADMIN caller required/i
      );
    }

    // ADMIN probing foreign user NOT in Org A -> 42501
    await expectErrorMatching(
      () =>
        appPrisma.$transaction(async (tx) => {
          await tx.$queryRaw`
            SELECT set_config('app.current_org_id', ${orgAId}, true),
                   set_config('app.current_facility_id', ${facAId}, true),
                   set_config('app.current_user_id', ${adminA.id}, true)
          `;
          await tx.$queryRaw`SELECT public.user_has_other_org_membership(${uForeignBId})`;
        }),
      /42501|Target user does not belong to active tenant/i
    );

    // hims_audit_reader rejected (42501)
    await expectErrorMatching(
      () => auditReaderPrisma.$queryRaw`SELECT public.user_has_other_org_membership(${uMultiId})`,
      /42501|permission denied/i
    );

    // Org A ADMIN checking multi-org user -> true
    const [rpcRes] = await appPrisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT set_config('app.current_org_id', ${orgAId}, true),
               set_config('app.current_facility_id', ${facAId}, true),
               set_config('app.current_user_id', ${adminA.id}, true)
      `;
      return tx.$queryRaw<Array<{ has_other_org: boolean }>>`
        SELECT public.user_has_other_org_membership(${uMultiId}) AS has_other_org
      `;
    });
    expect(rpcRes.has_other_org).toBe(true);

    // Non-ADMIN calling updateUser -> 403
    await expect(updateUser(uMultiId, { role: "ADMIN" }, receptionA)).rejects.toMatchObject({ statusCode: 403 });
    await expect(updateUser(uMultiId, { role: "ADMIN" }, doctorA)).rejects.toMatchObject({ statusCode: 403 });

    // Org A ADMIN cannot reset password globally for multi-org user -> 403
    await expect(updateUser(uMultiId, { password: "HijackedPassword@123" }, adminA)).rejects.toMatchObject({ statusCode: 403 });

    // Org A ADMIN role/status/name mutation updates ONLY Org A FacilityMembership, leaving global User & Org B untouched!
    await updateUser(uMultiId, { name: "Hijacked Name", role: "RECEPTION", active: false }, adminA);
    const userAfter = await ownerPrisma.user.findUniqueOrThrow({ where: { id: uMultiId } });
    expect(userAfter.name).toBe("Multi User");
    expect(userAfter.role).toBe("DOCTOR");
    expect(userAfter.active).toBe(true);
    expect(userAfter.passwordHash).toBe(originalMultiPwHash);

    const fmA = await ownerPrisma.facilityMembership.findFirstOrThrow({ where: { userId: uMultiId, organizationId: orgAId, facilityId: facAId } });
    const fmB = await ownerPrisma.facilityMembership.findFirstOrThrow({ where: { userId: uMultiId, organizationId: orgBId, facilityId: facBId } });
    expect(fmA.role).toBe("RECEPTION");
    expect(fmA.active).toBe(false);
    expect(fmB.role).toBe("ADMIN");
    expect(fmB.active).toBe(true);
  });

  it("3. synchronizes updateAppointmentStatus(..., CANCELLED) with queue tokens, releases capacity once, and survives races", async () => {
    // 3a. Basic queued cancel + idempotent double cancel
    const t1 = await issueTokenForSlot(
      { slotId, patientId: patCancel1Id, visitType: "NEW", channel: "RECEPTION", reason: "Cancel sync", autoCheckIn: true },
      { kind: "STAFF", actor: receptionA }
    );
    const bookedAfterIssue = (await ownerPrisma.slotInstance.findUniqueOrThrow({ where: { id: slotId } })).sharedBooked;

    await updateAppointmentStatus(t1.appointment.id, "CANCELLED", receptionA);
    expect((await ownerPrisma.appointment.findUniqueOrThrow({ where: { id: t1.appointment.id } })).status).toBe("CANCELLED");
    const t1After = await ownerPrisma.queueToken.findUniqueOrThrow({ where: { id: t1.token.id } });
    expect(t1After.status).toBe("CANCELLED");
    expect(t1After.releasedAt).toBeTruthy();
    expect((await ownerPrisma.slotInstance.findUniqueOrThrow({ where: { id: slotId } })).sharedBooked).toBe(bookedAfterIssue - 1);
    const cancelEvts1 = await ownerPrisma.queueEvent.findMany({ where: { tokenId: t1.token.id, eventType: "CANCELLED" } });
    expect(cancelEvts1).toHaveLength(1);
    expect(cancelEvts1[0].metadata).toMatchObject({ syncedFromAppointment: true });

    // Double cancel is idempotent (no over-release, no duplicate QueueEvent)
    await updateAppointmentStatus(t1.appointment.id, "CANCELLED", receptionA);
    expect((await ownerPrisma.slotInstance.findUniqueOrThrow({ where: { id: slotId } })).sharedBooked).toBe(bookedAfterIssue - 1);
    expect(await ownerPrisma.queueEvent.count({ where: { tokenId: t1.token.id, eventType: "CANCELLED" } })).toBe(1);

    // 3b. Concurrent appointment CANCEL vs saveConsultation on WAITING token
    const t2 = await issueTokenForSlot(
      { slotId, patientId: patCancel2Id, visitType: "NEW", channel: "RECEPTION", reason: "Cancel vs consult", autoCheckIn: true },
      { kind: "STAFF", actor: receptionA }
    );
    const bookedBeforeT2Race = (await ownerPrisma.slotInstance.findUniqueOrThrow({ where: { id: slotId } })).sharedBooked;
    const race1 = await runWithBarrier<unknown>([
      () => updateAppointmentStatus(t2.appointment.id, "CANCELLED", receptionA),
      () =>
        saveConsultation(
          { appointmentId: t2.appointment.id, symptoms: "Mild cold", diagnosis: "URI", notes: "Checked", advice: "Rest", prescriptions: [] },
          doctorA
        ),
    ]);
    expect(race1.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const t2Tok = await ownerPrisma.queueToken.findUniqueOrThrow({ where: { id: t2.token.id } });
    const t2Appt = await ownerPrisma.appointment.findUniqueOrThrow({ where: { id: t2.appointment.id } });
    const t2ConCount = await ownerPrisma.consultation.count({ where: { appointmentId: t2.appointment.id } });
    const bookedAfterT2Race = (await ownerPrisma.slotInstance.findUniqueOrThrow({ where: { id: slotId } })).sharedBooked;
    if (t2Tok.status === "COMPLETED") {
      expect(t2Appt.status).toBe("COMPLETED");
      expect(t2ConCount).toBe(1);
      expect(bookedAfterT2Race).toBe(bookedBeforeT2Race);
    } else {
      expect(t2Tok.status).toBe("CANCELLED");
      expect(t2Appt.status).toBe("CANCELLED");
      expect(t2ConCount).toBe(0);
      expect(bookedAfterT2Race).toBe(bookedBeforeT2Race - 1);
    }

    // 3c. Concurrent appointment CANCEL vs queue CANCEL (exact-once capacity release!)
    const t3 = await issueTokenForSlot(
      { slotId, patientId: patCancel3Id, visitType: "NEW", channel: "RECEPTION", reason: "Double cancel race", autoCheckIn: true },
      { kind: "STAFF", actor: receptionA }
    );
    const bookedBeforeT3 = (await ownerPrisma.slotInstance.findUniqueOrThrow({ where: { id: slotId } })).sharedBooked;
    await runWithBarrier<unknown>([
      () => updateAppointmentStatus(t3.appointment.id, "CANCELLED", receptionA),
      () => transitionQueueToken(t3.token.id, "CANCEL", "Queue cancel race", receptionA),
    ]);
    expect((await ownerPrisma.slotInstance.findUniqueOrThrow({ where: { id: slotId } })).sharedBooked).toBe(bookedBeforeT3 - 1);
    expect(await ownerPrisma.queueEvent.count({ where: { tokenId: t3.token.id, eventType: "CANCELLED" } })).toBe(1);

    // 3d. Cannot cancel appointment while linked QueueToken is IN_CONSULTATION (422 rollback!)
    const t4 = await issueTokenForSlot(
      { slotId, patientId: patCancel4Id, visitType: "NEW", channel: "RECEPTION", reason: "In consult guard", autoCheckIn: true },
      { kind: "STAFF", actor: receptionA }
    );
    await callNextToken(t4.token.queueSessionId, doctorA);
    await transitionQueueToken(t4.token.id, "START_CONSULT", undefined, doctorA);
    await expect(updateAppointmentStatus(t4.appointment.id, "CANCELLED", receptionA)).rejects.toMatchObject({
      statusCode: 422,
      code: "INVALID_TOKEN_TRANSITION",
    });
    expect((await ownerPrisma.appointment.findUniqueOrThrow({ where: { id: t4.appointment.id } })).status).toBe("CHECKED_IN");
    expect((await ownerPrisma.queueToken.findUniqueOrThrow({ where: { id: t4.token.id } })).status).toBe("IN_CONSULTATION");
  });

  it("4. E-M06: prevents concurrent demotion of the last two non-global-ADMIN facility ADMINs", async () => {
    const orgR = `org_fm_race_${tag}`;
    const facR = `fac_fm_race_${tag}`;
    const pwHash = await hashPassword("FmRaceTest@123");
    let u1Id = "";
    let u2Id = "";
    let actor1!: AuthenticatedUser;
    let actor2!: AuthenticatedUser;

    try {
      await ownerPrisma.$transaction(async (tx) => {
        await tx.organization.create({ data: { id: orgR, slug: `fmr-${tag}`, name: "FM Race Org" } });
        await tx.facility.create({ data: { id: facR, organizationId: orgR, code: `FMR${tag.slice(0, 4).toUpperCase()}`, name: "FM Race Fac", timezone: "Asia/Kolkata" } });
        const u1 = await tx.user.create({ data: { name: "FM Adm 1", email: `fmr.a1.${tag}@hims.test`, passwordHash: pwHash, role: "DOCTOR" } });
        const u2 = await tx.user.create({ data: { name: "FM Adm 2", email: `fmr.a2.${tag}@hims.test`, passwordHash: pwHash, role: "RECEPTION" } });
        u1Id = u1.id;
        u2Id = u2.id;
        await tx.facilityMembership.createMany({
          data: [
            { userId: u1.id, organizationId: orgR, facilityId: facR, role: "ADMIN" },
            { userId: u2.id, organizationId: orgR, facilityId: facR, role: "ADMIN" },
          ],
        });
        actor1 = { id: u1.id, name: u1.name, email: u1.email, role: "ADMIN", active: true, organizationId: orgR, facilityId: facR };
        actor2 = { id: u2.id, name: u2.name, email: u2.email, role: "ADMIN", active: true, organizationId: orgR, facilityId: facR };
      });

      const race = await runWithBarrier<unknown>([
        () => updateUser(u2Id, { role: "RECEPTION" }, actor1),
        () => updateUser(u1Id, { role: "DOCTOR" }, actor2),
      ]);
      const wins = race.filter((r) => r.status === "fulfilled");
      const fails = race.filter((r) => r.status === "rejected");
      expect(wins).toHaveLength(1);
      expect(fails).toHaveLength(1);
      expect((fails[0] as PromiseRejectedResult).reason).toMatchObject({
        statusCode: 422,
        code: "CANNOT_REMOVE_LAST_ADMIN",
      });
      const remaining = await ownerPrisma.facilityMembership.count({
        where: { organizationId: orgR, facilityId: facR, role: "ADMIN", active: true },
      });
      expect(remaining).toBe(1);
    } finally {
      await ownerPrisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
        await tx.auditLog.deleteMany({ where: { organizationId: orgR } });
        await tx.facilityMembership.deleteMany({ where: { organizationId: orgR } });
        await tx.user.deleteMany({ where: { email: { contains: `.${tag}@hims.test` }, id: { in: [u1Id, u2Id].filter(Boolean) } } });
        await tx.facility.deleteMany({ where: { organizationId: orgR } });
        await tx.organization.deleteMany({ where: { id: orgR } });
      });
    }
  });

  it("5. Track 3 / T3.4: enforces user_has_other_facility_membership and blocks same-org cross-facility global takeover", async () => {
    for (const caller of [receptionA, doctorA]) {
      await expectErrorMatching(
        () =>
          appPrisma.$transaction(async (tx) => {
            await tx.$queryRaw`
              SELECT set_config('app.current_org_id', ${orgAId}, true),
                     set_config('app.current_facility_id', ${facAId}, true),
                     set_config('app.current_user_id', ${caller.id}, true)
            `;
            await tx.$queryRaw`SELECT public.user_has_other_facility_membership(${uSameOrgMultiId})`;
          }),
        /42501|Active tenant ADMIN caller required/i
      );
    }

    await expectErrorMatching(
      () =>
        appPrisma.$transaction(async (tx) => {
          await tx.$queryRaw`
            SELECT set_config('app.current_org_id', ${orgAId}, true),
                   set_config('app.current_facility_id', ${facAId}, true),
                   set_config('app.current_user_id', ${adminA.id}, true)
          `;
          await tx.$queryRaw`SELECT public.user_has_other_facility_membership(${uForeignBId})`;
        }),
      /42501|Target user does not belong to active tenant/i
    );

    await expectErrorMatching(
      () => auditReaderPrisma.$queryRaw`SELECT public.user_has_other_facility_membership(${uSameOrgMultiId})`,
      /42501|permission denied/i
    );

    const [rpcCheck] = await appPrisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT set_config('app.current_org_id', ${orgAId}, true),
               set_config('app.current_facility_id', ${facAId}, true),
               set_config('app.current_user_id', ${adminA.id}, true)
      `;
      return tx.$queryRaw<Array<{ other_org: boolean; other_fac: boolean }>>`
        SELECT
          public.user_has_other_org_membership(${uSameOrgMultiId}) AS other_org,
          public.user_has_other_facility_membership(${uSameOrgMultiId}) AS other_fac
      `;
    });
    expect(rpcCheck.other_org).toBe(false);
    expect(rpcCheck.other_fac).toBe(true);

    // Facility A ADMIN cannot globally reset password for same-org multi-facility user -> 403
    await expect(
      updateUser(uSameOrgMultiId, { password: "HijackedSameOrg@123" }, adminA)
    ).rejects.toMatchObject({ statusCode: 403 });

    // Role/status/name update mutates ONLY Facility A membership; global User & Facility A2 stay intact!
    await updateUser(
      uSameOrgMultiId,
      { name: "Renamed Globally", role: "RECEPTION", active: false },
      adminA
    );
    const userAfter = await ownerPrisma.user.findUniqueOrThrow({ where: { id: uSameOrgMultiId } });
    expect(userAfter.name).toBe("Same Org Multi");
    expect(userAfter.role).toBe("DOCTOR");
    expect(userAfter.active).toBe(true);
    expect(userAfter.passwordHash).toBe(originalMultiPwHash);

    const fmA = await ownerPrisma.facilityMembership.findFirstOrThrow({
      where: { userId: uSameOrgMultiId, organizationId: orgAId, facilityId: facAId },
    });
    const fmA2 = await ownerPrisma.facilityMembership.findFirstOrThrow({
      where: { userId: uSameOrgMultiId, organizationId: orgAId, facilityId: facA2Id },
    });
    expect(fmA.role).toBe("RECEPTION");
    expect(fmA.active).toBe(false);
    expect(fmA2.role).toBe("DOCTOR");
    expect(fmA2.active).toBe(true);

    // Track 3 P1-2: Deactivating Facility A2 membership MUST still block global password/name overwrite!
    await ownerPrisma.facilityMembership.updateMany({
      where: { userId: uSameOrgMultiId, organizationId: orgAId, facilityId: facA2Id },
      data: { active: false },
    });
    const [inactiveCheck] = await appPrisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT set_config('app.current_org_id', ${orgAId}, true),
               set_config('app.current_facility_id', ${facAId}, true),
               set_config('app.current_user_id', ${adminA.id}, true)
      `;
      return tx.$queryRaw<Array<{ other_fac: boolean }>>`
        SELECT public.user_has_other_facility_membership(${uSameOrgMultiId}) AS other_fac
      `;
    });
    expect(inactiveCheck.other_fac).toBe(true);
    await expect(
      updateUser(uSameOrgMultiId, { password: "HijackedInactive@123" }, adminA)
    ).rejects.toMatchObject({ statusCode: 403 });
  });
});
