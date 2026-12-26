import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decryptTotpSecret, hashRecoveryCode } from "@/lib/totp";
import {
  assertOutputFileOutsideRepo,
  assertSafeNonProductionTarget,
  buildPlatformOwnerProvisionPayload,
} from "@/lib/platform-security/provision-helper";

describe("PlatformOwner non-production provisioning helper", () => {
  const prevEnv = {
    MFA_ENCRYPTION_KEY: process.env.MFA_ENCRYPTION_KEY,
    MFA_HMAC_KEY: process.env.MFA_HMAC_KEY,
  };

  beforeEach(() => {
    process.env.MFA_ENCRYPTION_KEY = "a".repeat(64);
    process.env.MFA_HMAC_KEY = "b".repeat(64);
  });

  afterEach(() => {
    if (prevEnv.MFA_ENCRYPTION_KEY === undefined) delete process.env.MFA_ENCRYPTION_KEY;
    else process.env.MFA_ENCRYPTION_KEY = prevEnv.MFA_ENCRYPTION_KEY;
    if (prevEnv.MFA_HMAC_KEY === undefined) delete process.env.MFA_HMAC_KEY;
    else process.env.MFA_HMAC_KEY = prevEnv.MFA_HMAC_KEY;
  });

  it("blocks missing confirm flag, host mismatches, and suspected production hosts", () => {
    const devUrl = "postgresql://neondb_owner:pass@ep-aged-grass-aveynaz0.us-east-1.aws.neon.tech/neondb";
    expect(() => assertSafeNonProductionTarget(devUrl, "ep-aged-grass-aveynaz0.us-east-1.aws.neon.tech", undefined)).toThrow(/CONFIRM_NON_PRODUCTION_PLATFORM_OWNER/);
    expect(() => assertSafeNonProductionTarget(devUrl, "wrong-host.example", "yes")).toThrow(/mismatch/);
    expect(() =>
      assertSafeNonProductionTarget(
        "postgresql://u:p@ep-snowy-mountain-avv99u0g.us-east-1.aws.neon.tech/neondb",
        "ep-snowy-mountain-avv99u0g.us-east-1.aws.neon.tech",
        "yes"
      )
    ).toThrow(/production/);
    expect(assertSafeNonProductionTarget(devUrl, "ep-aged-grass-aveynaz0.us-east-1.aws.neon.tech", "yes")).toEqual({
      hostname: "ep-aged-grass-aveynaz0.us-east-1.aws.neon.tech",
      database: "neondb",
    });
  });

  it("refuses writing credentials inside the repository root", () => {
    const repoRoot = path.resolve("/tmp/hospitalos-repo");
    expect(() => assertOutputFileOutsideRepo(path.join(repoRoot, "creds.txt"), repoRoot)).toThrow(/inside repository root/);
    expect(() => assertOutputFileOutsideRepo(path.join(repoRoot, ".env.owner"), repoRoot)).toThrow(/inside repository root/);
    const outside = path.resolve("/tmp/private-creds/owner.txt");
    expect(assertOutputFileOutsideRepo(outside, repoRoot)).toBe(outside);
  });

  it("builds valid v2 AES-256-GCM TOTP envelope bound to platform_<id> and 10 HMAC recovery codes", async () => {
    const payload = await buildPlatformOwnerProvisionPayload({
      email: "Owner@Example.Org",
      displayName: "Platform Owner",
      role: "PLATFORM_OWNER",
    });

    expect(payload.email).toBe("owner@example.org");
    expect(payload.dbRow.totpSecretEnc.startsWith("v2:")).toBe(true);
    expect(payload.dbRow.recoveryCodesJson).toHaveLength(10);
    expect(payload.operatorSecrets.recoveryCodes).toHaveLength(10);
    expect(payload.operatorSecrets.plainPassword.length).toBeGreaterThanOrEqual(16);
    expect(payload.operatorSecrets.otpauthUri).toContain("otpauth://totp/HospitalOS:");

    // Exact match with completePlatformMfaLogin AAD context
    const decrypted = decryptTotpSecret(payload.dbRow.totpSecretEnc, {
      userId: payload.id,
      factorId: `platform_${payload.id}`,
      keyVersion: payload.dbRow.totpKeyVersion,
    });
    expect(decrypted).toBe(payload.operatorSecrets.totpSecretBase32);

    // Wrong factorId MUST fail GCM authentication
    expect(() =>
      decryptTotpSecret(payload.dbRow.totpSecretEnc, {
        userId: payload.id,
        factorId: "wrong_factor",
        keyVersion: payload.dbRow.totpKeyVersion,
      })
    ).toThrow();

    // Recovery code hash matches runtime hashRecoveryCode
    expect(payload.dbRow.recoveryCodesJson[0].hash).toBe(
      hashRecoveryCode(payload.operatorSecrets.recoveryCodes[0])
    );

    await expect(
      buildPlatformOwnerProvisionPayload({
        email: "bad@example.org",
        displayName: "Owner",
        plainPassword: "short",
      })
    ).rejects.toThrow(/16 characters/);
  });
});
