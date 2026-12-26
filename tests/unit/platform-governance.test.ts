import { generateKeyPairSync, createHash, sign } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PLATFORM_FEATURE_CATALOG,
  PLATFORM_FEATURE_KEYS,
  isPlatformFeatureKey,
} from "@/lib/platform-security/catalog";
import {
  evaluateFeatureAccess,
  type FeaturePolicySnapshot,
} from "@/lib/platform-security/feature-gate";
import {
  signPlatformSessionJwt,
  verifyPlatformSessionJwt,
} from "@/lib/platform-security/auth";
import { verifyPasskeyAssertion } from "@/lib/platform-security/passkey";
import { signSessionToken, verifySessionToken } from "@/lib/session-token";
import { ALL_USER_ROLES } from "@/lib/rbac";

const BASE_POLICY: FeaturePolicySnapshot = {
  featureKey: "digital_nursing_emar",
  clinicalValidationRequired: true,
  regulatoryGateRequired: true,
  releaseGateApproved: false,
  devEnabled: true,
  demoEnabled: false,
  pilotEnabled: false,
  prodEnabled: false,
  killSwitchActive: false,
  allowedOrgIds: [],
  allowedRoles: [],
  reviewExpiresAt: null,
  clinicalApprovalRef: null,
  regulatoryApprovalRef: null,
};

