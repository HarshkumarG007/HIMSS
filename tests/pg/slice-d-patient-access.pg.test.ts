import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPgPrismaClient } from "@/lib/prisma-factory";
import { hashPassword } from "@/lib/password";
import type { AuthenticatedUser } from "@/lib/rbac";
import { hashOpaqueToken } from "@/lib/queue-policy";
import {
  bookRemoteGuestAppointment,
  cancelPublicTokenByCode,
  kioskCheckInByCode,
  kioskRegisterAndIssueToken,
  sendGuestVerificationChallenge,
  updateFacilityAnnouncement,
} from "@/services/patient-access-service";
import {
  createKioskDevice,
  getPublicFacilityDisplayBoard,
  getPublicTokenTrackerByCode,
} from "@/services/queue-service";
import { assertSafePgTestDatabaseUrl, createTestPrismaClient } from "./pg-test-helper";

assertSafePgTestDatabaseUrl();

const ownerPrisma = createTestPrismaClient({ max: 2 });
let appPrisma!: PrismaClient;

const tag = randomUUID().slice(0, 8);
const orgAId = `org_sd_a_${tag}`;
const facAId = `fac_sd_a_${tag}`;
const facACode = `SD${tag.slice(0, 6).toUpperCase()}`;
const depAId = `dep_sd_a_${tag}`;
const orgBId = `org_sd_b_${tag}`;
const facBId = `fac_sd_b_${tag}`;
const depBId = `dep_sd_b_${tag}`;

let adminA!: AuthenticatedUser;
let adminB!: AuthenticatedUser;
let slotId = "";
let kioskDeviceA!: {
  id: string;
  organizationId: string;
  facilityId: string;
  departmentId: string | null;
  deviceCode: string;
  label: string;
};
let kioskDeviceB!: {
  id: string;
  organizationId: string;
  facilityId: string;
  departmentId: string | null;
  deviceCode: string;
  label: string;
};

