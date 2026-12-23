import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { POST as resetRequestPost } from "@/app/api/auth/password-reset/request/route";
import { hashPassword, verifyPassword } from "@/lib/password";
import { hashPasswordResetToken, type PasswordResetDeliveryProvider } from "@/lib/password-reset-delivery";
import { createPgPrismaClient } from "@/lib/prisma-factory";
import type { AuthenticatedUser } from "@/lib/rbac";
import { computeTotpStep, generateTotpCodeForStep } from "@/lib/totp";
import { beginMfaEnrollment, confirmMfaEnrollment } from "@/services/mfa-service";
import {
  confirmPasswordReset,
  ENUMERATION_FREE_RESET_MESSAGE,
  requestPasswordReset,
} from "@/services/password-reset-service";
import { assertSafePgTestDatabaseUrl, createTestPrismaClient, runWithBarrier } from "./pg-test-helper";

assertSafePgTestDatabaseUrl();

const ownerPrisma = createTestPrismaClient({ max: 4 });
let appPrisma!: PrismaClient;
let auditReaderPrisma!: PrismaClient;

const tag = randomUUID().slice(0, 8);
const orgAId = `org_t32_a_${tag}`;
const facAId = `fac_t32_a_${tag}`;
const orgBId = `org_t32_b_${tag}`;
const facBId = `fac_t32_b_${tag}`;
const oldPw = "OldSecret@1234";
const newPw = "BrandNewSecret@5678";

let multiUser!: AuthenticatedUser;
let userEmail = "";
let capturedResetTokens: string[] = [];

const captureProvider: PasswordResetDeliveryProvider = {
  name: "TEST_CAPTURE",
  configuredForProduction: true,
  async sendResetLink({ resetUrl }) {
    const parsed = new URL(resetUrl);
    const tok = parsed.searchParams.get("token");
    if (tok) capturedResetTokens.push(tok);
    return { delivered: true, provider: "TEST_CAPTURE" };
  },
};

