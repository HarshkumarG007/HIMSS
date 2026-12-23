import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { hashPassword } from "@/lib/password";
import { createPgPrismaClient } from "@/lib/prisma-factory";
import type { AuthenticatedUser } from "@/lib/rbac";
import { computeTotpStep, generateTotpCodeForStep, hashRecoveryCode } from "@/lib/totp";
import {
  beginMfaEnrollment,
  confirmMfaEnrollment,
  createMfaChallengeForLogin,
  disableMfaForUser,
  verifyMfaLoginChallenge,
} from "@/services/mfa-service";
import { assertSafePgTestDatabaseUrl, createTestPrismaClient, runWithBarrier } from "./pg-test-helper";

assertSafePgTestDatabaseUrl();

const ownerPrisma = createTestPrismaClient({ max: 4 });
let appPrisma!: PrismaClient;
let auditReaderPrisma!: PrismaClient;

const tag = randomUUID().slice(0, 8);
const orgId = `org_t31_${tag}`;
const facId = `fac_t31_${tag}`;
const pw = "Track3Mfa@1234";

let adminUser!: AuthenticatedUser;
let doctorUser!: AuthenticatedUser;
let adminEmail = "";
let doctorEmail = "";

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

describe("Track 3 / T3.1 — Encrypted TOTP STAFF_MFA (Real PG 18 UTC, Forced RLS & Replay Races)", () => {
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

    const pwHash = await hashPassword(pw);
    adminEmail = `t31.adm.${tag}@hims.test`;
    doctorEmail = `t31.doc.${tag}@hims.test`;

    await ownerPrisma.$transaction(async (tx) => {
      await tx.organization.create({ data: { id: orgId, slug: `t31-${tag}`, name: "T31 Org" } });
      await tx.facility.create({
        data: { id: facId, organizationId: orgId, code: `T31${tag.slice(0, 4).toUpperCase()}`, name: "T31 Fac", timezone: "Asia/Kolkata" },
      });
      // ADMIN with expired grace (null anchor -> fail-closed overdue)
      const adm = await tx.user.create({
        data: {
          name: "Admin Overdue",
          email: adminEmail,
          passwordHash: pwHash,
          role: "ADMIN",
          mfaGraceStartedAt: null,
        },
      });
      const doc = await tx.user.create({
        data: {
          name: "Dr. OptIn",
          email: doctorEmail,
          passwordHash: pwHash,
          role: "DOCTOR",
        },
      });
      await tx.facilityMembership.createMany({
        data: [
          { userId: adm.id, organizationId: orgId, facilityId: facId, role: "ADMIN" },
          { userId: doc.id, organizationId: orgId, facilityId: facId, role: "DOCTOR" },
        ],
      });
      adminUser = { id: adm.id, name: adm.name, email: adm.email, role: "ADMIN", active: true, organizationId: orgId, facilityId: facId };
      doctorUser = { id: doc.id, name: doc.name, email: doc.email, role: "DOCTOR", active: true, organizationId: orgId, facilityId: facId };
    });
  });

  afterAll(async () => {
    try {
      await ownerPrisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
        await tx.auditLog.deleteMany({ where: { organizationId: orgId } });
        await tx.mfaChallenge.deleteMany({ where: { userId: { in: [adminUser.id, doctorUser.id] } } });
        await tx.userMfaRecoveryCode.deleteMany({ where: { userId: { in: [adminUser.id, doctorUser.id] } } });
        await tx.userMfaFactor.deleteMany({ where: { userId: { in: [adminUser.id, doctorUser.id] } } });
        await tx.facilityMembership.deleteMany({ where: { organizationId: orgId } });
        await tx.user.deleteMany({ where: { id: { in: [adminUser.id, doctorUser.id] } } });
        await tx.facility.deleteMany({ where: { organizationId: orgId } });
        await tx.organization.deleteMany({ where: { id: orgId } });
      });
    } finally {
      await appPrisma.$disconnect();
      await auditReaderPrisma.$disconnect();
      await ownerPrisma.$disconnect();
    }
  });

  it("1. blocks all direct table access for hims_app & hims_audit_reader (42501) and MFA RPCs for hims_audit_reader", async () => {
    for (const table of ["UserMfaFactor", "UserMfaRecoveryCode", "MfaChallenge"]) {
      await expectErrorMatching(
        () => appPrisma.$queryRawUnsafe(`SELECT count(*) FROM "${table}"`),
        /42501|permission denied/i
      );
      await expectErrorMatching(
        () => auditReaderPrisma.$queryRawUnsafe(`SELECT count(*) FROM "${table}"`),
        /42501|permission denied/i
      );
    }
    await expectErrorMatching(
      () => auditReaderPrisma.$queryRaw`SELECT * FROM public.get_user_mfa_status(${doctorUser.id})`,
      /42501|permission denied/i
    );
  });

  it("2. forces mandatory ADMIN enrollment with ZERO session cookie before completion and zero plaintext secrets in DB", async () => {
    const req = new NextRequest("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", host: "localhost:3000" },
      body: JSON.stringify({ email: adminEmail, password: pw }),
    });
    const res = await loginPost(req);
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toBeNull();
    const json = await res.json();
    expect(json.data.mfaRequired).toBe(true);
    expect(json.data.mfaEnrollmentRequired).toBe(true);
    expect(json.data.purpose).toBe("ENROLL_REQUIRED");
    const enrollToken = String(json.data.challengeToken);

    const enrolled = await beginMfaEnrollment({ actor: null, challengeToken: enrollToken });
    expect(enrolled.qr.path.startsWith("M")).toBe(true);

    // Owner check: DB holds AES-256-GCM v2 AAD-bound envelope only — never plaintext secret
    const factorRow = await ownerPrisma.userMfaFactor.findUniqueOrThrow({ where: { userId: adminUser.id } });
    expect(factorRow.encryptedSecret).toMatch(/^v2:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);
    expect(factorRow.encryptedSecret).not.toContain(enrolled.secret);
    expect(factorRow.enabled).toBe(false);

    const enrollStep = computeTotpStep(Date.now());
    const enrollCode = generateTotpCodeForStep(enrolled.secret, enrollStep);
    const confirmed = await confirmMfaEnrollment({
      actor: null,
      challengeToken: enrollToken,
      code: enrollCode,
      clientIp: "127.0.0.1",
    });
    expect(confirmed.recoveryCodes).toHaveLength(10);
    expect(confirmed.sessionUser?.id).toBe(adminUser.id);

    const dbCodes = await ownerPrisma.userMfaRecoveryCode.findMany({ where: { userId: adminUser.id } });
    expect(dbCodes).toHaveLength(10);
    for (const rc of confirmed.recoveryCodes) {
      expect(dbCodes.some((r) => r.codeHash === rc)).toBe(false);
      expect(dbCodes.some((r) => r.codeHash === hashRecoveryCode(rc))).toBe(true);
    }
  });

  it("3. survives 5-way concurrent TOTP replay, 5-way recovery-code replay, and commits attempt exhaustion", async () => {
    // Opt-in enroll DOCTOR
    const enrolled = await beginMfaEnrollment({ actor: doctorUser });
    const baseStep = computeTotpStep(Date.now() - 60_000); // step t-2 so next code at t is fresh
    const initialCode = generateTotpCodeForStep(enrolled.secret, baseStep);
    // Advance clock simulation via direct step match: enroll using current-1 step
    const prevStep = computeTotpStep(Date.now()) - BigInt(1);
    const prevCode = generateTotpCodeForStep(enrolled.secret, prevStep);
    const confirmed = await confirmMfaEnrollment({
      actor: doctorUser,
      code: prevCode,
      clientIp: "127.0.0.1",
    });
    void initialCode;
    const recoveryCode = confirmed.recoveryCodes[0];

    // Pre-MFA login must emit ZERO Set-Cookie session header
    const loginRes = await loginPost(
      new NextRequest("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", host: "localhost:3000" },
        body: JSON.stringify({ email: doctorEmail, password: pw }),
      })
    );
    expect(loginRes.status).toBe(200);
    expect(loginRes.headers.get("set-cookie")).toBeNull();
    const loginJson = await loginRes.json();
    expect(loginJson.data.purpose).toBe("LOGIN_MFA");

    // 5-way concurrent TOTP replay on the exact same challenge & code -> strictly 1 wins!
    const liveCode = generateTotpCodeForStep(enrolled.secret, computeTotpStep(Date.now()));
    const totpRace = await runWithBarrier([
      () => verifyMfaLoginChallenge({ challengeToken: loginJson.data.challengeToken, code: liveCode, clientIp: "127.0.0.1" }),
      () => verifyMfaLoginChallenge({ challengeToken: loginJson.data.challengeToken, code: liveCode, clientIp: "127.0.0.1" }),
      () => verifyMfaLoginChallenge({ challengeToken: loginJson.data.challengeToken, code: liveCode, clientIp: "127.0.0.1" }),
      () => verifyMfaLoginChallenge({ challengeToken: loginJson.data.challengeToken, code: liveCode, clientIp: "127.0.0.1" }),
      () => verifyMfaLoginChallenge({ challengeToken: loginJson.data.challengeToken, code: liveCode, clientIp: "127.0.0.1" }),
    ]);
    expect(totpRace.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(totpRace.filter((r) => r.status === "rejected")).toHaveLength(4);

    // 5-way concurrent recovery-code replay -> strictly 1 wins!
    const recoveryChallenge = await createMfaChallengeForLogin({
      userId: doctorUser.id,
      organizationId: orgId,
      facilityId: facId,
      role: "DOCTOR",
      purpose: "LOGIN_MFA",
    });
    const recRace = await runWithBarrier([
      () => verifyMfaLoginChallenge({ challengeToken: recoveryChallenge.challengeToken, recoveryCode, clientIp: "127.0.0.1" }),
      () => verifyMfaLoginChallenge({ challengeToken: recoveryChallenge.challengeToken, recoveryCode, clientIp: "127.0.0.1" }),
      () => verifyMfaLoginChallenge({ challengeToken: recoveryChallenge.challengeToken, recoveryCode, clientIp: "127.0.0.1" }),
      () => verifyMfaLoginChallenge({ challengeToken: recoveryChallenge.challengeToken, recoveryCode, clientIp: "127.0.0.1" }),
      () => verifyMfaLoginChallenge({ challengeToken: recoveryChallenge.challengeToken, recoveryCode, clientIp: "127.0.0.1" }),
    ]);
    expect(recRace.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(recRace.filter((r) => r.status === "rejected")).toHaveLength(4);

    // Fresh challenge MUST reject the consumed recovery code AND commit 5 failed attempts durably
    const exhaustChal = await createMfaChallengeForLogin({
      userId: doctorUser.id,
      organizationId: orgId,
      facilityId: facId,
      role: "DOCTOR",
      purpose: "LOGIN_MFA",
    });
    for (let attempt = 1; attempt <= 5; attempt++) {
      await expect(
        verifyMfaLoginChallenge({
          challengeToken: exhaustChal.challengeToken,
          recoveryCode,
          clientIp: "127.0.0.1",
        })
      ).rejects.toMatchObject({ statusCode: attempt === 5 ? 429 : 401 });
    }
    const nextCode = generateTotpCodeForStep(enrolled.secret, computeTotpStep(Date.now()) + BigInt(1));
    await expect(
      verifyMfaLoginChallenge({
        challengeToken: exhaustChal.challengeToken,
        code: nextCode,
        clientIp: "127.0.0.1",
      })
    ).rejects.toMatchObject({ statusCode: 429 });

    // Disable requires correct password + valid unused recovery code / fresh TOTP and bumps sessionVersion
    const beforeDisable = await ownerPrisma.user.findUniqueOrThrow({ where: { id: doctorUser.id } });
    await expect(
      disableMfaForUser(doctorUser, {
        password: "WrongPassword!",
        recoveryCode: confirmed.recoveryCodes[1],
        clientIp: "127.0.0.1",
      })
    ).rejects.toMatchObject({ statusCode: 401 });
    await expect(
      disableMfaForUser(doctorUser, {
        password: pw,
        recoveryCode, // already consumed!
        clientIp: "127.0.0.1",
      })
    ).rejects.toMatchObject({ statusCode: 401 });

    await disableMfaForUser(doctorUser, {
      password: pw,
      recoveryCode: confirmed.recoveryCodes[1],
      clientIp: "127.0.0.1",
    });
    const afterDisable = await ownerPrisma.user.findUniqueOrThrow({ where: { id: doctorUser.id } });
    expect(afterDisable.sessionVersion).toBe(beforeDisable.sessionVersion + 1);
    const factorDisabled = await ownerPrisma.userMfaFactor.findUniqueOrThrow({ where: { userId: doctorUser.id } });
    expect(factorDisabled.enabled).toBe(false);
    const unusedAfter = await ownerPrisma.userMfaRecoveryCode.count({
      where: { userId: doctorUser.id, usedAt: null, revokedAt: null },
    });
    expect(unusedAfter).toBe(0);

    // Track 3 P1-4: Internal challenge_id MUST be rejected by bearer-proof RPCs
    const freshChal = await createMfaChallengeForLogin({
      userId: adminUser.id,
      organizationId: orgId,
      facilityId: facId,
      role: "ADMIN",
      purpose: "LOGIN_MFA",
    });
    const rawChalRow = await ownerPrisma.mfaChallenge.findFirstOrThrow({
      where: { userId: adminUser.id, consumedAt: null, invalidatedAt: null },
    });
    const [idProbeFail] = await appPrisma.$queryRaw<Array<{ attempts: number; exhausted: boolean }>>`
      SELECT attempts, exhausted FROM public.record_mfa_challenge_failure(${rawChalRow.id})
    `;
    expect(idProbeFail.attempts).toBe(0);
    expect(idProbeFail.exhausted).toBe(true);
    const unchangedChal = await ownerPrisma.mfaChallenge.findUniqueOrThrow({ where: { id: rawChalRow.id } });
    expect(unchangedChal.attempts).toBe(0);
    expect(unchangedChal.invalidatedAt).toBeNull();
    void freshChal;

    // Track 3 P1-5: Non-UTC session timezone (Asia/Kolkata, +05:30) still honors UTC challenge expiry
    const [tzCheck] = await appPrisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL timezone = 'Asia/Kolkata'`;
      return tx.$queryRaw<Array<{ challenge_id: string }>>`
        SELECT challenge_id FROM public.read_mfa_challenge_material(${rawChalRow.challengeHash})
      `;
    });
    expect(tzCheck?.challenge_id).toBe(rawChalRow.id);
  });
});
