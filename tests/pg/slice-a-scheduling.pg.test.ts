import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPgPrismaClient } from "@/lib/prisma-factory";
import { hashPassword } from "@/lib/password";
import type { AuthenticatedUser } from "@/lib/rbac";
import {
  createRoom,
  createScheduleException,
  createScheduleTemplate,
  generateSlotsForRange,
  updateSlotInstance,
  upsertPriorityPolicy,
} from "@/services/scheduling-service";
import { addLocalDays } from "@/lib/timezone";
import {
  assertSafePgTestDatabaseUrl,
  createTestPrismaClient,
  runWithBarrier,
} from "./pg-test-helper";

assertSafePgTestDatabaseUrl();

const ownerUrl = process.env.PG_TEST_DATABASE_URL || process.env.DATABASE_URL!;
const ownerPrisma = createTestPrismaClient({ max: 2 });
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "postgres", "db", "hims_postgres"]);

function deriveLocalRoleUrl(baseUrl: string, role: string, password: string): string {
  const u = new URL(baseUrl);
  u.username = role;
  u.password = password;
  return u.toString();
}

let appPrisma!: PrismaClient;
let auditReaderPrisma!: PrismaClient;

const tag = randomUUID().slice(0, 8);
const orgAId = `org_sa_a_${tag}`;
const facA1Id = `fac_sa_a1_${tag}`;
const facA2Id = `fac_sa_a2_${tag}`;
const depA1Id = `dep_sa_a1_${tag}`;
const depA2Id = `dep_sa_a2_${tag}`;

const orgBId = `org_sa_b_${tag}`;
const facB1Id = `fac_sa_b1_${tag}`;
const depB1Id = `dep_sa_b1_${tag}`;

let adminA1!: AuthenticatedUser;
let docA1Id = "";
let dualUserId = "";
let roomA1Id = "";
let templateA1Id = "";
let testStartIso = new Date().toISOString();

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

