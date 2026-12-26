import { randomBytes } from "node:crypto";
import path from "node:path";
import { hashPassword, isWithinPasswordByteLimit } from "@/lib/password";
import {
  buildOtpauthUri,
  encryptTotpSecret,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
} from "@/lib/totp";
import type { PlatformRole } from "./auth";

/**
 * Pure, fail-closed helpers for out-of-band non-production `PlatformOwner` provisioning.
 * Used by `scripts/provision-platform-owner.ts` — NEVER imported into public routes.
 */

const BLOCKED_PRODUCTION_HOST_FRAGMENTS = ["ep-snowy-mountain", "prod", "production"];

export function assertSafeNonProductionTarget(
  databaseUrl: string,
  expectedHost: string,
  confirmFlag: string | undefined
): { hostname: string; database: string } {
  if (confirmFlag !== "yes") {
    throw new Error(
      "Refusing to run without CONFIRM_NON_PRODUCTION_PLATFORM_OWNER=yes."
    );
  }
  const parsed = new URL(databaseUrl);
  const hostname = parsed.hostname.trim().toLowerCase();
  const expected = expectedHost.trim().toLowerCase();
  if (!expected || hostname !== expected) {
    throw new Error(
      `Target host mismatch: DATABASE_URL host '${hostname}' does not match --target-host '${expected}'.`
    );
  }
  for (const frag of BLOCKED_PRODUCTION_HOST_FRAGMENTS) {
    if (hostname.includes(frag)) {
      throw new Error(
        `Refusing to provision against suspected production host '${hostname}'. Use a dedicated production ceremony instead.`
      );
    }
  }
  const database = parsed.pathname.replace(/^\/+/, "") || "neondb";
  return { hostname, database };
}

export function assertOutputFileOutsideRepo(outFile: string, repoRoot: string): string {
  const resolvedOut = path.resolve(outFile);
  const resolvedRoot = path.resolve(repoRoot);
  const rel = path.relative(resolvedRoot, resolvedOut);
  const isInside = rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  if (isInside) {
    throw new Error(
      `Refusing to write credentials inside repository root ('${resolvedOut}'). Specify a private path outside '${resolvedRoot}'.`
    );
  }
  return resolvedOut;
}

export function generateStrongOperatorPassword(): string {
  return randomBytes(18).toString("base64url");
}

export interface PlatformOwnerProvisionResult {
  id: string;
  email: string;
  displayName: string;
  role: PlatformRole;
  dbRow: {
    id: string;
    email: string;
    displayName: string;
    passwordHash: string;
    role: PlatformRole;
    totpSecretEnc: string;
    totpKeyVersion: number;
    recoveryCodesJson: Array<{ hash: string; usedAt: null }>;
  };
  operatorSecrets: {
    plainPassword: string;
    totpSecretBase32: string;
    otpauthUri: string;
    recoveryCodes: string[];
  };
}

export async function buildPlatformOwnerProvisionPayload(input: {
  email: string;
  displayName: string;
  role?: PlatformRole;
  plainPassword?: string;
  id?: string;
}): Promise<PlatformOwnerProvisionResult> {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("Invalid operator email address.");
  }
  const displayName = input.displayName.trim();
  if (displayName.length < 2 || displayName.length > 100) {
    throw new Error("displayName must be between 2 and 100 characters.");
  }
  const role: PlatformRole = input.role ?? "PLATFORM_OWNER";
  if (role !== "PLATFORM_OWNER" && role !== "PLATFORM_SECURITY_APPROVER") {
    throw new Error("role must be PLATFORM_OWNER or PLATFORM_SECURITY_APPROVER.");
  }

  const plainPassword = input.plainPassword?.trim() || generateStrongOperatorPassword();
  if (plainPassword.length < 16 || !isWithinPasswordByteLimit(plainPassword)) {
    throw new Error(
      "Password must be at least 16 characters and at most 72 UTF-8 bytes."
    );
  }

  const id = input.id?.trim() || `po_${randomBytes(10).toString("hex")}`;
  const factorId = `platform_${id}`;
  const passwordHash = await hashPassword(plainPassword);
  const totpSecretBase32 = generateTotpSecret();
  const { ciphertext: totpSecretEnc, keyVersion: totpKeyVersion } = encryptTotpSecret(
    totpSecretBase32,
    { userId: id, factorId }
  );
  const recoveryCodes = generateRecoveryCodes(10);
  const recoveryCodesJson = recoveryCodes.map((code) => ({
    hash: hashRecoveryCode(code),
    usedAt: null as null,
  }));
  const otpauthUri = buildOtpauthUri({
    issuer: "HospitalOS",
    label: email,
    secret: totpSecretBase32,
  });

  return {
    id,
    email,
    displayName,
    role,
    dbRow: {
      id,
      email,
      displayName,
      passwordHash,
      role,
      totpSecretEnc,
      totpKeyVersion,
      recoveryCodesJson,
    },
    operatorSecrets: {
      plainPassword,
      totpSecretBase32,
      otpauthUri,
      recoveryCodes,
    },
  };
}
