import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { SignJWT } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLATFORM_FEATURE_CATALOG } from "@/lib/platform-security/catalog";
import {
  evaluateFeatureAccess,
  type FeaturePolicySnapshot,
} from "@/lib/platform-security/feature-gate";
import {
  readPlatformCookieFromHeader,
  signPlatformSessionJwt,
  verifyPlatformSessionJwt,
} from "@/lib/platform-security/auth";
import { verifyPasskeyAssertion } from "@/lib/platform-security/passkey";
import {
  derivePlatformMfaChallengeKey,
  sanitizeAuditDetails,
} from "@/services/platform-governance-service";
import { ALL_USER_ROLES } from "@/lib/rbac";

function makeBasePolicy(overrides: Partial<FeaturePolicySnapshot> = {}): FeaturePolicySnapshot {
  return {
    featureKey: "digital_nursing_emar",
    clinicalValidationRequired: true,
    regulatoryGateRequired: true,
    releaseGateApproved: false,
    devEnabled: false,
    demoEnabled: false,
    pilotEnabled: false,
    prodEnabled: false,
    killSwitchActive: false,
    allowedOrgIds: [],
    allowedRoles: [],
    reviewExpiresAt: null,
    clinicalApprovalRef: null,
    regulatoryApprovalRef: null,
    ...overrides,
  };
}

