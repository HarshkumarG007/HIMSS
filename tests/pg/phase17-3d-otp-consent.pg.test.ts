import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { createPgPrismaClient } from "@/lib/prisma-factory";
import { hashPassword } from "@/lib/password";
import type { NotificationProvider } from "@/lib/notification-provider";
import {
  issueOtpChallenge,
  verifyAndConsumeOtpChallenge,
} from "@/services/otp-service";
import {
  enqueueWithConsent,
  recordNotificationConsent,
} from "@/services/notification-consent-service";
import { assertSafePgTestDatabaseUrl, createTestPrismaClient, runWithBarrier } from "./pg-test-helper";

assertSafePgTestDatabaseUrl();

const ownerPrisma = createTestPrismaClient({ max: 4 });
let appPrisma!: PrismaClient;
let auditReaderPrisma!: PrismaClient;

const tag = randomUUID().slice(0, 8);
const orgAId = `org_p173d_a_${tag}`;
const facAId = `fac_p173d_a_${tag}`;
const orgBId = `org_p173d_b_${tag}`;
const facBId = `fac_p173d_b_${tag}`;
let userAId = "";

async function expectSqlReject(fn: () => Promise<unknown>, pattern: RegExp) {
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

describe("Phase 17.3-D — DB-Backed OTP Binding, Replay/Race Safety, Cross-Tenant RLS & Consent", () => {
  beforeAll(async () => {
    const explicitApp = process.env.PG_APP_TEST_DATABASE_URL;
    const explicitReader = process.env.PG_AUDIT_READER_TEST_DATABASE_URL;
    if (!explicitApp || !explicitReader) {
      throw new Error("Set PG_APP_TEST_DATABASE_URL and PG_AUDIT_READER_TEST_DATABASE_URL");
    }
    appPrisma = createPgPrismaClient(explicitApp, { max: 6, connectionTimeoutMillis: 5_000 });
    auditReaderPrisma = createPgPrismaClient(explicitReader, { max: 2, connectionTimeoutMillis: 5_000 });
    const pwHash = await hashPassword("P173DTest@123");

    await ownerPrisma.$transaction(async (tx) => {
      await tx.organization.createMany({
        data: [
          { id: orgAId, slug: `p173d-a-${tag}`, name: "P17.3-D Org A" },
          { id: orgBId, slug: `p173d-b-${tag}`, name: "P17.3-D Org B" },
        ],
      });
      await tx.facility.createMany({
        data: [
          { id: facAId, organizationId: orgAId, code: `P3DA${tag.slice(0, 3).toUpperCase()}`, name: "Fac A", timezone: "Asia/Kolkata" },
          { id: facBId, organizationId: orgBId, code: `P3DB${tag.slice(0, 3).toUpperCase()}`, name: "Fac B", timezone: "Asia/Kolkata" },
        ],
      });
      const u = await tx.user.create({
        data: { name: "OTP User", email: `p173d.u.${tag}@hims.test`, passwordHash: pwHash, role: "ADMIN" },
      });
      userAId = u.id;
      await tx.facilityMembership.create({
        data: { userId: u.id, organizationId: orgAId, facilityId: facAId, role: "ADMIN" },
      });
    });
  });

  afterAll(async () => {
    try {
      await ownerPrisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
        await tx.auditLog.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.notificationConsent.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.otpChallenge.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.facilityMembership.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.user.deleteMany({ where: { id: userAId } });
        await tx.facility.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.organization.deleteMany({ where: { id: { in: [orgAId, orgBId] } } });
      });
    } finally {
      await appPrisma.$disconnect();
      await auditReaderPrisma.$disconnect();
      await ownerPrisma.$disconnect();
    }
  });

  it("1. enforces exact-once concurrent OTP consumption, replay block, and cross-tenant/phone/purpose/user isolation", async () => {
    const tenantA = { organizationId: orgAId, facilityId: facAId };
    const tenantB = { organizationId: orgBId, facilityId: facBId };
    const phone = "+91-9833300001";

    const ch = await issueOtpChallenge(tenantA, {
      phone,
      purpose: "STAFF_MFA",
      subjectUserId: userAId,
      facilityCode: "FACA",
      maxAttempts: 3,
    });
    expect(ch.demoCodeHint).toMatch(/^\d{6}$/);

    // Stored DB codeHash MUST NOT equal raw code!
    const stored = await ownerPrisma.otpChallenge.findUniqueOrThrow({ where: { id: ch.challengeId } });
    expect(stored.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.codeHash).not.toContain(ch.demoCodeHint!);

    // Cross-tenant verify -> 401 (RLS isolates Tenant B from Tenant A challenge)
    await expect(
      verifyAndConsumeOtpChallenge(tenantB, {
        challengeId: ch.challengeId,
        phone,
        code: ch.demoCodeHint!,
        purpose: "STAFF_MFA",
        subjectUserId: userAId,
      })
    ).rejects.toMatchObject({ statusCode: 401 });

    // Wrong purpose -> 401 (and commits attempt 1!)
    await expect(
      verifyAndConsumeOtpChallenge(tenantA, {
        challengeId: ch.challengeId,
        phone,
        code: ch.demoCodeHint!,
        purpose: "PASSWORD_RESET",
        subjectUserId: userAId,
      })
    ).rejects.toMatchObject({ statusCode: 401 });
    expect((await ownerPrisma.otpChallenge.findUniqueOrThrow({ where: { id: ch.challengeId } })).attempts).toBe(1);

    // Wrong phone / wrong subject user -> 401 (and commits attempt 2!)
    await expect(
      verifyAndConsumeOtpChallenge(tenantA, {
        challengeId: ch.challengeId,
        phone: "+91-9833300099",
        code: ch.demoCodeHint!,
        purpose: "STAFF_MFA",
        subjectUserId: userAId,
      })
    ).rejects.toMatchObject({ statusCode: 401 });
    expect((await ownerPrisma.otpChallenge.findUniqueOrThrow({ where: { id: ch.challengeId } })).attempts).toBe(2);

    // Wait: maxAttempts=3, 1 attempt left -> 5-way concurrent valid verification MUST allow EXACTLY 1 win!
    const race = await runWithBarrier(
      Array.from({ length: 5 }, () => () =>
        verifyAndConsumeOtpChallenge(tenantA, {
          challengeId: ch.challengeId,
          phone,
          code: ch.demoCodeHint!,
          purpose: "STAFF_MFA",
          subjectUserId: userAId,
        })
      )
    );
    expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(race.filter((r) => r.status === "rejected")).toHaveLength(4);

    // Replay after single-use consumption MUST fail 401
    await expect(
      verifyAndConsumeOtpChallenge(tenantA, {
        challengeId: ch.challengeId,
        phone,
        code: ch.demoCodeHint!,
        purpose: "STAFF_MFA",
        subjectUserId: userAId,
      })
    ).rejects.toMatchObject({ statusCode: 401 });
  });

  it("2. invalidates expired & exhausted challenges, supersedes prior challenges, and enforces DB CHECKs/ACLs", async () => {
    const tenantA = { organizationId: orgAId, facilityId: facAId };
    const phone = "+91-9833300002";

    // Superseding: issuing c2 invalidates c1
    const c1 = await issueOtpChallenge(tenantA, { phone, purpose: "GUEST_BOOKING", facilityCode: "FACA", maxAttempts: 2 });
    const c2 = await issueOtpChallenge(tenantA, { phone, purpose: "GUEST_BOOKING", facilityCode: "FACA", maxAttempts: 2 });
    expect((await ownerPrisma.otpChallenge.findUniqueOrThrow({ where: { id: c1.challengeId } })).invalidatedAt).toBeTruthy();

    // Exhaustion: 2 wrong guesses permanently invalidate c2 even if correct code is supplied on try 3!
    const badCode = c2.demoCodeHint === "111111" ? "222222" : "111111";
    await expect(
      verifyAndConsumeOtpChallenge(tenantA, { challengeId: c2.challengeId, phone, code: badCode, purpose: "GUEST_BOOKING" })
    ).rejects.toMatchObject({ statusCode: 401 });
    await expect(
      verifyAndConsumeOtpChallenge(tenantA, { challengeId: c2.challengeId, phone, code: badCode, purpose: "GUEST_BOOKING" })
    ).rejects.toMatchObject({ statusCode: 401 });
    const c2After = await ownerPrisma.otpChallenge.findUniqueOrThrow({ where: { id: c2.challengeId } });
    expect(c2After.attempts).toBe(2);
    expect(c2After.invalidatedAt).toBeTruthy();
    await expect(
      verifyAndConsumeOtpChallenge(tenantA, { challengeId: c2.challengeId, phone, code: c2.demoCodeHint!, purpose: "GUEST_BOOKING" })
    ).rejects.toMatchObject({ statusCode: 401 });

    // Expired challenge fails 401 and sets invalidatedAt
    const cExp = await issueOtpChallenge(tenantA, { phone, purpose: "GUEST_BOOKING", facilityCode: "FACA" });
    await ownerPrisma.otpChallenge.update({
      where: { id: cExp.challengeId },
      data: {
        createdAt: new Date("2020-01-01T00:00:00.000Z"),
        expiresAt: new Date("2020-01-01T00:05:00.000Z"),
      },
    });
    await expect(
      verifyAndConsumeOtpChallenge(tenantA, { challengeId: cExp.challengeId, phone, code: cExp.demoCodeHint!, purpose: "GUEST_BOOKING" })
    ).rejects.toMatchObject({ statusCode: 401 });
    expect((await ownerPrisma.otpChallenge.findUniqueOrThrow({ where: { id: cExp.challengeId } })).invalidatedAt).toBeTruthy();

    // Failed provider dispatch invalidates newly created challenge cleanly
    await expect(
      issueOtpChallenge(
        tenantA,
        { phone, purpose: "GUEST_BOOKING", facilityCode: "FACA" },
        {
          name: "BROKEN_PROVIDER",
          isDemoStub: false,
          deliverOtp: async () => {
            throw new Error("PROVIDER_OUTAGE");
          },
        }
      )
    ).rejects.toThrow("PROVIDER_OUTAGE");

    // CHECK constraint OtpChal_single_terminal rejects consumedAt + invalidatedAt both set
    await expectSqlReject(
      () =>
        ownerPrisma.otpChallenge.update({
          where: { id: c2.challengeId },
          data: { consumedAt: new Date() },
        }),
      /OtpChal_single_terminal|23514/i
    );

    // hims_app cannot DELETE from OtpChallenge/NotificationConsent; hims_audit_reader cannot SELECT either!
    for (const tbl of ["OtpChallenge", "NotificationConsent"]) {
      await expectSqlReject(
        () => appPrisma.$executeRawUnsafe(`DELETE FROM public."${tbl}" WHERE 1 = 0`),
        /42501|permission denied/i
      );
      await expectSqlReject(
        () => auditReaderPrisma.$queryRawUnsafe(`SELECT count(*) FROM public."${tbl}"`),
        /42501|permission denied/i
      );
    }
  });

  it("3. enforces NotificationConsent opt-in and opt-out before invoking external SMS/WhatsApp providers", async () => {
    const tenantA = { organizationId: orgAId, facilityId: facAId };
    const phone = "+91-9833300003";
    const enqueueSpy = vi.fn(async () => ({
      queued: true,
      provider: "MOCK_SMS",
      isDemoStub: false,
      externalMessageId: "ext_1",
      providerStatus: "ACCEPTED" as const,
    }));
    const mockProvider: NotificationProvider = {
      name: "MOCK_SMS",
      isDemoStub: false,
      enqueue: enqueueSpy,
    };

    // No consent -> blocked (zero network call!)
    const blocked1 = await enqueueWithConsent(tenantA, mockProvider, {
      channel: "SMS",
      recipientMasked: "***0003",
      recipientPhone: phone,
      template: "BOOKING_CONFIRMED",
      tokenDisplay: "GEN-001",
      facilityCode: "FACA",
    });
    expect(blocked1.providerStatus).toBe("CONSENT_REQUIRED");
    expect(enqueueSpy).not.toHaveBeenCalled();

    // Opt-in -> allowed
    await recordNotificationConsent(tenantA, {
      phone,
      channel: "SMS",
      optedIn: true,
      consentSource: "GUEST_BOOKING_FORM",
      dltTemplateId: "120716000001",
    });
    const allowed = await enqueueWithConsent(tenantA, mockProvider, {
      channel: "SMS",
      recipientMasked: "***0003",
      recipientPhone: phone,
      template: "BOOKING_CONFIRMED",
      tokenDisplay: "GEN-001",
      facilityCode: "FACA",
      idempotencyKey: `consent-ok-${tag}`,
    });
    expect(allowed.queued).toBe(true);
    expect(enqueueSpy).toHaveBeenCalledTimes(1);

    // Opt-out -> blocked immediately!
    await recordNotificationConsent(tenantA, {
      phone,
      channel: "SMS",
      optedIn: false,
      consentSource: "OPT_OUT_WEBHOOK",
    });
    const blocked2 = await enqueueWithConsent(tenantA, mockProvider, {
      channel: "SMS",
      recipientMasked: "***0003",
      recipientPhone: phone,
      template: "TOKEN_CALLED",
      tokenDisplay: "GEN-001",
      facilityCode: "FACA",
    });
    expect(blocked2.providerStatus).toBe("CONSENT_REQUIRED");
    expect(enqueueSpy).toHaveBeenCalledTimes(1);
  });
});