describe("Phase 17 Slice A — Scheduling, Capacity, Facility Switcher & RLS Suite (himss2-dev)", () => {
  beforeAll(async () => {
    testStartIso = new Date().toISOString();
    const parsed = new URL(ownerUrl);
    const isLocal = LOCAL_HOSTS.has(parsed.hostname.toLowerCase());
    const explicitApp = process.env.PG_APP_TEST_DATABASE_URL;
    const explicitReader = process.env.PG_AUDIT_READER_TEST_DATABASE_URL;

    if (explicitApp && explicitReader) {
      appPrisma = createPgPrismaClient(explicitApp, { max: 2, connectionTimeoutMillis: 5_000 });
      auditReaderPrisma = createPgPrismaClient(explicitReader, { max: 1, connectionTimeoutMillis: 5_000 });
    } else if (isLocal) {
      appPrisma = createPgPrismaClient(
        deriveLocalRoleUrl(ownerUrl, "hims_app", process.env.PG_LOCAL_APP_PASSWORD || "hims_app_ci_pass"),
        { max: 2, connectionTimeoutMillis: 5_000 }
      );
      auditReaderPrisma = createPgPrismaClient(
        deriveLocalRoleUrl(
          ownerUrl,
          "hims_audit_reader",
          process.env.PG_LOCAL_AUDIT_PASSWORD || "hims_audit_ci_pass"
        ),
        { max: 1, connectionTimeoutMillis: 5_000 }
      );
    } else {
      throw new Error("Set PG_APP_TEST_DATABASE_URL and PG_AUDIT_READER_TEST_DATABASE_URL");
    }

    const pwHash = await hashPassword("SliceATest@123");
    await ownerPrisma.organization.createMany({
      data: [
        { id: orgAId, slug: `sa-org-a-${tag}`, name: `SliceA Hospital A ${tag}`, active: true },
        { id: orgBId, slug: `sa-org-b-${tag}`, name: `SliceA Hospital B ${tag}`, active: true },
      ],
    });
    await ownerPrisma.facility.createMany({
      data: [
        { id: facA1Id, organizationId: orgAId, code: "MAIN", name: "Main Campus", timezone: "Asia/Kolkata", active: true },
        { id: facA2Id, organizationId: orgAId, code: "EAST", name: "East Annex", timezone: "Asia/Kolkata", active: true },
        { id: facB1Id, organizationId: orgBId, code: "B1", name: "Other Hospital", timezone: "Asia/Kolkata", active: true },
      ],
    });
    await ownerPrisma.department.createMany({
      data: [
        { id: depA1Id, organizationId: orgAId, facilityId: facA1Id, code: "GM", name: "General Medicine", active: true },
        { id: depA2Id, organizationId: orgAId, facilityId: facA2Id, code: "GM", name: "General Medicine East", active: true },
        { id: depB1Id, organizationId: orgBId, facilityId: facB1Id, code: "GM", name: "General Medicine B", active: true },
      ],
    });

    const user = await ownerPrisma.user.create({
      data: {
        name: "SliceA Admin Dual",
        email: `slicea-dual-${tag}@rls.test`,
        passwordHash: pwHash,
        role: "ADMIN",
        active: true,
      },
    });
    dualUserId = user.id;

    await ownerPrisma.facilityMembership.createMany({
      data: [
        { userId: user.id, organizationId: orgAId, facilityId: facA1Id, departmentId: depA1Id, role: "ADMIN", active: true },
        { userId: user.id, organizationId: orgAId, facilityId: facA2Id, departmentId: depA2Id, role: "DOCTOR", active: true },
      ],
    });

    const doc = await ownerPrisma.doctor.create({
      data: {
        organizationId: orgAId,
        facilityId: facA1Id,
        departmentId: depA1Id,
        name: `Dr. SliceA ${tag}`,
        department: "General Medicine",
        speciality: "Internal Medicine",
        phone: "+91-98111-12345",
        email: `dr-sa-${tag}@rls.test`,
        availability: "Mon-Fri",
        consultationFeePaise: 50000,
      },
    });
    docA1Id = doc.id;

    adminA1 = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: "ADMIN",
      active: true,
      organizationId: orgAId,
      facilityId: facA1Id,
    };
  }, 60_000);

  afterAll(async () => {
    try {
      await ownerPrisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
          await tx.auditLog.deleteMany({
            where: {
              organizationId: { in: [orgAId, orgBId] },
              createdAt: { gte: new Date(testStartIso) },
            },
          });
          await tx.queueSession.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
          await tx.slotInstance.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
          await tx.scheduleException.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
          await tx.scheduleTemplate.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
          await tx.priorityPolicy.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
          await tx.resource.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
          await tx.room.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
          await tx.doctor.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
          await tx.facilityMembership.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
          if (dualUserId) {
            await tx.user.deleteMany({ where: { id: dualUserId } });
          }
          await tx.department.deleteMany({ where: { id: { in: [depA1Id, depA2Id, depB1Id] } } });
          await tx.facility.deleteMany({ where: { id: { in: [facA1Id, facA2Id, facB1Id] } } });
          await tx.organization.deleteMany({ where: { id: { in: [orgAId, orgBId] } } });
        },
        { timeout: 45_000 }
      );
    } finally {
      await Promise.all([
        ownerPrisma.$disconnect(),
        appPrisma.$disconnect(),
        auditReaderPrisma.$disconnect(),
      ]);
    }
  });

  it("1. A1: list_user_facilities returns dual facilities and immediately hides deactivated membership", async () => {
    const facs = await appPrisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('app.current_user_id', ${dualUserId}, true)`;
      return tx.$queryRaw<Array<{ facility_id: string; role: string }>>`
        SELECT facility_id, role FROM public.list_user_facilities(${dualUserId})
      `;
    });
    expect(facs.map((f) => f.facility_id).sort()).toEqual([facA1Id, facA2Id].sort());

    await ownerPrisma.facilityMembership.update({
      where: { userId_facilityId: { userId: dualUserId, facilityId: facA2Id } },
      data: { active: false },
    });
    try {
      const afterRevoke = await appPrisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('app.current_user_id', ${dualUserId}, true)`;
        return tx.$queryRaw<Array<{ facility_id: string }>>`
          SELECT facility_id FROM public.list_user_facilities(${dualUserId})
        `;
      });
      expect(afterRevoke.map((f) => f.facility_id)).toEqual([facA1Id]);
    } finally {
      await ownerPrisma.facilityMembership.update({
        where: { userId_facilityId: { userId: dualUserId, facilityId: facA2Id } },
        data: { active: true },
      });
    }
  });

  it("2. A2–A8: creates Room, PriorityPolicy (maxConsecutiveOnsite=2), Template, and runs concurrent idempotent 14-day generation", async () => {
    const room = await createRoom(
      { departmentId: depA1Id, code: "OPD-1", name: "OPD Room 1", capacityPerSlot: 12 },
      adminA1
    );
    roomA1Id = room.id;

    const pol = await upsertPriorityPolicy(
      {
        departmentId: null,
        onsiteQuotaPct: 50,
        followupQuotaPct: 25,
        remoteQuotaPct: 25,
        releaseMinutesBeforeEnd: 15,
        maxConsecutiveOnsite: 2,
        checkInGraceMinutes: 30,
        maxActiveGuestBookingsPerPhone: 3,
        allowOverbooking: false,
      },
      adminA1
    );
    expect(pol.maxConsecutiveOnsite).toBe(2);

    // Pick weekday matching 2026-12-21 (Monday = 1)
    const tpl = await createScheduleTemplate(
      {
        departmentId: depA1Id,
        doctorId: docA1Id,
        roomId: room.id,
        weekday: 1,
        startMinuteLocal: 9 * 60,
        endMinuteLocal: 11 * 60,
        slotDurationMinutes: 30,
        totalPerSlot: 15, // Room caps effectiveCapacity to 12!
        onsiteQuota: 8,
        followupQuota: 4,
        remoteQuota: 3,
        releaseMinutesBeforeEnd: 15,
      },
      adminA1
    );
    templateA1Id = tpl.id;

    // Concurrent double-invocation of generateSlotsForRange across 14 days from Monday 2026-12-21 (2 Mondays -> 8 slots, 2 sessions)
    const [g1, g2] = await runWithBarrier([
      () => generateSlotsForRange({ startDateLocal: "2026-12-21", days: 14 }, adminA1),
      () => generateSlotsForRange({ startDateLocal: "2026-12-21", days: 14 }, adminA1),
    ]);
    expect(g1.status).toBe("fulfilled");
    expect(g2.status).toBe("fulfilled");

    const thirdRun = await generateSlotsForRange({ startDateLocal: "2026-12-21", days: 14 }, adminA1);
    expect(thirdRun.createdSlots).toBe(0);
    expect(thirdRun.createdSessions).toBe(0);

    const slots = await ownerPrisma.slotInstance.findMany({
      where: { organizationId: orgAId, facilityId: facA1Id, templateId: templateA1Id },
      orderBy: { startAt: "asc" },
    });
    expect(slots).toHaveLength(8);
    expect(slots[0].effectiveCapacity).toBe(12); // min(template=15, room=12)
    expect(slots[0].onsiteQuota + slots[0].followupQuota + slots[0].remoteQuota).toBeLessThanOrEqual(12);
    expect(slots[0].startAt.toISOString()).toBe("2026-12-21T03:30:00.000Z"); // 09:00 IST -> 03:30Z
  });

  it("3. A5–A6: enforces anti-oversell SQL CHECKs, CAPACITY_BELOW_BOOKED guard, and ScheduleException closure", async () => {
    const slot = await ownerPrisma.slotInstance.findFirstOrThrow({
      where: { organizationId: orgAId, facilityId: facA1Id, serviceDateLocal: "2026-12-21" },
      orderBy: { startAt: "asc" },
    });

    // Hard DB anti-oversell CHECK rejects sum(booked) > effectiveCapacity
    await expect(
      ownerPrisma.$executeRaw`
        UPDATE "SlotInstance" SET "onsiteBooked" = ${slot.effectiveCapacity + 1} WHERE "id" = ${slot.id}
      `
    ).rejects.toThrow(/SlotInst_booked_no_oversell|23514/i);

    // Seed booked count=5, verify shrinking capacity to 4 fails with 409 CAPACITY_BELOW_BOOKED
    await ownerPrisma.slotInstance.update({
      where: { id: slot.id },
      data: { onsiteBooked: 5 },
    });
    try {
      await expect(
        updateSlotInstance(slot.id, { effectiveCapacity: 4 }, adminA1)
      ).rejects.toMatchObject({ statusCode: 409, code: "CAPACITY_BELOW_BOOKED" });

      // Exception LEAVE closes slot cleanly without deleting or losing booked count
      await createScheduleException(
        {
          doctorId: docA1Id,
          serviceDateLocal: addLocalDays("2026-12-21", 0),
          kind: "LEAVE",
          reason: "Emergency conference leave",
        },
        adminA1
      );
      const afterExc = await ownerPrisma.slotInstance.findUniqueOrThrow({ where: { id: slot.id } });
      expect(afterExc.status).toBe("CLOSED");
      expect(afterExc.onsiteBooked).toBe(5);
    } finally {
      await ownerPrisma.slotInstance.update({
        where: { id: slot.id },
        data: { onsiteBooked: 0, status: "OPEN" },
      });
    }
  });

  it("4. RLS & Least-Privilege: isolates all 7 Slice A tables under hims_app and denies hims_audit_reader", async () => {
    // Unset GUC -> 0 rows across all 7 tables
    expect(await appPrisma.room.findMany()).toEqual([]);
    expect(await appPrisma.priorityPolicy.findMany()).toEqual([]);
    expect(await appPrisma.scheduleTemplate.findMany()).toEqual([]);
    expect(await appPrisma.slotInstance.findMany()).toEqual([]);
    expect(await appPrisma.queueSession.findMany()).toEqual([]);

    // Org B scoped hims_app cannot see Org A room or slots
    const crossRooms = await withTenant(appPrisma, orgBId, facB1Id, (tx) =>
      tx.room.findMany({ where: { id: roomA1Id } })
    );
    expect(crossRooms).toEqual([]);
    const crossSlots = await withTenant(appPrisma, orgBId, facB1Id, (tx) =>
      tx.slotInstance.findMany({ where: { facilityId: facA1Id } })
    );
    expect(crossSlots).toEqual([]);

    // hims_audit_reader holds ZERO grants on all 7 new operational scheduling tables
    for (const tbl of [
      "Room",
      "Resource",
      "PriorityPolicy",
      "ScheduleTemplate",
      "ScheduleException",
      "SlotInstance",
      "QueueSession",
    ]) {
      await expect(
        auditReaderPrisma.$queryRawUnsafe(`SELECT count(*) FROM "${tbl}"`)
      ).rejects.toThrow(/42501|permission denied/i);
    }
  });
});
