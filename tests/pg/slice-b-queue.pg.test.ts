import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPgPrismaClient } from "@/lib/prisma-factory";
import { hashPassword } from "@/lib/password";
import type { AuthenticatedUser } from "@/lib/rbac";
import { hashOpaqueToken } from "@/lib/queue-policy";
import {
  callNextToken,
  createKioskDevice,
  getPublicFacilityDisplayBoard,
  getPublicTokenTrackerByCode,
  issueTokenForSlot,
  revokeKioskDevice,
  transitionQueueToken,
} from "@/services/queue-service";
import {
  assertSafePgTestDatabaseUrl,
  createTestPrismaClient,
  runWithBarrier,
} from "./pg-test-helper";

assertSafePgTestDatabaseUrl();

const ownerPrisma = createTestPrismaClient({ max: 2 });
let appPrisma!: PrismaClient;
let auditReaderPrisma!: PrismaClient;

const tag = randomUUID().slice(0, 8);
const orgAId = `org_sb_a_${tag}`;
const facAId = `fac_sb_a_${tag}`;
const facACode = `SB${tag.slice(0, 6).toUpperCase()}`;
const depAId = `dep_sb_a_${tag}`;

const orgBId = `org_sb_b_${tag}`;
const facBId = `fac_sb_b_${tag}`;
const depBId = `dep_sb_b_${tag}`;

let adminA!: AuthenticatedUser;
let receptionA!: AuthenticatedUser;
let doctorA!: AuthenticatedUser;
let slotRaceId = "";
let slotFairId = "";
let queueSessionId = "";
const patientIds: string[] = [];