describe("TASK 002 / 002.1 — Platform Owner Security & Zero-Trust Feature Governance", () => {
  const prevEnv = { ...process.env };

  beforeEach(() => {
    vi.stubEnv("AUTH_SECRET", "hospital-secret-at-least-32-chars-distinct-aaaa");
    vi.stubEnv("PLATFORM_SESSION_SECRET", "platform-secret-at-least-32-chars-distinct-bbbb");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    process.env = { ...prevEnv };
  });

  it("governs all 17 innovation areas (12 pillars + 5 breakthroughs) separately from hospital UserRole", () => {
    expect(PLATFORM_FEATURE_CATALOG).toHaveLength(17);
    const keys = new Set(PLATFORM_FEATURE_CATALOG.map((f) => f.featureKey));
    expect(keys.size).toBe(17);
    expect(ALL_USER_ROLES).not.toContain("PLATFORM_OWNER");
    expect(ALL_USER_ROLES).not.toContain("PLATFORM_SECURITY_APPROVER");
    expect(ALL_USER_ROLES).toHaveLength(8);
  });

  it("enforces fail-closed 3-control gate including pilot regulatory checks, non-empty allow-lists, and bounded expiry", () => {
    const now = new Date("2026-12-26T00:00:00Z");
    const future = new Date("2027-01-25T00:00:00Z");

    // Global lockdown beats everything
    expect(
      evaluateFeatureAccess({
        featureKey: "digital_nursing_emar",
        env: "dev",
        globalLockdownActive: true,
        policy: makeBasePolicy({ devEnabled: true }),
        now,
      }).denialCode
    ).toBe("GLOBAL_LOCKDOWN");

    // Missing policy denies
    expect(
      evaluateFeatureAccess({
        featureKey: "digital_nursing_emar",
        env: "dev",
        globalLockdownActive: false,
        policy: null,
        now,
      }).denialCode
    ).toBe("POLICY_MISSING");

    // Kill switch overrides demo/dev/prod
    expect(
      evaluateFeatureAccess({
        featureKey: "digital_nursing_emar",
        env: "demo",
        globalLockdownActive: false,
        policy: makeBasePolicy({ demoEnabled: true, killSwitchActive: true }),
        now,
      }).denialCode
    ).toBe("KILL_SWITCH_ACTIVE");

    // Pilot MUST reject empty allow-lists (fail-closed, never allow-all!)
    expect(
      evaluateFeatureAccess({
        featureKey: "digital_nursing_emar",
        env: "pilot",
        organizationId: "org_1",
        actorRole: "NURSE",
        globalLockdownActive: false,
        policy: makeBasePolicy({
          pilotEnabled: true,
          releaseGateApproved: true,
          clinicalApprovalRef: "CLIN-2027-001",
          regulatoryApprovalRef: "REG-2027-001",
          reviewExpiresAt: future,
          allowedOrgIds: [],
          allowedRoles: ["NURSE"],
        }),
        now,
      }).denialCode
    ).toBe("ORG_NOT_ALLOWED");

    // Pilot MUST reject missing regulatoryApprovalRef even when clinicalApprovalRef exists (P2-4)
    expect(
      evaluateFeatureAccess({
        featureKey: "digital_nursing_emar",
        env: "pilot",
        organizationId: "org_1",
        actorRole: "NURSE",
        globalLockdownActive: false,
        policy: makeBasePolicy({
          pilotEnabled: true,
          releaseGateApproved: true,
          clinicalApprovalRef: "CLIN-2027-001",
          regulatoryApprovalRef: null,
          reviewExpiresAt: future,
          allowedOrgIds: ["org_1"],
          allowedRoles: ["NURSE"],
        }),
        now,
      }).denialCode
    ).toBe("RELEASE_GATE_PENDING");

    // Pilot/Prod MUST reject null reviewExpiresAt (P2-5)
    expect(
      evaluateFeatureAccess({
        featureKey: "digital_nursing_emar",
        env: "prod",
        organizationId: "org_1",
        actorRole: "NURSE",
        globalLockdownActive: false,
        policy: makeBasePolicy({
          prodEnabled: true,
          releaseGateApproved: true,
          clinicalApprovalRef: "CLIN-2027-001",
          regulatoryApprovalRef: "REG-2027-001",
          reviewExpiresAt: null,
          allowedOrgIds: ["org_1"],
          allowedRoles: ["NURSE"],
        }),
        now,
      }).denialCode
    ).toBe("REVIEW_EXPIRED");

    // Fully approved prod succeeds when all controls pass
    expect(
      evaluateFeatureAccess({
        featureKey: "digital_nursing_emar",
        env: "prod",
        organizationId: "org_1",
        actorRole: "NURSE",
        globalLockdownActive: false,
        policy: makeBasePolicy({
          prodEnabled: true,
          releaseGateApproved: true,
          clinicalApprovalRef: "CLIN-2027-001",
          regulatoryApprovalRef: "REG-2027-001",
          reviewExpiresAt: future,
          allowedOrgIds: ["org_1"],
          allowedRoles: ["NURSE"],
        }),
        now,
      }).allowed
    ).toBe(true);
  });

  it("isolates PLATFORM_OWNER JWTs, enforces distinct PLATFORM_SESSION_SECRET in prod, and blocks unprefixed cookie downgrade", async () => {
    const hospitalJwt = await new SignJWT({ role: "ADMIN", name: "Admin", ver: 1 })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject("u_admin")
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(Buffer.from(process.env.AUTH_SECRET!, "utf8"));

    expect(await verifyPlatformSessionJwt(hospitalJwt)).toBeNull();

    const platformJwt = await signPlatformSessionJwt({
      sub: "plat_owner_1",
      sid: "opaque-sid-1234567890",
      role: "PLATFORM_OWNER",
      ver: 1,
    });
    const parsed = await verifyPlatformSessionJwt(platformJwt);
    expect(parsed?.sub).toBe("plat_owner_1");

    // In production, missing PLATFORM_SESSION_SECRET MUST fail closed (no AUTH_SECRET fallback!)
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("PLATFORM_SESSION_SECRET", "");
    expect(await verifyPlatformSessionJwt(platformJwt)).toBeNull();
    expect(() => derivePlatformMfaChallengeKey()).toThrow(/PLATFORM_SESSION_SECRET/i);

    // Equal secrets rejected
    vi.stubEnv("PLATFORM_SESSION_SECRET", process.env.AUTH_SECRET!);
    expect(() => derivePlatformMfaChallengeKey()).toThrow(/differ from AUTH_SECRET/i);

    // Unprefixed cookie rejected in strict secure production mode (P2-1)
    vi.stubEnv("COOKIE_SECURE", "true");
    expect(readPlatformCookieFromHeader("hos_platform_session=downgrade")).toBeNull();
    expect(readPlatformCookieFromHeader("__Host-hos_platform_session=secure_val")).toBe("secure_val");
    expect(readPlatformCookieFromHeader("__Host-hos_platform_session=%E0%A4%A")).toBeNull();
  });

  it("deeply redacts nested audit secrets while preserving legitimate *Key fields (P2-7)", () => {
    const safe = sanitizeAuditDetails({
      targetFeatureKey: "digital_nursing_emar",
      idempotencyKey: "idem_123",
      nested: {
        totpCode: "123456",
        password: "secret-password",
        note: "Header Bearer eyJhbGciOi.abc.def leaked",
      },
      items: [{ apiKey: "sk-1234567890abcdefghij", smtpPassword: "pw", refreshToken: "rt", label: "ok" }],
    });
    expect(safe.targetFeatureKey).toBe("digital_nursing_emar");
    expect(safe.idempotencyKey).toBe("idem_123");
    expect((safe.nested as Record<string, unknown>).totpCode).toBe("[REDACTED]");
    expect((safe.nested as Record<string, unknown>).password).toBe("[REDACTED]");
    expect((safe.nested as Record<string, unknown>).note).toBe("Header [REDACTED] leaked");
    expect(((safe.items as Array<Record<string, unknown>>)[0]).apiKey).toBe("[REDACTED]");
    expect(((safe.items as Array<Record<string, unknown>>)[0]).smtpPassword).toBe("[REDACTED]");
    expect(((safe.items as Array<Record<string, unknown>>)[0]).refreshToken).toBe("[REDACTED]");
    expect(((safe.items as Array<Record<string, unknown>>)[0]).label).toBe("ok");
  });

  it("verifies WebAuthn/passkey ES256 assertions and rejects origin mismatch, UV=false, signCount replay, and signCount=0 downgrade", () => {
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const pem = publicKey.export({ type: "spki", format: "pem" }).toString();
    const challenge = "test-challenge-base64url";
    const origin = "https://hospitalos.example";
    const rpId = "hospitalos.example";

    function buildAssertion(opts: { origin: string; flags: number; signCount: number }) {
      const clientData = Buffer.from(
        JSON.stringify({ type: "webauthn.get", challenge, origin: opts.origin }),
        "utf8"
      );
      const rpHash = createHash("sha256").update(rpId, "utf8").digest();
      const flagsBuf = Buffer.from([opts.flags]);
      const countBuf = Buffer.alloc(4);
      countBuf.writeUInt32BE(opts.signCount, 0);
      const authData = Buffer.concat([rpHash, flagsBuf, countBuf]);
      const clientHash = createHash("sha256").update(clientData).digest();
      const sig = sign("sha256", Buffer.concat([authData, clientHash]), privateKey);
      return {
        credentialId: "cred_1",
        clientDataJSONB64Url: clientData.toString("base64url"),
        authenticatorDataB64Url: authData.toString("base64url"),
        signatureB64Url: sig.toString("base64url"),
      };
    }

    const cred = {
      credentialId: "cred_1",
      publicKeySpkiPem: pem,
      algorithm: "ES256" as const,
      signCount: 5,
      label: "Security Key",
      createdAtIso: "2026-12-26T00:00:00Z",
    };

    expect(
      verifyPasskeyAssertion({
        credential: cred,
        assertion: buildAssertion({ origin, flags: 0x05, signCount: 6 }),
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRpId: rpId,
      })
    ).toEqual({ ok: true, newSignCount: 6 });

    expect(
      verifyPasskeyAssertion({
        credential: cred,
        assertion: buildAssertion({ origin: "https://evil.example", flags: 0x05, signCount: 7 }),
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRpId: rpId,
      }).ok
    ).toBe(false);

    expect(
      verifyPasskeyAssertion({
        credential: cred,
        assertion: buildAssertion({ origin, flags: 0x01, signCount: 7 }),
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRpId: rpId,
      }).ok
    ).toBe(false);

    // Replay (signCount === 5)
    expect(
      verifyPasskeyAssertion({
        credential: cred,
        assertion: buildAssertion({ origin, flags: 0x05, signCount: 5 }),
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRpId: rpId,
      }).ok
    ).toBe(false);

    // Downgrade attack (signCount reset to 0 when stored signCount > 0 — P2-3!)
    expect(
      verifyPasskeyAssertion({
        credential: cred,
        assertion: buildAssertion({ origin, flags: 0x05, signCount: 0 }),
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRpId: rpId,
      }).ok
    ).toBe(false);
  });
});
