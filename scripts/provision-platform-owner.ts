/**
 * Hardened Out-of-Band CLI to provision a non-production `PlatformOwner` or
 * `PLATFORM_SECURITY_APPROVER` with v2 AES-256-GCM TOTP MFA and 10 single-use recovery codes.
 *
 * SAFETY GUARANTEES:
 *  - Requires CONFIRM_NON_PRODUCTION_PLATFORM_OWNER=yes and exact --target-host match.
 *  - Blocks suspected production hosts (`ep-snowy-mountain`, `prod`, `production`).
 *  - Requires --out-file OUTSIDE the repository root (mode 0600) — ZERO secrets printed to stdout/stderr.
 *  - Uses exact `MFA_ENCRYPTION_KEY` / `MFA_HMAC_KEY` from env (never generates or rotates them).
 *  - Refuses to overwrite an existing account. Supports --dry-run.
 *
 * Usage:
 *   CONFIRM_NON_PRODUCTION_PLATFORM_OWNER=yes \
 *   DATABASE_URL="<direct-unpooled-dev-uri>" \
 *   MFA_ENCRYPTION_KEY="<existing-preview-64-hex>" \
 *   MFA_HMAC_KEY="<existing-preview-64-hex>" \
 *   npx tsx scripts/provision-platform-owner.ts \
 *     --target-host ep-aged-grass-aveynaz0.c-11.us-east-1.aws.neon.tech \
 *     --email owner@example.org \
 *     --display-name "Platform Owner" \
 *     --role PLATFORM_OWNER \
 *     --out-file C:/private/platform-owner-creds.txt
 */
import { writeFileSync } from "node:fs";
import type { Prisma } from "../src/generated/prisma/client";
import { createPgPrismaClient } from "../src/lib/prisma-factory";
import type { PlatformRole } from "../src/lib/platform-security/auth";
import {
  assertOutputFileOutsideRepo,
  assertSafeNonProductionTarget,
  buildPlatformOwnerProvisionPayload,
} from "../src/lib/platform-security/provision-helper";

function readFlag(name: string): string | undefined {
  const idx = process.argv.indexOf(name);
  if (idx === -1) return undefined;
  return process.argv[idx + 1];
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const databaseUrl = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL || "";
  const targetHost = readFlag("--target-host") ?? "";
  const email = readFlag("--email") ?? "";
  const displayName = readFlag("--display-name") ?? "";
  const roleRaw = readFlag("--role") ?? "PLATFORM_OWNER";
  const outFileRaw = readFlag("--out-file") ?? "";

  if (!databaseUrl) {
    throw new Error("Missing DATABASE_URL / MIGRATION_DATABASE_URL.");
  }
  if (!outFileRaw && !dryRun) {
    throw new Error("Missing --out-file (must point outside repository root).");
  }
  if (roleRaw !== "PLATFORM_OWNER" && roleRaw !== "PLATFORM_SECURITY_APPROVER") {
    throw new Error("--role must be PLATFORM_OWNER or PLATFORM_SECURITY_APPROVER.");
  }

  const target = assertSafeNonProductionTarget(
    databaseUrl,
    targetHost,
    process.env.CONFIRM_NON_PRODUCTION_PLATFORM_OWNER
  );
  const safeOutFile = outFileRaw
    ? assertOutputFileOutsideRepo(outFileRaw, process.cwd())
    : null;

  const payload = await buildPlatformOwnerProvisionPayload({
    email,
    displayName,
    role: roleRaw as PlatformRole,
    plainPassword: process.env.PLATFORM_OWNER_PASSWORD,
  });

  if (dryRun) {
    console.log(
      `DRY-RUN OK: Validated ${payload.role} payload for host '${target.hostname}' db '${target.database}' (totpKeyVersion=v${payload.dbRow.totpKeyVersion}, recoveryCodes=${payload.dbRow.recoveryCodesJson.length}). Zero DB writes and zero secrets written.`
    );
    return;
  }

  const prisma = createPgPrismaClient(databaseUrl);
  try {
    const existing = await prisma.platformOwner.findUnique({
      where: { email: payload.email },
      select: { id: true },
    });
    if (existing) {
      throw new Error("Platform principal with that email already exists; refusing to overwrite.");
    }

    await prisma.platformOwner.create({
      data: {
        id: payload.dbRow.id,
        email: payload.dbRow.email,
        displayName: payload.dbRow.displayName,
        passwordHash: payload.dbRow.passwordHash,
        role: payload.dbRow.role,
        status: "ACTIVE",
        sessionVersion: 1,
        totpSecretEnc: payload.dbRow.totpSecretEnc,
        totpKeyVersion: payload.dbRow.totpKeyVersion,
        mfaEnrolledAt: new Date(),
        recoveryCodesJson: payload.dbRow.recoveryCodesJson as Prisma.InputJsonValue,
        passkeyCredentialJson: [] as Prisma.InputJsonValue,
      },
    });

    const content = [
      `HospitalOS — Non-Production ${payload.role} Credentials`,
      `Target Host: ${target.hostname} (db: ${target.database})`,
      `Email: ${payload.email}`,
      `Principal ID: ${payload.id}`,
      `Password: ${payload.operatorSecrets.plainPassword}`,
      `TOTP Key Version: v${payload.dbRow.totpKeyVersion}`,
      `TOTP Secret (Base32): ${payload.operatorSecrets.totpSecretBase32}`,
      `OTPAuth URI: ${payload.operatorSecrets.otpauthUri}`,
      `Single-Use Recovery Codes:`,
      ...payload.operatorSecrets.recoveryCodes.map((c) => `  - ${c}`),
      ``,
      `ACTION REQUIRED: Import into your password manager & authenticator app, then DELETE this file immediately.`,
    ].join("\n");

    writeFileSync(safeOutFile!, content, { encoding: "utf8", mode: 0o600 });
    console.log(
      `PROVISIONED OK: ${payload.role} (${payload.id}) created on '${target.hostname}/${target.database}'. Credentials written to private file outside repository (mode 0600). Save them to a password manager and delete the file immediately.`
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