async function withTenant<T>(
  client: PrismaClient,
  orgId: string,
  facId: string,
  fn: (tx: Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0]) => Promise<T>
): Promise<T> {
  return client.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT
        set_config('app.current_org_id', ${orgId}, true),
        set_config('app.current_facility_id', ${facId}, true)
    `;
    return fn(tx);
  });
}

describe("Phase 17 Slice B — 16-Way Atomic Token Burst, Anti-Starvation Queue, Kiosk Auth & RLS", () => {
  beforeAll(async () => {
    const explicitApp = process.env.PG_APP_TEST_DATABASE_URL;
    const explicitReader = process.env.PG_AUDIT_READER_TEST_DATABASE_URL;
    if (!explicitApp || !explicitReader) {
      throw new Error("Set PG_APP_TEST_DATABASE_URL and PG_AUDIT_READER_TEST_DATABASE_URL");
    }
    appPrisma = createPgPrismaClient(explicitApp, { max: 2, connectionTimeoutMillis: 5_000 });
    auditReaderPrisma = createPgPrismaClient(explicitReader, { max: 1, connectionTimeoutMillis: 5_000 });

    const pwHash = await hashPassword("SliceBTest@123");

    await ownerPrisma.$transaction(async (tx) => {
      await tx.organization.createMany({
        data: [
          { id: orgAId, slug: `sb-a-${tag}`, name: "Slice B Hospital A" },
          { id: orgBId, slug: `sb-b-${tag}`, name: "Slice B Hospital B" },
        ],
      });
      await tx.facility.createMany({
        data: [
          { id: facAId, organizationId: orgAId, code: facACode, name: "Facility A", timezone: "Asia/Kolkata" },
          { id: facBId, organizationId: orgBId, code: `SB2${tag.slice(0, 5).toUpperCase()}`, name: "Facility B", timezone: "Asia/Kolkata" },
        ],
      });
      await tx.department.createMany({
        data: [
          { id: depAId, organizationId: orgAId, facilityId: facAId, code: "GEN", name: "General Medicine" },
          { id: depBId, organizationId: orgBId, facilityId: facBId, code: "GEN", name: "General Medicine" },
        ],
      });

      const adm = await tx.user.create({
        data: { name: "SB Admin", email: `sb.admin.${tag}@hims.test`, passwordHash: pwHash, role: "ADMIN" },
      });
      const rec = await tx.user.create({
        data: { name: "SB Reception", email: `sb.rec.${tag}@hims.test`, passwordHash: pwHash, role: "RECEPTION" },
      });
      const docU = await tx.user.create({
        data: { name: "SB Dr Rao", email: `sb.doc.${tag}@hims.test`, passwordHash: pwHash, role: "DOCTOR" },
      });

      await tx.facilityMembership.createMany({
        data: [
          { userId: adm.id, organizationId: orgAId, facilityId: facAId, role: "ADMIN" },
          { userId: rec.id, organizationId: orgAId, facilityId: facAId, role: "RECEPTION" },
          { userId: docU.id, organizationId: orgAId, facilityId: facAId, departmentId: depAId, role: "DOCTOR" },
        ],
      });

      const doc = await tx.doctor.create({
        data: {
          organizationId: orgAId,
          facilityId: facAId,
          departmentId: depAId,
          userId: docU.id,
          name: "Dr. Meera Rao",
          department: "General Medicine",
          speciality: "Internal Medicine",
          phone: "+91-9000000001",
          email: docU.email,
          availability: "Mon-Fri",
        },
      });

      await tx.priorityPolicy.create({
        data: {
          organizationId: orgAId,
          facilityId: facAId,
          departmentId: null,
          onsiteQuotaPct: 50,
          followupQuotaPct: 25,
          remoteQuotaPct: 25,
          releaseMinutesBeforeEnd: 15,
          maxConsecutiveOnsite: 2,
        },
      });

      const todayLocal = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());

      const qs = await tx.queueSession.create({
        data: {
          organizationId: orgAId,
          facilityId: facAId,
          departmentId: depAId,
          doctorId: doc.id,
          serviceDateLocal: todayLocal,
          timezone: "Asia/Kolkata",
          tokenPrefix: "GEN",
        },
      });
      queueSessionId = qs.id;

      const raceStartAt = new Date(Date.now() + 2 * 60 * 60_000);
      const raceEndAt = new Date(raceStartAt.getTime() + 30 * 60_000);
      const fairStartAt = raceEndAt;
      const fairEndAt = new Date(fairStartAt.getTime() + 30 * 60_000);

      // Slot 1: 16-way race for last 3 seats (already released to shared so all 16 contend directly on capacity=3)
      const sRace = await tx.slotInstance.create({
        data: {
          organizationId: orgAId,
          facilityId: facAId,
          departmentId: depAId,
          doctorId: doc.id,
          serviceDateLocal: todayLocal,
          timezone: "Asia/Kolkata",
          startAt: raceStartAt,
          endAt: raceEndAt,
          effectiveCapacity: 3,
          onsiteQuota: 3,
          followupQuota: 0,
          remoteQuota: 0,
          releaseAt: new Date("2020-01-01T00:00:00.000Z"),
          status: "OPEN",
        },
      });
      slotRaceId = sRace.id;

      // Slot 2: Fairness & lifecycle testing (capacity=10)
      const sFair = await tx.slotInstance.create({
        data: {
          organizationId: orgAId,
          facilityId: facAId,
          departmentId: depAId,
          doctorId: doc.id,
          serviceDateLocal: todayLocal,
          timezone: "Asia/Kolkata",
          startAt: fairStartAt,
          endAt: fairEndAt,
          effectiveCapacity: 10,
          onsiteQuota: 5,
          followupQuota: 2,
          remoteQuota: 2,
          releaseAt: new Date("2020-01-01T00:00:00.000Z"),
          status: "OPEN",
        },
      });
      slotFairId = sFair.id;

      // 22 synthetic patients for 16-way race + fairness/kiosk tests
      for (let i = 1; i <= 22; i++) {
        const p = await tx.patient.create({
          data: {
            organizationId: orgAId,
            facilityId: facAId,
            uhid: `SB-${tag}-${String(i).padStart(3, "0")}`,
            fullName: `Synthetic Secret Patient ${i}`,
            canonicalName: `synthetic secret patient ${i}`,
            ageYears: 30 + (i % 30),
            gender: i % 2 === 0 ? "FEMALE" : "MALE",
            phone: `+91-98111${String(10000 + i)}`,
            canonicalPhone: `98111${String(10000 + i)}`,
            address: "123 Confidential Lane",
            emergencyContactName: "Emergency Kin",
            emergencyContactPhone: "+91-9800000000",
          },
        });
        patientIds.push(p.id);
      }

      adminA = { id: adm.id, name: adm.name, email: adm.email, role: "ADMIN", active: true, organizationId: orgAId, facilityId: facAId };
      receptionA = { id: rec.id, name: rec.name, email: rec.email, role: "RECEPTION", active: true, organizationId: orgAId, facilityId: facAId };
      doctorA = { id: docU.id, name: docU.name, email: docU.email, role: "DOCTOR", active: true, doctorId: doc.id, organizationId: orgAId, facilityId: facAId };
    });
  });

  afterAll(async () => {
    try {
      await ownerPrisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
        await tx.auditLog.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.queueEvent.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.queueToken.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.appointment.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.kioskDevice.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.queueSession.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.slotInstance.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.priorityPolicy.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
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

  it("1. 16-way concurrent barrier burst for last 3 seats -> exact 3 wins, 13 rejected (409), 0 oversells, 0 duplicate tokenSeq", async () => {
    const tasks = Array.from({ length: 16 }, (_, idx) => () =>
      issueTokenForSlot(
        {
          slotId: slotRaceId,
          patientId: patientIds[idx],
          visitType: "NEW",
          channel: "RECEPTION",
          reason: `Burst test ${idx + 1}`,
          autoCheckIn: true,
        },
        { kind: "STAFF", actor: receptionA }
      )
    );

    const results = await runWithBarrier(tasks);
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    expect(fulfilled).toHaveLength(3);
    expect(rejected).toHaveLength(13);
    for (const r of rejected) {
      expect(r.reason).toMatchObject({ statusCode: 409, code: "SLOT_FULL" });
    }

    const slotAfter = await ownerPrisma.slotInstance.findUniqueOrThrow({ where: { id: slotRaceId } });
    expect(slotAfter.onsiteBooked + slotAfter.followupBooked + slotAfter.remoteBooked + slotAfter.sharedBooked).toBe(3);

    const tokens = await ownerPrisma.queueToken.findMany({
      where: { slotId: slotRaceId },
      orderBy: { tokenSeq: "asc" },
    });
    expect(tokens.map((t) => t.tokenSeq)).toEqual([1, 2, 3]);
    expect(new Set(tokens.map((t) => t.tokenDisplay)).size).toBe(3);
  });

  it("2. Idempotent token replay returns exact same token; exact-once cancel releases bucket once only", async () => {
    const idemKey = `idem-sb-${tag}-001`;
    const first = await issueTokenForSlot(
      {
        slotId: slotFairId,
        patientId: patientIds[16],
        visitType: "NEW",
        channel: "RECEPTION",
        reason: "Idempotency check",
        idempotencyKey: idemKey,
        autoCheckIn: true,
      },
      { kind: "STAFF", actor: receptionA }
    );
    expect(first.replayed).toBe(false);
    expect(first.accessCodeOnce).toBeTruthy();

    const replay = await issueTokenForSlot(
      {
        slotId: slotFairId,
        patientId: patientIds[16],
        visitType: "NEW",
        channel: "RECEPTION",
        reason: "Idempotency check",
        idempotencyKey: idemKey,
        autoCheckIn: true,
      },
      { kind: "STAFF", actor: receptionA }
    );
    expect(replay.replayed).toBe(true);
    expect(replay.token.id).toBe(first.token.id);
    expect(replay.token.tokenSeq).toBe(first.token.tokenSeq);

    const slotBefore = await ownerPrisma.slotInstance.findUniqueOrThrow({ where: { id: slotFairId } });
    expect(slotBefore.onsiteBooked).toBe(1);

    await transitionQueueToken(first.token.id, "CANCEL", "Patient requested reschedule", receptionA);
    const slotAfterCancel = await ownerPrisma.slotInstance.findUniqueOrThrow({ where: { id: slotFairId } });
    expect(slotAfterCancel.onsiteBooked).toBe(0);

    // Double cancel rejects cleanly and never decrements below zero
    await expect(
      transitionQueueToken(first.token.id, "CANCEL", "Duplicate cancel", receptionA)
    ).rejects.toMatchObject({ statusCode: 409, code: "TOKEN_ALREADY_FINALIZED" });
    const slotAfterDouble = await ownerPrisma.slotInstance.findUniqueOrThrow({ where: { id: slotFairId } });
    expect(slotAfterDouble.onsiteBooked).toBe(0);
  });

  it("3. Anti-starvation fairness (maxConsecutiveOnsite=2) & clinical-only EMERGENCY escalation", async () => {
    // First drain the 3 waiting onsite tokens from slotRace (or cancel them so slotFair queue is isolated)
    const raceTokens = await ownerPrisma.queueToken.findMany({ where: { slotId: slotRaceId } });
    for (const rt of raceTokens) {
      await transitionQueueToken(rt.id, "CANCEL", "Clearing burst test queue", receptionA);
    }

    const w1 = await issueTokenForSlot({ slotId: slotFairId, patientId: patientIds[17], visitType: "NEW", channel: "RECEPTION", reason: "Walk-in 1", autoCheckIn: true }, { kind: "STAFF", actor: receptionA });
    const w2 = await issueTokenForSlot({ slotId: slotFairId, patientId: patientIds[18], visitType: "NEW", channel: "RECEPTION", reason: "Walk-in 2", autoCheckIn: true }, { kind: "STAFF", actor: receptionA });
    const w3 = await issueTokenForSlot({ slotId: slotFairId, patientId: patientIds[19], visitType: "NEW", channel: "RECEPTION", reason: "Walk-in 3", autoCheckIn: true }, { kind: "STAFF", actor: receptionA });
    const f1 = await issueTokenForSlot({ slotId: slotFairId, patientId: patientIds[20], visitType: "FOLLOW_UP", channel: "RECEPTION", reason: "Follow-up 1", autoCheckIn: true }, { kind: "STAFF", actor: receptionA });
    const r1 = await issueTokenForSlot({ slotId: slotFairId, patientId: patientIds[21], visitType: "NEW", channel: "REMOTE_PATIENT", reason: "Remote 1", autoCheckIn: true }, { kind: "STAFF", actor: receptionA });

    // RECEPTION cannot escalate to EMERGENCY (clinical override strictly DOCTOR/ADMIN)
    await expect(
      transitionQueueToken(r1.token.id, "ESCALATE", "Reception trying escalation", receptionA)
    ).rejects.toMatchObject({ statusCode: 403 });

    // Call sequence: ONSITE w1 -> ONSITE w2 -> FOLLOW_UP f1 (anti-starvation!) -> EMERGENCY r1 -> ONSITE w3
    // Under E-H12b each CALLED token must be completed/held before calling the next token (no stranded active tokens).
    const c1 = await callNextToken(queueSessionId, doctorA);
    expect(c1.called?.id).toBe(w1.token.id);
    await transitionQueueToken(w1.token.id, "HOLD", "Completed room step", doctorA);

    const c2 = await callNextToken(queueSessionId, doctorA);
    expect(c2.called?.id).toBe(w2.token.id);
    await transitionQueueToken(w2.token.id, "HOLD", "Completed room step", doctorA);

    const c3 = await callNextToken(queueSessionId, doctorA);
    expect(c3.called?.id).toBe(f1.token.id);
    await transitionQueueToken(f1.token.id, "HOLD", "Completed room step", doctorA);

    // Doctor escalates r1 -> EMERGENCY jumps directly ahead of w3!
    await transitionQueueToken(r1.token.id, "ESCALATE", "Acute chest discomfort reported", doctorA);
    const c4 = await callNextToken(queueSessionId, doctorA);
    expect(c4.called?.id).toBe(r1.token.id);
    await transitionQueueToken(r1.token.id, "HOLD", "Completed room step", doctorA);

    const c5 = await callNextToken(queueSessionId, doctorA);
    expect(c5.called?.id).toBe(w3.token.id);

    // Verify public zero-PII tracker & TV board + zero patient fields leaked
    const tracker = await getPublicTokenTrackerByCode(w3.accessCodeOnce!);
    expect(tracker).toBeTruthy();
    const trackerJson = JSON.stringify(tracker);
    expect(trackerJson).not.toMatch(/Synthetic Secret Patient|98111|Confidential Lane|SB-/);
    expect(tracker?.tokenDisplay).toBe(w3.token.tokenDisplay);

    const board = await getPublicFacilityDisplayBoard(facACode);
    expect(board).toBeTruthy();
    const boardJson = JSON.stringify(board);
    expect(boardJson).not.toMatch(/Synthetic Secret Patient|98111|Confidential Lane|SB-/);
    expect(board?.boards[0]?.nowServing).toBe(w3.token.tokenDisplay);
  }, 150_000);

  it("4. KioskDevice auth, revocation, RLS isolation & append-only QueueEvent enforcement", async () => {
    const created = await createKioskDevice(
      { deviceCode: "KIOSK-01", label: "Main Lobby Kiosk", departmentId: depAId },
      adminA
    );
    const tokenHash = hashOpaqueToken(created.plainTokenOnce);
    const resolved = await appPrisma.$queryRaw<Array<{ kiosk_device_id: string }>>`
      SELECT kiosk_device_id FROM public.resolve_kiosk_device(${tokenHash})
    `;
    expect(resolved[0]?.kiosk_device_id).toBe(created.device.id);

    // Issue a real kiosk token (no staff cookie, createdById MUST be NULL, kioskDeviceId populated)
    const kioskIssued = await issueTokenForSlot(
      {
        slotId: slotFairId,
        patientId: patientIds[0],
        visitType: "NEW",
        channel: "KIOSK",
        reason: "Lobby kiosk walk-in",
        autoCheckIn: true,
      },
      {
        kind: "KIOSK",
        device: {
          id: created.device.id,
          organizationId: orgAId,
          facilityId: facAId,
          departmentId: depAId,
          deviceCode: created.device.deviceCode,
          label: created.device.label,
        },
      }
    );
    expect(kioskIssued.appointment.createdById).toBeNull();
    expect(kioskIssued.appointment.kioskDeviceId).toBe(created.device.id);
    expect(kioskIssued.token.channel).toBe("KIOSK");

    await revokeKioskDevice(created.device.id, adminA);
    const afterRevoke = await appPrisma.$queryRaw<Array<{ kiosk_device_id: string }>>`
      SELECT kiosk_device_id FROM public.resolve_kiosk_device(${tokenHash})
    `;
    expect(afterRevoke).toEqual([]);

    // Cross-tenant isolation as hims_app
    const crossTokens = await withTenant(appPrisma, orgBId, facBId, (tx) =>
      tx.queueToken.findMany()
    );
    expect(crossTokens).toEqual([]);

    // QueueEvent is strictly append-only (UPDATE/DELETE rejected with 42501)
    await expect(
      withTenant(appPrisma, orgAId, facAId, (tx) =>
        tx.$executeRaw`UPDATE "QueueEvent" SET "reason" = 'tampered'`
      )
    ).rejects.toThrow(/42501|permission denied/i);

    await expect(
      withTenant(appPrisma, orgAId, facAId, (tx) =>
        tx.$executeRaw`DELETE FROM "QueueEvent"`
      )
    ).rejects.toThrow(/42501|permission denied/i);

    // hims_audit_reader holds ZERO access to KioskDevice, QueueToken, QueueEvent
    for (const tbl of ["KioskDevice", "QueueToken", "QueueEvent"]) {
      await expect(
        auditReaderPrisma.$queryRawUnsafe(`SELECT count(*) FROM "${tbl}"`)
      ).rejects.toThrow(/42501|permission denied/i);
    }
  });
});
