import { createCipheriv, randomBytes, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { GET as meGet } from "@/app/api/auth/me/route";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { POST as switchFacilityPost } from "@/app/api/auth/switch-facility/route";
import { hashPassword } from "@/lib/password";
import { createPgPrismaClient } from "@/lib/prisma-factory";
import type { AuthenticatedUser } from "@/lib/rbac";
import { signSessionToken } from "@/lib/session-token";
import {
  computeTotpStep,
  decryptTotpSecret,
  generateTotpCodeForStep,
  generateTotpSecret,
} from "@/lib/totp";
import {
  beginMfaEnrollment,
  confirmMfaEnrollment,
  createMfaChallengeForLogin,
  verifyMfaLoginChallenge,
} from "@/services/mfa-service";
import {
  confirmPasswordReset,
  ENUMERATION_FREE_RESET_MESSAGE,
  requestPasswordReset,
} from "@/services/password-reset-service";
import { updateUser } from "@/services/user-service";
import { assertSafePgTestDatabaseUrl, createTestPrismaClient, runWithBarrier } from "./pg-test-helper";

assertSafePgTestDatabaseUrl();

const ownerPrisma = createTestPrismaClient({ max: 4 });
let appPrisma!: PrismaClient;

const tag = randomUUID().slice(0, 8);
const orgId = `org_t36_${tag}`;
const facAId = `fac_t36a_${tag}`;
const facBId = `fac_t36b_${tag}`;
const pw = "Track36@1234";

const KEY_V1 = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const KEY_V2 = "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789";
const HMAC_KEY = "11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff";

let adminActor!: AuthenticatedUser;
let f1User!: AuthenticatedUser;
let f3User!: AuthenticatedUser;
let f4User!: AuthenticatedUser;
let f5User!: AuthenticatedUser;
let f9User!: AuthenticatedUser;
let f1Email = "";
let f3Email = "";
let f4Email = "";
let f9Email = "";

// Mock cookies() for route handler GET /api/auth/me and POST /api/auth/switch-facility
const mockCookieMap = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) =>
      mockCookieMap.has(name) ? { name, value: mockCookieMap.get(name)! } : undefined,
    set: (name: string, value: string) => {
      if (!value) mockCookieMap.delete(name);
      else mockCookieMap.set(name, value);
    },
    delete: (name: string) => {
      mockCookieMap.delete(name);
    },
  })),
}));

