import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "@/lib/password";
import { prisma } from "@/lib/prisma";
import type { AuthenticatedUser } from "@/lib/rbac";
import { createBill, recordPaymentWithStatus } from "@/services/billing-service";
import {
  callNextToken,
  issueTokenForSlot,
  sweepStaleCalledTokens,
} from "@/services/queue-service";
import {
  acceptWaitlistOffer,
  createWaitlistEntry,
  offerWaitlistVacancy,
} from "@/services/waitlist-service";
import { assertSafePgTestDatabaseUrl, createTestPrismaClient, futureLocalDate, futureSlotWindow } from "./pg-test-helper";

const e3bWlDate = futureLocalDate(6);

assertSafePgTestDatabaseUrl();
const ownerPrisma = createTestPrismaClient({ max: 4 });

const tag = randomUUID().slice(0, 8);
const orgId = `org_e3b_${tag}`;
const facId = `fac_e3b_${tag}`;
const facCode = `E3B${tag.slice(0, 5).toUpperCase()}`;
const depId = `dep_e3b_${tag}`;

let adminUser!: AuthenticatedUser;
let doctorUser!: AuthenticatedUser;
let adminUserId = "";
let doctorUserId = "";
let doctorId = "";
let slotCalledId = "";
let slotWl1Id = "";
let slotWl2Id = "";
let p1Id = "";
let p2Id = "";