describe("Phase 17 Slice D — Patient Access, Guest OTP Cap, Safe Matching, Kiosk Check-In & QR Expiry", () => {
  beforeAll(async () => {
    const explicitApp = process.env.PG_APP_TEST_DATABASE_URL;
    if (!explicitApp) throw new Error("Set PG_APP_TEST_DATABASE_URL");
    appPrisma = createPgPrismaClient(explicitApp, { max: 2, connectionTimeoutMillis: 5_000 });

    const pwHash = await hashPassword("SliceDTest@123");
    const todayLocal = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());

    await ownerPrisma.$transaction(async (tx) => {
      await tx.organization.createMany({
        data: [
          { id: orgAId, slug: `sd-a-${tag}`, name: "Slice D Hospital A" },
          { id: orgBId, slug: `sd-b-${tag}`, name: "Slice D Hospital B" },
        ],
      });
      await tx.facility.createMany({
        data: [
          { id: facAId, organizationId: orgAId, code: facACode, name: "Hospital A Main", timezone: "Asia/Kolkata" },
          { id: facBId, organizationId: orgBId, code: `SDB${tag.slice(0, 5).toUpperCase()}`, name: "Hospital B Main", timezone: "Asia/Kolkata" },
        ],
      });
      await tx.department.createMany({
        data: [
          { id: depAId, organizationId: orgAId, facilityId: facAId, code: "GEN", name: "General Medicine" },
          { id: depBId, organizationId: orgBId, facilityId: facBId, code: "GEN", name: "General Medicine" },
        ],
      });

      const admA = await tx.user.create({
        data: { name: "SD Admin A", email: `sd.adm.a.${tag}@hims.test`, passwordHash: pwHash, role: "ADMIN" },
      });
      const admB = await tx.user.create({
        data: { name: "SD Admin B", email: `sd.adm.b.${tag}@hims.test`, passwordHash: pwHash, role: "ADMIN" },
      });
      await tx.facilityMembership.createMany({
        data: [
          { userId: admA.id, organizationId: orgAId, facilityId: facAId, role: "ADMIN" },
          { userId: admB.id, organizationId: orgBId, facilityId: facBId, role: "ADMIN" },
        ],
      });

      const doc = await tx.doctor.create({
        data: {
          organizationId: orgAId,
          facilityId: facAId,
          departmentId: depAId,
          name: "Dr. Vikram Patel",
          department: "General Medicine",
          speciality: "Physician",
          phone: "+91-9000000099",
          email: `sd.doc.${tag}@hims.test`,
          availability: "Mon-Sat",
        },
      });

      await tx.priorityPolicy.create({
        data: {
          organizationId: orgAId,
          facilityId: facAId,
          maxConsecutiveOnsite: 2,
          maxActiveGuestBookingsPerPhone: 2,
        },
      });

      const slot = await tx.slotInstance.create({
        data: {
          organizationId: orgAId,
          facilityId: facAId,
          departmentId: depAId,
          doctorId: doc.id,
          serviceDateLocal: todayLocal,
          timezone: "Asia/Kolkata",
          startAt: new Date("2026-12-22T03:30:00.000Z"),
          endAt: new Date("2026-12-22T04:00:00.000Z"),
          effectiveCapacity: 10,
          onsiteQuota: 4,
          followupQuota: 2,
          remoteQuota: 3,
          releaseAt: new Date("2020-01-01T00:00:00.000Z"),
          status: "OPEN",
        },
      });
      slotId = slot.id;

      adminA = { id: admA.id, name: admA.name, email: admA.email, role: "ADMIN", active: true, organizationId: orgAId, facilityId: facAId };
      adminB = { id: admB.id, name: admB.name, email: admB.email, role: "ADMIN", active: true, organizationId: orgBId, facilityId: facBId };
    });

    const devA = await createKioskDevice({ deviceCode: "KD-A1", label: "Lobby A", departmentId: depAId }, adminA);
    const devB = await createKioskDevice({ deviceCode: "KD-B1", label: "Lobby B", departmentId: depBId }, adminB);
    kioskDeviceA = { id: devA.device.id, organizationId: orgAId, facilityId: facAId, departmentId: depAId, deviceCode: devA.device.deviceCode, label: devA.device.label };
    kioskDeviceB = { id: devB.device.id, organizationId: orgBId, facilityId: facBId, departmentId: depBId, deviceCode: devB.device.deviceCode, label: devB.device.label };
  });

  afterAll(async () => {
    try {
      await ownerPrisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
        await tx.loginAttempt.deleteMany({ where: { key: { contains: "127.9.9." } } });
        await tx.auditLog.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.notificationDelivery.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.notificationConsent.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.otpChallenge.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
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
      await ownerPrisma.$disconnect();
    }
  });

  it("1. Remote guest booking enforces honeypot, OTP stub, stays ISSUED, and safe-matches phone duplicates", async () => {
    const ip = "127.9.9.1";
    const phone = "+91-9822211101";

    // Honeypot rejected
    await expect(
      bookRemoteGuestAppointment(ip, {
        facilityCode: facACode,
        slotId,
        fullName: "Bot User",
        phone,
        ageYears: 30,
        gender: "OTHER",
        visitType: "NEW",
        reason: "Spam",
        challengeId: "otp_honeypot_check_01",
        verificationCode: "123456",
        honeypot: "https://evil.example",
      })
    ).rejects.toMatchObject({ statusCode: 400 });

    // Issue real DB-backed CSPRNG challenge for Facility A
    const c1 = await sendGuestVerificationChallenge(ip, { facilityCode: facACode, phone });
    expect(c1.challengeId).toMatch(/^otp_/);
    expect(c1.demoCodeHint).toMatch(/^\d{6}$/);

    // Wrong OTP rejected (and attempt counter commits!)
    const wrongCode = c1.demoCodeHint === "999999" ? "888888" : "999999";
    await expect(
      bookRemoteGuestAppointment(ip, {
        facilityCode: facACode,
        slotId,
        fullName: "Asha Singh",
        phone,
        ageYears: 34,
        gender: "FEMALE",
        visitType: "NEW",
        reason: "General checkup",
        challengeId: c1.challengeId,
        verificationCode: wrongCode,
      })
    ).rejects.toMatchObject({ statusCode: 401 });

    // Valid booking consumes challenge and stays ISSUED (NOT WAITING in physical queue!)
    const booked = await bookRemoteGuestAppointment(ip, {
      facilityCode: facACode,
      slotId,
      fullName: "Asha Singh",
      phone,
      ageYears: 34,
      gender: "FEMALE",
      visitType: "NEW",
      reason: "General checkup",
      challengeId: c1.challengeId,
      verificationCode: c1.demoCodeHint!,
      smsConsent: true,
    });
    expect(booked.status).toBe("ISSUED");
    expect(booked.isDemoVerificationStub).toBe(true);
    expect(JSON.stringify(booked)).not.toContain("Asha Singh");
    expect(JSON.stringify(booked)).not.toContain("9822211101");

    // Replaying the consumed challenge MUST fail 401
    await expect(
      bookRemoteGuestAppointment(ip, {
        facilityCode: facACode,
        slotId,
        fullName: "Asha Singh",
        phone,
        ageYears: 34,
        gender: "FEMALE",
        visitType: "NEW",
        reason: "Replay attempt",
        challengeId: c1.challengeId,
        verificationCode: c1.demoCodeHint!,
      })
    ).rejects.toMatchObject({ statusCode: 401 });

    // Issue fresh challenge for different-name duplicate phone check
    const c2 = await sendGuestVerificationChallenge(ip, { facilityCode: facACode, phone });

    // Different name sharing same phone MUST NOT auto-merge -> 409 STAFF_VERIFICATION_REQUIRED + AuditLog persisted!
    await expect(
      bookRemoteGuestAppointment(ip, {
        facilityCode: facACode,
        slotId,
        fullName: "Rohan Singh",
        phone,
        ageYears: 40,
        gender: "MALE",
        visitType: "NEW",
        reason: "Different family member",
        challengeId: c2.challengeId,
        verificationCode: c2.demoCodeHint!,
      })
    ).rejects.toMatchObject({ statusCode: 409, code: "STAFF_VERIFICATION_REQUIRED" });

    const dupAudit = await ownerPrisma.auditLog.count({
      where: { organizationId: orgAId, action: "SELF_SERVICE_DUPLICATE_FLAGGED" },
    });
    expect(dupAudit).toBe(1);

    // Kiosk B (cross-facility) CANNOT check in Hospital A's code
    await expect(
      kioskCheckInByCode(kioskDeviceB, booked.accessCodeOnce!)
    ).rejects.toMatchObject({ statusCode: 404 });

    // Kiosk A checks in remote reservation cleanly -> WAITING
    const checkedIn = await kioskCheckInByCode(kioskDeviceA, booked.accessCodeOnce!);
    expect(checkedIn.status).toBe("WAITING");

    // Self-cancel releases capacity exactly once; double cancel rejects 409
    const cancelled = await cancelPublicTokenByCode(booked.accessCodeOnce!, ip);
    expect(cancelled.releasedCapacity).toBe(true);
    await expect(cancelPublicTokenByCode(booked.accessCodeOnce!, ip)).rejects.toMatchObject({
      statusCode: 409,
      code: "TOKEN_ALREADY_FINALIZED",
    });
  });

  it("2. Kiosk walk-in, QR expiration/revocation & TV announcement zero-PII verification", async () => {
    const walkIn = await kioskRegisterAndIssueToken(kioskDeviceA, {
      slotId,
      fullName: "Mohan Lal",
      phone: "+91-9822211202",
      ageYears: 52,
      gender: "MALE",
      visitType: "NEW",
      reason: "Joint pain",
    });
    expect(walkIn.status).toBe("WAITING");
    expect(walkIn.accessCodeOnce).toBeTruthy();

    await updateFacilityAnnouncement("OPD Lab closes at 5:00 PM today.", adminA);
    const board = await getPublicFacilityDisplayBoard(facACode);
    expect(board?.announcement).toBe("OPD Lab closes at 5:00 PM today.");
    expect(JSON.stringify(board)).not.toMatch(/Mohan Lal|9822211202/);

    // Verify tracker works before expiry
    const beforeExp = await getPublicTokenTrackerByCode(walkIn.accessCodeOnce!);
    expect(beforeExp?.tokenDisplay).toBe(walkIn.tokenDisplay);

    // Backdating expiry before createdAt must be rejected by SQL CHECK QueueTok_expiry_after_created
    const codeHash = hashOpaqueToken(walkIn.accessCodeOnce!);
    await expect(
      ownerPrisma.queueToken.update({
        where: { accessCodeHash: codeHash },
        data: { accessCodeExpiresAt: new Date("2020-01-01T00:00:00.000Z") },
      })
    ).rejects.toThrow(/QueueTok_expiry_after_created|23514/i);

    // Legitimately expired QR (created 2020-01-01, expired 2020-01-02) -> RPC immediately denies (null -> 404)
    await ownerPrisma.queueToken.update({
      where: { accessCodeHash: codeHash },
      data: {
        createdAt: new Date("2020-01-01T00:00:00.000Z"),
        accessCodeExpiresAt: new Date("2020-01-02T00:00:00.000Z"),
      },
    });
    expect(await getPublicTokenTrackerByCode(walkIn.accessCodeOnce!)).toBeNull();

    // Unexpire, then revoke QR -> RPC immediately denies revoked token too
    await ownerPrisma.queueToken.update({
      where: { accessCodeHash: codeHash },
      data: {
        accessCodeExpiresAt: new Date(Date.now() + 86_400_000),
        accessCodeRevokedAt: new Date(),
      },
    });
    expect(await getPublicTokenTrackerByCode(walkIn.accessCodeOnce!)).toBeNull();
  });
});