describe("TASK 002 — Platform Owner Security & Zero-Trust Feature Governance", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("governs all 17 innovation areas (12 pillars + 5 breakthroughs) separately from hospital UserRole", () => {
    expect(PLATFORM_FEATURE_CATALOG).toHaveLength(17);
    expect(new Set(PLATFORM_FEATURE_KEYS).size).toBe(17);
    expect(isPlatformFeatureKey("digital_nursing_emar")).toBe(true);
    expect(isPlatformFeatureKey("clinical_knowledge_engine")).toBe(true);
    expect(isPlatformFeatureKey("nonexistent_feature")).toBe(false);

    // PLATFORM_OWNER must NEVER be merged into the 8 hospital UserRoles
    expect(ALL_USER_ROLES).toHaveLength(8);
    expect(ALL_USER_ROLES as readonly string[]).not.toContain("PLATFORM_OWNER");
    expect(ALL_USER_ROLES as readonly string[]).not.toContain("PLATFORM_SECURITY_APPROVER");
  });

  it("enforces fail-closed 3-control feature gate across lockdown, kill switch, expiry, org, role, and release gates", () => {
    const baseInput = {
      featureKey: "digital_nursing_emar",
      env: "dev" as const,
      organizationId: "org_a",
      actorRole: "NURSE",
      globalLockdownActive: false,
      policy: BASE_POLICY,
      now: new Date("2026-12-26T10:00:00Z"),
    };

    expect(evaluateFeatureAccess(baseInput).allowed).toBe(true);

    // Unknown feature / missing policy always fail closed
    expect(evaluateFeatureAccess({ ...baseInput, featureKey: "ghost" }).denialCode).toBe("UNKNOWN_FEATURE");
    expect(evaluateFeatureAccess({ ...baseInput, policy: null }).denialCode).toBe("POLICY_MISSING");

    // Global emergency lockdown overrides everything
    expect(
      evaluateFeatureAccess({ ...baseInput, globalLockdownActive: true }).denialCode
    ).toBe("GLOBAL_LOCKDOWN");

    // Kill switch overrides dev/demo/pilot/prod immediately
    expect(
      evaluateFeatureAccess({
        ...baseInput,
        policy: { ...BASE_POLICY, killSwitchActive: true },
      }).denialCode
    ).toBe("KILL_SWITCH_ACTIVE");

    // Deny-by-default in demo/pilot/prod
    expect(evaluateFeatureAccess({ ...baseInput, env: "demo" }).denialCode).toBe("ENV_DISABLED");
    expect(evaluateFeatureAccess({ ...baseInput, env: "pilot" }).denialCode).toBe("ENV_DISABLED");
    expect(evaluateFeatureAccess({ ...baseInput, env: "prod" }).denialCode).toBe("ENV_DISABLED");

    // Review expiry blocks access
    expect(
      evaluateFeatureAccess({
        ...baseInput,
        policy: { ...BASE_POLICY, reviewExpiresAt: new Date("2026-12-25T00:00:00Z") },
      }).denialCode
    ).toBe("REVIEW_EXPIRED");

    // Org & role allow-lists enforced strictly
    expect(
      evaluateFeatureAccess({
        ...baseInput,
        policy: { ...BASE_POLICY, allowedOrgIds: ["org_other"] },
      }).denialCode
    ).toBe("ORG_NOT_ALLOWED");
    expect(
      evaluateFeatureAccess({
        ...baseInput,
        policy: { ...BASE_POLICY, allowedRoles: ["DOCTOR"] },
      }).denialCode
    ).toBe("ROLE_NOT_ALLOWED");

    // Even if prodEnabled=true somehow arrived, missing releaseGateApproved / approval refs STILL deny
    expect(
      evaluateFeatureAccess({
        ...baseInput,
        env: "prod",
        policy: { ...BASE_POLICY, prodEnabled: true, releaseGateApproved: false },
      }).denialCode
    ).toBe("RELEASE_GATE_PENDING");

    // Prod succeeds ONLY when all 3 controls & approval refs pass
    expect(
      evaluateFeatureAccess({
        ...baseInput,
        env: "prod",
        policy: {
          ...BASE_POLICY,
          prodEnabled: true,
          releaseGateApproved: true,
          clinicalApprovalRef: "CLIN-SIGNOFF-2027-001",
          regulatoryApprovalRef: "CDSCO-REVIEW-2027-001",
        },
      }).allowed
    ).toBe(true);
  });

  it("cryptographically isolates PLATFORM_OWNER JWTs from hospital ADMIN JWTs", async () => {
    vi.stubEnv("AUTH_SECRET", "shared-test-auth-secret-at-least-32-chars-long");
    vi.stubEnv("PLATFORM_SESSION_SECRET", "dedicated-platform-secret-at-least-32-chars-long");

    const hospitalAdminJwt = await signSessionToken({
      sub: "u_admin_1",
      role: "ADMIN",
      name: "Hospital Admin",
      ver: 1,
      orgId: "org_default",
      facId: "fac_default",
    });

    const platformJwt = await signPlatformSessionJwt({
      sub: "plat_owner_1",
      sid: "opaque-session-id-value-1234567890",
      role: "PLATFORM_OWNER",
      ver: 1,
    });

    // Cross-domain rejection in both directions
    expect(await verifyPlatformSessionJwt(hospitalAdminJwt)).toBeNull();
    expect(await verifySessionToken(platformJwt)).toBeNull();

    // Legitimate domain verification succeeds
    const parsed = await verifyPlatformSessionJwt(platformJwt);
    expect(parsed?.sub).toBe("plat_owner_1");
    expect(parsed?.role).toBe("PLATFORM_OWNER");
  });

  it("verifies WebAuthn/passkey ES256 assertions and rejects origin mismatch, UV=false, and signCount replay", () => {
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

    // Origin mismatch
    expect(
      verifyPasskeyAssertion({
        credential: cred,
        assertion: buildAssertion({ origin: "https://evil.example", flags: 0x05, signCount: 7 }),
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRpId: rpId,
      }).ok
    ).toBe(false);

    // Missing UV bit (UP only = 0x01)
    expect(
      verifyPasskeyAssertion({
        credential: cred,
        assertion: buildAssertion({ origin, flags: 0x01, signCount: 7 }),
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRpId: rpId,
      }).ok
    ).toBe(false);

    // Replay / cloned authenticator (signCount did not advance)
    expect(
      verifyPasskeyAssertion({
        credential: cred,
        assertion: buildAssertion({ origin, flags: 0x05, signCount: 5 }),
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRpId: rpId,
      }).ok
    ).toBe(false);
  });
});