describe("Batch E3-B — Real PostgreSQL 18 Regressions (#15, #16, #24 under hims_app)", () => {
  beforeAll(async () => {
    const runtimeRole = await prisma.$queryRaw<
      Array<{ current_user: string; rolbypassrls: boolean }>
    >`
      SELECT current_user, r.rolbypassrls
      FROM pg_roles r
      WHERE r.rolname = current_user
    `;
    if (runtimeRole[0]?.current_user !== "hims_app" || runtimeRole[0]?.rolbypassrls !== false) {
      throw new Error(
        `DATABASE_URL must point to least-privilege hims_app (got ${runtimeRole[0]?.current_user ?? "unknown"})`
      );
    }

    const pwHash = await hashPassword("BatchE3bTest@123");
    await ownerPrisma.$transaction(async (tx) => {
      await tx.organization.create({
        data: { id: orgId, slug: `e3b-${tag}`, name: "Batch E3B Hospital" },
      });
      await tx.facility.create({
        data: { id: facId, organizationId: orgId, code: facCode, name: "E3B Main", timezone: "Asia/Kolkata" },
      });
      await tx.department.create({
        data: { id: depId, organizationId: orgId, facilityId: facId, code: "GEN", name: "General Medicine" },
      });
      const adm = await tx.user.create({
        data: { name: "E3B Admin", email: `e3b.adm.${tag}@hims.test`, passwordHash: pwHash, role: "ADMIN" },
      });
      adminUserId = adm.id;
      const docU = await tx.user.create({
        data: { name: "Dr. E3B", email: `e3b.doc.${tag}@hims.test`, passwordHash: pwHash, role: "DOCTOR" },
      });
      doctorUserId = docU.id;
      await tx.facilityMembership.createMany({
        data: [
          { userId: adm.id, organizationId: orgId, facilityId: facId, role: "ADMIN" },
          { userId: docU.id, organizationId: orgId, facilityId: facId, role: "DOCTOR" },
        ],
      });
      const doc = await tx.doctor.create({
        data: {
          organizationId: orgId,
          facilityId: facId,
          departmentId: depId,
          userId: docU.id,
          name: "Dr. E3B Clinician",
          department: "General Medicine",
          speciality: "Physician",
          phone: "+91-9000003300",
          email: `e3b.docp.${tag}@hims.test`,
          availability: "Mon-Sat",
        },
      });
      doctorId = doc.id;
      await tx.priorityPolicy.create({
        data: { organizationId: orgId, facilityId: facId, maxConsecutiveOnsite: 2, maxActiveGuestBookingsPerPhone: 2 },
      });

      const base = {
        organizationId: orgId,
        facilityId: facId,
        departmentId: depId,
        doctorId,
        timezone: "Asia/Kolkata",
        releaseAt: new Date("2020-01-01T00:00:00.000Z"),
        status: "OPEN" as const,
      };
      const wCalled = futureSlotWindow(5, 8, 30, 30);
      const wWl1 = futureSlotWindow(6, 9, 30, 30);
      const wWl2 = futureSlotWindow(6, 10, 30, 30);
      slotCalledId = (
        await tx.slotInstance.create({
          data: {
            ...base,
            serviceDateLocal: wCalled.serviceDateLocal,
            startAt: wCalled.startAt,
            endAt: wCalled.endAt,
            effectiveCapacity: 2,
            onsiteQuota: 2,
            followupQuota: 0,
            remoteQuota: 0,
          },
        })
      ).id;
      slotWl1Id = (
        await tx.slotInstance.create({
          data: {
            ...base,
            serviceDateLocal: wWl1.serviceDateLocal,
            startAt: wWl1.startAt,
            endAt: wWl1.endAt,
            effectiveCapacity: 1,
            onsiteQuota: 1,
            followupQuota: 0,
            remoteQuota: 0,
          },
        })
      ).id;
      slotWl2Id = (
        await tx.slotInstance.create({
          data: {
            ...base,
            serviceDateLocal: wWl2.serviceDateLocal,
            startAt: wWl2.startAt,
            endAt: wWl2.endAt,
            effectiveCapacity: 1,
            onsiteQuota: 1,
            followupQuota: 0,
            remoteQuota: 0,
          },
        })
      ).id;

      p1Id = (
        await tx.patient.create({
          data: {
            organizationId: orgId,
            facilityId: facId,
            uhid: `HIMS-E3B-1-${tag}`,
            fullName: "E3B Patient One",
            canonicalName: "e3b patient one",
            ageYears: 31,
            gender: "MALE",
            phone: "9855566601",
            canonicalPhone: "9855566601",
            address: "Synthetic",
            emergencyContactName: "EC",
            emergencyContactPhone: "9855566601",
          },
        })
      ).id;
      p2Id = (
        await tx.patient.create({
          data: {
            organizationId: orgId,
            facilityId: facId,
            uhid: `HIMS-E3B-2-${tag}`,
            fullName: "E3B Patient Two",
            canonicalName: "e3b patient two",
            ageYears: 29,
            gender: "FEMALE",
            phone: "9855566602",
            canonicalPhone: "9855566602",
            address: "Synthetic",
            emergencyContactName: "EC",
            emergencyContactPhone: "9855566602",
          },
        })
      ).id;

      adminUser = { id: adm.id, name: adm.name, email: adm.email, role: "ADMIN", active: true, organizationId: orgId, facilityId: facId };
      doctorUser = { id: docU.id, name: docU.name, email: docU.email, role: "DOCTOR", doctorId: doc.id, active: true, organizationId: orgId, facilityId: facId };
    });
  });

  afterAll(async () => {
    try {
      await ownerPrisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
        await tx.auditLog.deleteMany({ where: { organizationId: orgId } });
        await tx.payment.deleteMany({ where: { organizationId: orgId } });
        await tx.billItem.deleteMany({ where: { organizationId: orgId } });
        await tx.bill.deleteMany({ where: { organizationId: orgId } });
        await tx.notificationDelivery.deleteMany({ where: { organizationId: orgId } });
        await tx.waitlistEntry.deleteMany({ where: { organizationId: orgId } });
        await tx.queueEvent.deleteMany({ where: { organizationId: orgId } });
        await tx.queueToken.deleteMany({ where: { organizationId: orgId } });
        await tx.appointment.deleteMany({ where: { organizationId: orgId } });
        await tx.queueSession.deleteMany({ where: { organizationId: orgId } });
        await tx.slotInstance.deleteMany({ where: { organizationId: orgId } });
        await tx.priorityPolicy.deleteMany({ where: { organizationId: orgId } });
        await tx.patient.deleteMany({ where: { organizationId: orgId } });
        await tx.doctor.deleteMany({ where: { organizationId: orgId } });
        await tx.facilityMembership.deleteMany({ where: { organizationId: orgId } });
        const ids = [adminUserId, doctorUserId].filter(Boolean);
        if (ids.length > 0) await tx.user.deleteMany({ where: { id: { in: ids } } });
        await tx.department.deleteMany({ where: { organizationId: orgId } });
        await tx.facility.deleteMany({ where: { organizationId: orgId } });
        await tx.organization.deleteMany({ where: { id: orgId } });
      });
    } finally {
      await ownerPrisma.$disconnect();
    }
  });

  it("#15: sweepStaleCalledTokens moves unattended CALLED tokens to ON_HOLD, clears currentTokenId, and unblocks callNextToken", async () => {
    const t1 = await issueTokenForSlot(
      { slotId: slotCalledId, patientId: p1Id, visitType: "NEW", channel: "RECEPTION", reason: "Call stall test 1", autoCheckIn: true },
      { kind: "STAFF", actor: adminUser }
    );
    const t2 = await issueTokenForSlot(
      { slotId: slotCalledId, patientId: p2Id, visitType: "NEW", channel: "RECEPTION", reason: "Call stall test 2", autoCheckIn: true },
      { kind: "STAFF", actor: adminUser }
    );
    const called1 = await callNextToken(t1.token.queueSessionId, doctorUser);
    expect(called1.called?.id).toBe(t1.token.id);

    // Backdate calledAt past 10m timeout (fresh call must NOT be swept)
    const freshSweep = await sweepStaleCalledTokens({ organizationId: orgId, facilityId: facId }, null, 10);
    expect(freshSweep.heldCount).toBe(0);

    await ownerPrisma.queueToken.update({
      where: { id: t1.token.id },
      data: { calledAt: new Date(Date.now() - 15 * 60_000) },
    });

    const staleSweep = await sweepStaleCalledTokens({ organizationId: orgId, facilityId: facId }, null, 10);
    expect(staleSweep.heldCount).toBe(1);

    // E3-B.1 (#15): Guard direct NaN args and verify UTC comparison inside a non-UTC (Asia/Kolkata) PG session
    const nanSweep = await sweepStaleCalledTokens({ organizationId: orgId, facilityId: facId }, null, Number.NaN, Number.NaN);
    expect(nanSweep.heldCount).toBe(0);

    const tok1After = await ownerPrisma.queueToken.findUniqueOrThrow({ where: { id: t1.token.id } });
    expect(tok1After.status).toBe("ON_HOLD");
    const sessAfter = await ownerPrisma.queueSession.findUniqueOrThrow({ where: { id: t1.token.queueSessionId } });
    expect(sessAfter.currentTokenId).toBeNull();
    expect(
      await ownerPrisma.auditLog.count({
        where: { organizationId: orgId, action: "QUEUE_TOKEN_AUTO_HELD", entityId: t1.token.id },
      })
    ).toBe(1);

    // Doctor can immediately call the next patient!
    const called2 = await callNextToken(t2.token.queueSessionId, doctorUser);
    expect(called2.called?.id).toBe(t2.token.id);

    // Non-UTC PG session check: a freshly called token MUST NOT appear stale under Asia/Kolkata (+05:30)
    const tzCheck = await ownerPrisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL TimeZone = 'Asia/Kolkata'`;
      return tx.$queryRaw<Array<{ stale_utc: boolean }>>`
        SELECT (qt."calledAt" <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - make_interval(mins => 10)) AS stale_utc
        FROM "QueueToken" qt
        WHERE qt."id" = ${t2.token.id}
      `;
    });
    expect(tzCheck[0]?.stale_utc).toBe(false);
  });

  it("#16: prevents double-offering same patient in same dept/date under concurrency, rejects whitespace/wrong offerCode, and clears offerTokenHash on accept", async () => {
    const wl1 = await createWaitlistEntry(
      { departmentId: depId, doctorId, patientId: p1Id, visitType: "FOLLOW_UP", preferredDateLocal: e3bWlDate },
      adminUser
    );
    await createWaitlistEntry(
      { departmentId: depId, doctorId, patientId: p1Id, visitType: "NEW", preferredDateLocal: e3bWlDate },
      adminUser
    );

    // E3-B.1 (#16): Concurrent cross-slot offers for the same patient/dept/date MUST yield at most 1 offer
    const [raceA, raceB] = await Promise.all([
      offerWaitlistVacancy(slotWl1Id, 30, adminUser),
      offerWaitlistVacancy(slotWl2Id, 30, adminUser),
    ]);
    const winners = [raceA, raceB].filter((r): r is NonNullable<typeof r> => r !== null);
    expect(winners.length).toBe(1);
    const offered1 = winners[0];
    expect(offered1.entry.id).toBe(wl1.id);
    expect(offered1.offerCodeOnce).toBeTruthy();

    // Whitespace-only or wrong offerCode MUST fail 403 INVALID_OFFER_TOKEN
    await expect(
      acceptWaitlistOffer(wl1.id, `wl-ws-${tag}`, adminUser, "   ")
    ).rejects.toMatchObject({ statusCode: 403, code: "INVALID_OFFER_TOKEN" });
    await expect(
      acceptWaitlistOffer(wl1.id, `wl-bad-${tag}`, adminUser, "WRONG_OFFER_CODE_1234567890")
    ).rejects.toMatchObject({ statusCode: 403, code: "INVALID_OFFER_TOKEN" });

    // Valid offerCode succeeds, clears offerTokenHash, and records acceptedWithoutOfferCode=false
    const accepted = await acceptWaitlistOffer(wl1.id, `wl-ok-${tag}`, adminUser, offered1.offerCodeOnce);
    expect(accepted.token?.id).toBeTruthy();
    const wl1After = await ownerPrisma.waitlistEntry.findUniqueOrThrow({ where: { id: wl1.id } });
    expect(wl1After.status).toBe("ACCEPTED");
    expect(wl1After.offerTokenHash).toBeNull();

    const audit = await ownerPrisma.auditLog.findFirstOrThrow({
      where: { organizationId: orgId, action: "WAITLIST_ACCEPTED", entityId: wl1.id },
    });
    expect((audit.details as { acceptedWithoutOfferCode?: boolean }).acceptedWithoutOfferCode).toBe(false);
  });

  it("#24: idempotent payment replay returns immutable payment receipt alongside live bill state after intervening refund", async () => {
    const bill = await createBill(
      {
        patientId: p1Id,
        discountPaise: 0,
        taxRateBps: 0,
        items: [{ category: "PROCEDURE", description: "Replay Test", quantity: 1, unitPricePaise: 100_000 }],
      },
      adminUser
    );
    const payKey = `e3b-pay-${tag}`;
    const first = await recordPaymentWithStatus(
      bill.id,
      { kind: "PAYMENT", amountPaise: 100_000, mode: "CASH", idempotencyKey: payKey },
      adminUser
    );
    expect(first.replayed).toBe(false);
    expect(first.replaySemantics).toBe("IMMUTABLE_PAYMENT_LIVE_BILL");
    expect(first.payment?.amountPaise).toBe(100_000);
    expect(first.bill.amountPaidPaise).toBe(100_000);

    // Intervening refund changes live bill balance
    await recordPaymentWithStatus(
      bill.id,
      { kind: "REFUND", amountPaise: 30_000, mode: "CASH", reason: "Partial adjustment", idempotencyKey: `e3b-ref-${tag}` },
      adminUser
    );

    // Replay original payment key -> payment receipt stays immutable (100_000 PAYMENT), bill reflects live 70_000
    const replay = await recordPaymentWithStatus(
      bill.id,
      { kind: "PAYMENT", amountPaise: 100_000, mode: "CASH", idempotencyKey: payKey },
      adminUser
    );
    expect(replay.replayed).toBe(true);
    expect(replay.replaySemantics).toBe("IMMUTABLE_PAYMENT_LIVE_BILL");
    expect(replay.payment?.id).toBe(first.payment?.id);
    expect(replay.payment?.amountPaise).toBe(100_000);
    expect(replay.payment?.kind).toBe("PAYMENT");
    expect(replay.bill.amountPaidPaise).toBe(70_000);
  });
});