describe("Track 3.6 — Real PG 18 Auth/MFA Security Regression Suite (F-01..F-05, F-08, F-09)", () => {
  beforeAll(async () => {
    process.env.MFA_ENCRYPTION_KEY = KEY_V1;
    process.env.MFA_HMAC_KEY = HMAC_KEY;
    process.env.AUTH_SECRET = "local-track36-auth-secret-at-least-32-chars";
    process.env.APP_ORIGIN = "https://portal.hospital.test";
    process.env.TRUSTED_IP_HEADER = "x-real-ip";
    delete process.env.MFA_ENCRYPTION_KEYS;
    delete process.env.MFA_HMAC_KEY_PREVIOUS;

    const explicitApp = process.env.PG_APP_TEST_DATABASE_URL;
    if (!explicitApp) {
      throw new Error("Set PG_APP_TEST_DATABASE_URL");
    }
    appPrisma = createPgPrismaClient(explicitApp, { max: 8, connectionTimeoutMillis: 5_000 });

    const pwHash = await hashPassword(pw);
    f1Email = `t36.f1.${tag}@hims.test`;
    f3Email = `t36.f3.${tag}@hims.test`;
    f4Email = `t36.f4.${tag}@hims.test`;
    f9Email = `t36.f9.${tag}@hims.test`;

    await ownerPrisma.$transaction(async (tx) => {
      await tx.organization.create({ data: { id: orgId, slug: `t36-${tag}`, name: "T36 Org" } });
      await tx.facility.createMany({
        data: [
          { id: facAId, organizationId: orgId, code: `T36A${tag.slice(0, 3).toUpperCase()}`, name: "Fac A", timezone: "Asia/Kolkata" },
          { id: facBId, organizationId: orgId, code: `T36B${tag.slice(0, 3).toUpperCase()}`, name: "Fac B", timezone: "Asia/Kolkata" },
        ],
      });
      const adm = await tx.user.create({
        data: { name: "Admin T36", email: `t36.adm.${tag}@hims.test`, passwordHash: pwHash, role: "DOCTOR", mfaGraceStartedAt: new Date() },
      });
      const u1 = await tx.user.create({
        data: { name: "F1 User", email: f1Email, passwordHash: pwHash, role: "DOCTOR" },
      });
      const u3 = await tx.user.create({
        data: { name: "F3 User", email: f3Email, passwordHash: pwHash, role: "DOCTOR", mfaGraceStartedAt: new Date() },
      });
      const u4 = await tx.user.create({
        data: { name: "F4 User", email: f4Email, passwordHash: pwHash, role: "DOCTOR" },
      });
      const u5 = await tx.user.create({
        data: { name: "F5 User", email: `t36.f5.${tag}@hims.test`, passwordHash: pwHash, role: "DOCTOR" },
      });
      const u9 = await tx.user.create({
        data: { name: "F9 User", email: f9Email, passwordHash: pwHash, role: "DOCTOR", mfaGraceStartedAt: new Date("2020-01-01T00:00:00Z") },
      });
      await tx.facilityMembership.createMany({
        data: [
          { userId: adm.id, organizationId: orgId, facilityId: facAId, role: "ADMIN" },
          { userId: u1.id, organizationId: orgId, facilityId: facAId, role: "DOCTOR" },
          { userId: u3.id, organizationId: orgId, facilityId: facAId, role: "ADMIN" },
          { userId: u4.id, organizationId: orgId, facilityId: facAId, role: "DOCTOR" },
          { userId: u5.id, organizationId: orgId, facilityId: facAId, role: "DOCTOR" },
          // u9 is DOCTOR in Fac B, overdue ADMIN in Fac A
          { userId: u9.id, organizationId: orgId, facilityId: facBId, role: "DOCTOR" },
          { userId: u9.id, organizationId: orgId, facilityId: facAId, role: "ADMIN" },
        ],
      });
      adminActor = { id: adm.id, name: adm.name, email: adm.email, role: "ADMIN", active: true, organizationId: orgId, facilityId: facAId };
      f1User = { id: u1.id, name: u1.name, email: u1.email, role: "DOCTOR", active: true, organizationId: orgId, facilityId: facAId };
      f3User = { id: u3.id, name: u3.name, email: u3.email, role: "ADMIN", active: true, organizationId: orgId, facilityId: facAId };
      f4User = { id: u4.id, name: u4.name, email: u4.email, role: "DOCTOR", active: true, organizationId: orgId, facilityId: facAId };
      f5User = { id: u5.id, name: u5.name, email: u5.email, role: "DOCTOR", active: true, organizationId: orgId, facilityId: facAId };
      f9User = { id: u9.id, name: u9.name, email: u9.email, role: "DOCTOR", active: true, organizationId: orgId, facilityId: facBId };
    });
  });

  afterAll(async () => {
    try {
      const uids = [adminActor.id, f1User.id, f3User.id, f4User.id, f5User.id, f9User.id];
      await ownerPrisma.$transaction(async (tx) => {
        await tx.loginAttempt.deleteMany({
          where: {
            OR: [
              { key: { contains: tag } },
              { key: { contains: f1User.id } },
              { key: { contains: f3User.id } },
              { key: { contains: f4User.id } },
              { key: { contains: f9User.id } },
              { key: { startsWith: "mfa_" } },
              { key: { startsWith: "pwreset" } },
              { key: { contains: "10.36." } },
            ],
          },
        });
        await tx.passwordResetToken.deleteMany({ where: { userId: { in: uids } } });
        await tx.mfaChallenge.deleteMany({ where: { userId: { in: uids } } });
        await tx.userMfaRecoveryCode.deleteMany({ where: { userId: { in: uids } } });
        await tx.userMfaFactor.deleteMany({ where: { userId: { in: uids } } });
        await tx.facilityMembership.deleteMany({ where: { organizationId: orgId } });
        await tx.user.updateMany({ where: { id: { in: uids } }, data: { active: false } });
        await tx.facility.updateMany({ where: { organizationId: orgId }, data: { active: false } });
        await tx.organization.updateMany({ where: { id: orgId }, data: { active: false } });
      });
    } finally {
      await appPrisma.$disconnect();
      await ownerPrisma.$disconnect();
    }
  });

  it("F-01: enforces strict 5-attempt cap under 12-way concurrent TOTP guesses and keeps login failure bucket until MFA completes", async () => {
    const enrolled = await beginMfaEnrollment({ actor: f1User });
    const prevCode = generateTotpCodeForStep(enrolled.secret, computeTotpStep(Date.now()) - BigInt(1));
    await confirmMfaEnrollment({ actor: f1User, code: prevCode, clientIp: "10.36.0.1" });

    // Challenge created -> 12 concurrent invalid guesses MUST NOT exceed attempts = 5
    const chal = await createMfaChallengeForLogin({
      userId: f1User.id,
      organizationId: orgId,
      facilityId: facAId,
      role: "DOCTOR",
      purpose: "LOGIN_MFA",
    });

    const results = await runWithBarrier(
      Array.from({ length: 12 }, (_, idx) => () =>
        verifyMfaLoginChallenge({
          challengeToken: chal.challengeToken,
          code: String(100000 + idx).slice(-6),
          clientIp: "10.36.0.2",
        })
      )
    );
    expect(results.every((r) => r.status === "rejected")).toBe(true);

    // Count how many returned 401 ("invalid code") vs 429 ("too many / exhausted")
    const codes = results.map((r) =>
      r.status === "rejected" ? (r.reason as { statusCode?: number }).statusCode : 200
    );
    const evaluatedCount = codes.filter((c) => c === 401).length;
    const blockedCount = codes.filter((c) => c === 429).length;
    // Exactly at most 5 guesses evaluated (4 x 401 + 1 final 429 or 5 x 401/429), and >= 7 blocked with 429!
    expect(evaluatedCount).toBeLessThanOrEqual(4);
    expect(blockedCount).toBeGreaterThanOrEqual(8);

    const dbChal = await ownerPrisma.mfaChallenge.findFirstOrThrow({
      where: { userId: f1User.id, purpose: "LOGIN_MFA" },
      orderBy: { createdAt: "desc" },
    });
    expect(dbChal.attempts).toBe(5);

    // Even a valid code MUST be rejected after 5 reservations!
    const validCode = generateTotpCodeForStep(enrolled.secret, computeTotpStep(Date.now()));
    await expect(
      verifyMfaLoginChallenge({
        challengeToken: chal.challengeToken,
        code: validCode,
        clientIp: "10.36.0.2",
      })
    ).rejects.toMatchObject({ statusCode: 429 });

    // Pre-MFA login MUST NOT clear login:ip_email bucket until MFA finishes
    await loginPost(
      new NextRequest("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-real-ip": "10.36.0.3", host: "localhost:3000" },
        body: JSON.stringify({ email: f1Email, password: "WrongPassword!" }),
      })
    );
    const okLogin = await loginPost(
      new NextRequest("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-real-ip": "10.36.0.3", host: "localhost:3000" },
        body: JSON.stringify({ email: f1Email, password: pw }),
      })
    );
    expect(okLogin.status).toBe(200);
    const bucketAfterPreMfa = await ownerPrisma.loginAttempt.findUnique({
      where: { key: `login:ip_email:10.36.0.3:${f1Email}` },
    });
    expect(bucketAfterPreMfa).not.toBeNull();
  });

  it("F-03: immediately rejects pre-MFA password-only cookies after MFA enrollment and after ADMIN grace expiry", async () => {
    const preEnrollToken = await signSessionToken({
      sub: f3User.id,
      role: "ADMIN",
      name: f3User.name,
      ver: 1,
      orgId,
      facId: facAId,
    });
    mockCookieMap.set("hims_session", preEnrollToken);
    expect((await meGet()).status).toBe(200);

    // Enroll MFA -> sessionVersion bumped & mfa_enabled=true -> pre-MFA cookie MUST now return 401!
    const enrolled = await beginMfaEnrollment({ actor: f3User });
    const code = generateTotpCodeForStep(enrolled.secret, computeTotpStep(Date.now()));
    await confirmMfaEnrollment({ actor: f3User, code, clientIp: "10.36.0.4" });

    expect((await meGet()).status).toBe(401);

    // Also verify ADMIN crossing 7-day grace window mid-session without MFA returns 401
    await ownerPrisma.user.update({
      where: { id: f3User.id },
      data: { mfaGraceStartedAt: new Date("2020-01-01T00:00:00Z") },
    });
    await ownerPrisma.userMfaFactor.update({
      where: { userId: f3User.id },
      data: { enabled: false, disabledAt: new Date() },
    });
    const curUser = await ownerPrisma.user.findUniqueOrThrow({ where: { id: f3User.id } });
    const overdueToken = await signSessionToken({
      sub: f3User.id,
      role: "ADMIN",
      name: f3User.name,
      ver: curUser.sessionVersion,
      orgId,
      facId: facAId,
    });
    mockCookieMap.set("hims_session", overdueToken);
    expect((await meGet()).status).toBe(401);
  });

  it("F-04: admin password change in updateUser invalidates open PasswordResetToken and MfaChallenge rows", async () => {
    let capturedToken = "";
    await requestPasswordReset({
      email: f4Email,
      clientIp: "10.36.0.5",
      requestOrigin: "https://portal.hospital.test",
      providerOverride: {
        name: "TEST_CAPTURE",
        configuredForProduction: true,
        async sendResetLink({ resetUrl }) {
          capturedToken = new URL(resetUrl).searchParams.get("token") ?? "";
          return { delivered: true, provider: "TEST_CAPTURE" };
        },
      },
    });
    expect(capturedToken.length).toBeGreaterThan(20);

    const openChal = await createMfaChallengeForLogin({
      userId: f4User.id,
      organizationId: orgId,
      facilityId: facAId,
      role: "DOCTOR",
      purpose: "LOGIN_MFA",
    });

    await updateUser(f4User.id, { password: "AdminReset@9999" }, adminActor);

    const resetRow = await ownerPrisma.passwordResetToken.findFirstOrThrow({
      where: { userId: f4User.id },
      orderBy: { createdAt: "desc" },
    });
    expect(resetRow.invalidatedAt).not.toBeNull();

    const chalRow = await ownerPrisma.mfaChallenge.findFirstOrThrow({
      where: { userId: f4User.id },
      orderBy: { createdAt: "desc" },
    });
    expect(chalRow.invalidatedAt).not.toBeNull();

    await expect(
      confirmPasswordReset({ token: capturedToken, newPassword: "HijackedPassword@1", clientIp: "10.36.0.5" })
    ).rejects.toMatchObject({ statusCode: 401 });
    void openChal;
  });

  it("F-02: provider 500 error returns identical 200 enumeration-free response for active account", async () => {
    const res = await requestPasswordReset({
      email: f4Email,
      clientIp: "10.36.0.6",
      requestOrigin: "https://portal.hospital.test",
      providerOverride: {
        name: "BROKEN_RESEND",
        configuredForProduction: true,
        async sendResetLink() {
          throw new Error("Simulated Resend 500 outage");
        },
      },
    });
    expect(res).toEqual({ accepted: true, message: ENUMERATION_FREE_RESET_MESSAGE });
  });

  it("F-05: decrypts legacy v1 DB row cleanly and writes v2 AAD-bound ciphertext under keyring rotation", async () => {
    const legacySecret = generateTotpSecret();
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", Buffer.from(KEY_V1, "hex"), iv);
    const enc = Buffer.concat([cipher.update(legacySecret, "utf8"), cipher.final()]);
    const tagBuf = cipher.getAuthTag();
    const legacyPayload = `v1:${iv.toString("hex")}:${tagBuf.toString("hex")}:${enc.toString("hex")}`;

    const legacyFactorId = `mfaf_leg_${tag}`;
    await ownerPrisma.userMfaFactor.create({
      data: {
        id: legacyFactorId,
        userId: f5User.id,
        encryptedSecret: legacyPayload,
        keyVersion: 1,
        enabled: false,
      },
    });

    // Enable v2 keyring while keeping v1 key for backwards-compatible reads
    process.env.MFA_ENCRYPTION_KEYS = `2:${KEY_V2},1:${KEY_V1}`;
    try {
      expect(
        decryptTotpSecret(legacyPayload, { userId: f5User.id, factorId: legacyFactorId, keyVersion: 1 })
      ).toBe(legacySecret);

      // Re-enrolling upgrades row to v2 envelope with keyVersion=2 and preserves factorId for AAD binding
      const upgradedEnroll = await beginMfaEnrollment({ actor: f5User });
      const upgraded = await ownerPrisma.userMfaFactor.findUniqueOrThrow({ where: { userId: f5User.id } });
      expect(upgraded.id).toBe(legacyFactorId);
      expect(upgraded.keyVersion).toBe(2);
      expect(upgraded.encryptedSecret).toMatch(/^v2:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);
      expect(() =>
        decryptTotpSecret(upgraded.encryptedSecret, { userId: f1User.id, factorId: legacyFactorId, keyVersion: 2 })
      ).toThrow();
      // Confirm enrollment completes cleanly on the upgraded v2 row
      const confirmCode = generateTotpCodeForStep(upgradedEnroll.secret, computeTotpStep(Date.now()));
      const confirmedUpg = await confirmMfaEnrollment({ actor: f5User, code: confirmCode, clientIp: "10.36.0.8" });
      expect(confirmedUpg.recoveryCodes).toHaveLength(10);
    } finally {
      delete process.env.MFA_ENCRYPTION_KEYS;
    }
  });

  it("F-09: denied switch-facility into overdue ADMIN facility commits ZERO FACILITY_SWITCHED audit logs", async () => {
    const swToken = await signSessionToken({
      sub: f9User.id,
      role: "DOCTOR",
      name: f9User.name,
      ver: 1,
      orgId,
      facId: facBId,
    });
    mockCookieMap.set("hims_session", swToken);

    const res = await switchFacilityPost(
      new NextRequest("http://localhost:3000/api/auth/switch-facility", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-real-ip": "10.36.0.9",
          host: "localhost:3000",
          Cookie: `hims_session=${swToken}`,
        },
        body: JSON.stringify({ facilityId: facAId }),
      })
    );
    expect(res.status).toBe(403);

    const falseSwitched = await ownerPrisma.auditLog.count({
      where: { organizationId: orgId, facilityId: facAId, actorUserId: f9User.id, action: "FACILITY_SWITCHED" },
    });
    expect(falseSwitched).toBe(0);
    const deniedCount = await ownerPrisma.auditLog.count({
      where: { organizationId: orgId, facilityId: facAId, actorUserId: f9User.id, action: "FACILITY_SWITCH_DENIED" },
    });
    expect(deniedCount).toBe(1);
  });

  it("F-01 / F-08: cross-purpose challenge swap rejected, disable MFA throttled, and concurrent disable vs verify yields zero 40P01 deadlocks", async () => {
    const { disableMfaForUser } = await import("@/services/mfa-service");
    const enrolled = await beginMfaEnrollment({ actor: f4User });
    const prevCode = generateTotpCodeForStep(enrolled.secret, computeTotpStep(Date.now()) - BigInt(1));
    const confirmed = await confirmMfaEnrollment({ actor: f4User, code: prevCode, clientIp: "10.36.0.10" });

    // Cross-purpose swap: LOGIN_MFA token rejected on ENROLL_REQUIRED confirm
    const loginChal = await createMfaChallengeForLogin({
      userId: f4User.id,
      organizationId: orgId,
      facilityId: facAId,
      role: "DOCTOR",
      purpose: "LOGIN_MFA",
    });
    await expect(
      confirmMfaEnrollment({ actor: null, challengeToken: loginChal.challengeToken, code: "123456", clientIp: "10.36.0.10" })
    ).rejects.toMatchObject({ statusCode: 401 });

    // F-08: Race disable_user_mfa vs verifyMfaLoginChallenge (must never raise Postgres 40P01 deadlock)
    const liveCode = generateTotpCodeForStep(enrolled.secret, computeTotpStep(Date.now()));
    const race = await runWithBarrier<unknown>([
      () => verifyMfaLoginChallenge({ challengeToken: loginChal.challengeToken, code: liveCode, clientIp: "10.36.0.10" }),
      () => disableMfaForUser(f4User, { password: "AdminReset@9999", recoveryCode: confirmed.recoveryCodes[0], clientIp: "10.36.0.10" }),
    ]);
    for (const r of race) {
      if (r.status === "rejected") {
        expect(String(r.reason)).not.toMatch(/40P01|deadlock/i);
      }
    }

    // Re-enroll f4User and verify atomic disableMfaForUser throttling under 10-way concurrent wrong passwords
    const enrolled2 = await beginMfaEnrollment({ actor: f4User });
    const code2 = generateTotpCodeForStep(enrolled2.secret, computeTotpStep(Date.now()));
    await confirmMfaEnrollment({ actor: f4User, code: code2, clientIp: "10.36.0.11" });
    const disableRace = await runWithBarrier(
      Array.from({ length: 10 }, () => () =>
        disableMfaForUser(f4User, { password: "WrongPassword!", code: "000000", clientIp: "10.36.0.11" })
      )
    );
    const disCodes = disableRace.map((r) =>
      r.status === "rejected" ? (r.reason as { statusCode?: number }).statusCode : 200
    );
    expect(disCodes.filter((c) => c === 401)).toHaveLength(5);
    expect(disCodes.filter((c) => c === 429)).toHaveLength(5);
    await expect(
      disableMfaForUser(f4User, { password: "AdminReset@9999", code: code2, clientIp: "10.36.0.11" })
    ).rejects.toMatchObject({ statusCode: 429 });
  });
});