async function expectErrorMatching(fn: () => Promise<unknown>, pattern: RegExp) {
  let caught: unknown;
  try {
    await fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeTruthy();
  expect(String(caught)).toMatch(pattern);
}

describe("Track 3 / T3.2 — Secure Self-Service Password Reset (Real PG 18 UTC)", () => {
  beforeAll(async () => {
    process.env.MFA_ENCRYPTION_KEY =
      process.env.MFA_ENCRYPTION_KEY ||
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    process.env.MFA_HMAC_KEY =
      process.env.MFA_HMAC_KEY ||
      "11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff";
    process.env.AUTH_SECRET =
      process.env.AUTH_SECRET || "local-track3-auth-secret-at-least-32-chars";

    const explicitApp = process.env.PG_APP_TEST_DATABASE_URL;
    const explicitReader = process.env.PG_AUDIT_READER_TEST_DATABASE_URL;
    if (!explicitApp || !explicitReader) {
      throw new Error("Set PG_APP_TEST_DATABASE_URL and PG_AUDIT_READER_TEST_DATABASE_URL");
    }
    appPrisma = createPgPrismaClient(explicitApp, { max: 6, connectionTimeoutMillis: 5_000 });
    auditReaderPrisma = createPgPrismaClient(explicitReader, { max: 2, connectionTimeoutMillis: 5_000 });

    const pwHash = await hashPassword(oldPw);
    userEmail = `t32.multi.${tag}@hims.test`;

    await ownerPrisma.$transaction(async (tx) => {
      await tx.organization.createMany({
        data: [
          { id: orgAId, slug: `t32-a-${tag}`, name: "T32 Org A" },
          { id: orgBId, slug: `t32-b-${tag}`, name: "T32 Org B" },
        ],
      });
      await tx.facility.createMany({
        data: [
          { id: facAId, organizationId: orgAId, code: `T32A${tag.slice(0, 3).toUpperCase()}`, name: "Fac A", timezone: "Asia/Kolkata" },
          { id: facBId, organizationId: orgBId, code: `T32B${tag.slice(0, 3).toUpperCase()}`, name: "Fac B", timezone: "Asia/Kolkata" },
        ],
      });
      const u = await tx.user.create({
        data: { name: "Multi Staff", email: userEmail, passwordHash: pwHash, role: "DOCTOR" },
      });
      await tx.facilityMembership.createMany({
        data: [
          { userId: u.id, organizationId: orgAId, facilityId: facAId, role: "DOCTOR" },
          { userId: u.id, organizationId: orgBId, facilityId: facBId, role: "DOCTOR" },
        ],
      });
      multiUser = { id: u.id, name: u.name, email: u.email, role: "DOCTOR", active: true, organizationId: orgAId, facilityId: facAId };
    });

    // Enable MFA on multiUser BEFORE testing password reset -> MUST remain enabled after reset!
    const enrolled = await beginMfaEnrollment({ actor: multiUser });
    const code = generateTotpCodeForStep(enrolled.secret, computeTotpStep(Date.now()));
    await confirmMfaEnrollment({ actor: multiUser, code, clientIp: "127.0.0.1" });
  });

  afterAll(async () => {
    try {
      await ownerPrisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
        await tx.auditLog.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.loginAttempt.deleteMany({
          where: {
            OR: [
              { key: { contains: tag } },
              {
                key: {
                  in: [
                    "pwreset:ip:10.0.0.51",
                    "pwreset:ip:10.0.0.52",
                    "pwreset:ip:10.0.0.53",
                    "pwreset:ip:127.0.0.1",
                    "pwreset_confirm:ip:10.0.0.52",
                    "pwreset_confirm:ip:10.0.0.53",
                  ],
                },
              },
            ],
          },
        });
        await tx.passwordResetToken.deleteMany({ where: { userId: multiUser.id } });
        await tx.mfaChallenge.deleteMany({ where: { userId: multiUser.id } });
        await tx.userMfaRecoveryCode.deleteMany({ where: { userId: multiUser.id } });
        await tx.userMfaFactor.deleteMany({ where: { userId: multiUser.id } });
        await tx.facilityMembership.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.user.deleteMany({ where: { id: multiUser.id } });
        await tx.facility.deleteMany({ where: { organizationId: { in: [orgAId, orgBId] } } });
        await tx.organization.deleteMany({ where: { id: { in: [orgAId, orgBId] } } });
      });
    } finally {
      await appPrisma.$disconnect();
      await auditReaderPrisma.$disconnect();
      await ownerPrisma.$disconnect();
    }
  });

  it("1. blocks all direct PasswordResetToken table access (42501) and RPCs for hims_audit_reader", async () => {
    await expectErrorMatching(
      () => appPrisma.$queryRawUnsafe('SELECT count(*) FROM "PasswordResetToken"'),
      /42501|permission denied/i
    );
    await expectErrorMatching(
      () => auditReaderPrisma.$queryRawUnsafe('SELECT count(*) FROM "PasswordResetToken"'),
      /42501|permission denied/i
    );
    await expectErrorMatching(
      () =>
        auditReaderPrisma.$queryRaw`
          SELECT * FROM public.confirm_password_reset_token(${"a".repeat(64)}, 'hash')
        `,
      /42501|permission denied/i
    );
  });

  it("2. returns enumeration-free identical responses, hashes tokens, fails closed in prod, survives 5-way confirm race, bumps sessionVersion, and NEVER disables MFA", async () => {
    // Missing email vs existing email -> identical message, token dispatched only for existing user
    capturedResetTokens = [];
    const missingRes = await requestPasswordReset({
      email: `does.not.exist.${tag}@hims.test`,
      clientIp: "10.0.0.51",
      requestOrigin: "https://himss.example.test",
      providerOverride: captureProvider,
    });
    const realRes = await requestPasswordReset({
      email: userEmail,
      clientIp: "10.0.0.52",
      requestOrigin: "https://himss.example.test",
      providerOverride: captureProvider,
    });
    expect(missingRes).toEqual({ accepted: true, message: ENUMERATION_FREE_RESET_MESSAGE });
    expect(realRes).toEqual({ accepted: true, message: ENUMERATION_FREE_RESET_MESSAGE });
    expect(capturedResetTokens).toHaveLength(1);

    const rawToken = capturedResetTokens[0];
    const dbTok = await ownerPrisma.passwordResetToken.findFirstOrThrow({
      where: { userId: multiUser.id },
    });
    expect(dbTok.tokenHash).toBe(hashPasswordResetToken(rawToken));
    expect(dbTok.tokenHash).not.toBe(rawToken);

    // Production route fails closed (503) without real email/SMS delivery provider
    const prevEnv = process.env.NODE_ENV;
    Object.assign(process.env, { NODE_ENV: "production" });
    delete process.env.RESEND_API_KEY;
    delete process.env.PASSWORD_RESET_FROM_EMAIL;
    delete process.env.ALLOW_DEMO_PASSWORD_RESET;
    try {
      const prodRes = await resetRequestPost(
        new NextRequest("http://localhost:3000/api/auth/password-reset/request", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: userEmail }),
        })
      );
      expect(prodRes.status).toBe(503);
    } finally {
      Object.assign(process.env, { NODE_ENV: prevEnv });
    }

    const beforeUser = await ownerPrisma.user.findUniqueOrThrow({ where: { id: multiUser.id } });
    const recoveryCountBefore = await ownerPrisma.userMfaRecoveryCode.count({
      where: { userId: multiUser.id, usedAt: null, revokedAt: null },
    });
    expect(recoveryCountBefore).toBe(10);

    // 5-way concurrent confirmation -> strictly 1 succeeds, 4 fail!
    const race = await runWithBarrier([
      () => confirmPasswordReset({ token: rawToken, newPassword: newPw, clientIp: "10.0.0.52" }),
      () => confirmPasswordReset({ token: rawToken, newPassword: newPw, clientIp: "10.0.0.52" }),
      () => confirmPasswordReset({ token: rawToken, newPassword: newPw, clientIp: "10.0.0.52" }),
      () => confirmPasswordReset({ token: rawToken, newPassword: newPw, clientIp: "10.0.0.52" }),
      () => confirmPasswordReset({ token: rawToken, newPassword: newPw, clientIp: "10.0.0.52" }),
    ]);
    expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(race.filter((r) => r.status === "rejected")).toHaveLength(4);

    // Password updated, sessionVersion bumped, MFA & all 10 recovery codes preserved!
    const afterUser = await ownerPrisma.user.findUniqueOrThrow({ where: { id: multiUser.id } });
    expect(afterUser.sessionVersion).toBe(beforeUser.sessionVersion + 1);
    expect(await verifyPassword(newPw, afterUser.passwordHash)).toBe(true);
    expect(await verifyPassword(oldPw, afterUser.passwordHash)).toBe(false);

    const factorAfter = await ownerPrisma.userMfaFactor.findUniqueOrThrow({
      where: { userId: multiUser.id },
    });
    expect(factorAfter.enabled).toBe(true);
    const recoveryCountAfter = await ownerPrisma.userMfaRecoveryCode.count({
      where: { userId: multiUser.id, usedAt: null, revokedAt: null },
    });
    expect(recoveryCountAfter).toBe(10);

    // Replay rejected!
    await expect(
      confirmPasswordReset({ token: rawToken, newPassword: "AnotherPassword@1", clientIp: "10.0.0.52" })
    ).rejects.toMatchObject({ statusCode: 401 });

    // Track 3 P1-3: Password reset MUST invalidate any pre-reset open MfaChallenge rows!
    const { createMfaChallengeForLogin, verifyMfaLoginChallenge } = await import("@/services/mfa-service");
    const preResetChallenge = await createMfaChallengeForLogin({
      userId: multiUser.id,
      organizationId: orgAId,
      facilityId: facAId,
      role: "DOCTOR",
      purpose: "LOGIN_MFA",
    });
    capturedResetTokens = [];
    await requestPasswordReset({
      email: userEmail,
      clientIp: "10.0.0.53",
      requestOrigin: "https://himss.example.test",
      providerOverride: captureProvider,
    });
    expect(capturedResetTokens).toHaveLength(1);
    await confirmPasswordReset({
      token: capturedResetTokens[0],
      newPassword: "PostChallengeReset@99",
      clientIp: "10.0.0.53",
    });
    const postResetChallenges = await ownerPrisma.mfaChallenge.findMany({
      where: { userId: multiUser.id },
    });
    expect(postResetChallenges.every((c) => c.invalidatedAt !== null || c.consumedAt !== null)).toBe(true);
    await expect(
      verifyMfaLoginChallenge({
        challengeToken: preResetChallenge.challengeToken,
        code: "123456",
        clientIp: "10.0.0.53",
      })
    ).rejects.toMatchObject({ statusCode: 401 });
  });
});
