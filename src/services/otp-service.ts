import { randomUUID } from "node:crypto";
import type { OtpPurpose, Prisma } from "@/generated/prisma/client";
import { withTenantTransaction } from "@/lib/prisma";
import { unauthorized, unprocessable } from "@/lib/errors";
import {
  computeOtpCodeHash,
  generateNumericOtpCode,
  hashPhoneHmac,
  timingSafeHexEqual,
} from "@/lib/otp-crypto";
import { normalizeCanonicalPhone } from "@/lib/patient-identity";
import { assertValidTenantContext, type TenantContext } from "@/lib/tenant";
import {
  getVerificationProvider,
  type VerificationProvider,
} from "@/lib/verification-provider";

const DEFAULT_OTP_TTL_SECONDS = 5 * 60;
const DEFAULT_OTP_MAX_ATTEMPTS = 5;

export interface IssueOtpChallengeResult {
  challengeId: string;
  provider: string;
  isDemoStub: boolean;
  expiresAt: Date;
  maxAttempts: number;
  /** Strictly omitted when NODE_ENV === "production". */
  demoCodeHint?: string;
}

/**
 * Generates a CSPRNG 6-digit OTP, persists only its bound HMAC-SHA256 digest inside
 * the tenant's RLS-forced `OtpChallenge` row, invalidates prior unconsumed challenges
 * for the same `(tenant, phoneHash, purpose, subjectUserId)`, and dispatches through
 * the transport-only `VerificationProvider`.
 */
export async function issueOtpChallenge(
  tenant: TenantContext,
  input: {
    phone: string;
    purpose: OtpPurpose;
    facilityCode: string;
    subjectUserId?: string | null;
    ttlSeconds?: number;
    maxAttempts?: number;
    dltTemplateId?: string | null;
  },
  providerOverride?: VerificationProvider
): Promise<IssueOtpChallengeResult> {
  const validTenant = assertValidTenantContext(tenant);
  const canonicalPhone = normalizeCanonicalPhone(input.phone);
  if (!canonicalPhone) {
    throw unprocessable("Valid mobile number is required");
  }

  const provider = providerOverride ?? getVerificationProvider();
  const phoneHash = hashPhoneHmac(canonicalPhone);
  const subjectUserId = input.subjectUserId ?? null;
  const challengeId = `otp_${randomUUID().replace(/-/g, "").slice(0, 24)}`;
  const code = generateNumericOtpCode();
  const ttlSec = Math.max(60, Math.min(900, Math.floor(input.ttlSeconds ?? DEFAULT_OTP_TTL_SECONDS)));
  const maxAttempts = Math.max(1, Math.min(10, Math.floor(input.maxAttempts ?? DEFAULT_OTP_MAX_ATTEMPTS)));
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlSec * 1000);
  const codeHash = computeOtpCodeHash({
    challengeId,
    phoneHash,
    purpose: input.purpose,
    subjectUserId,
    code,
  });

  await withTenantTransaction(validTenant, async (tx) => {
    // Supersede any earlier active challenge for the exact same (tenant, phone, purpose, subject)
    await tx.otpChallenge.updateMany({
      where: {
        organizationId: validTenant.organizationId,
        facilityId: validTenant.facilityId,
        phoneHash,
        purpose: input.purpose,
        subjectUserId,
        consumedAt: null,
        invalidatedAt: null,
      },
      data: { invalidatedAt: now },
    });

    await tx.otpChallenge.create({
      data: {
        id: challengeId,
        organizationId: validTenant.organizationId,
        facilityId: validTenant.facilityId,
        phoneHash,
        purpose: input.purpose,
        subjectUserId,
        codeHash,
        provider: provider.name,
        attempts: 0,
        maxAttempts,
        expiresAt,
      },
    });
  });

  let dispatch;
  try {
    dispatch = await provider.deliverOtp({
      challengeId,
      phone: canonicalPhone,
      code,
      purpose: input.purpose,
      expiresAt,
      facilityCode: input.facilityCode,
      idempotencyKey: `otp-dispatch-${challengeId}`,
      dltTemplateId: input.dltTemplateId ?? null,
    });
  } catch (err) {
    // Invalidate unsent challenge cleanly so failed dispatch never leaves a dangling usable OTP.
    await withTenantTransaction(validTenant, (tx) =>
      tx.otpChallenge.updateMany({
        where: {
          id: challengeId,
          organizationId: validTenant.organizationId,
          facilityId: validTenant.facilityId,
          consumedAt: null,
          invalidatedAt: null,
        },
        data: { invalidatedAt: new Date() },
      })
    ).catch(() => undefined);
    throw err;
  }

  return {
    challengeId,
    provider: dispatch.provider,
    isDemoStub: dispatch.isDemoStub,
    expiresAt,
    maxAttempts,
    ...(process.env.NODE_ENV !== "production" && dispatch.devCodeHint
      ? { demoCodeHint: dispatch.devCodeHint }
      : {}),
  };
}

export type OtpVerificationResult =
  | {
      ok: true;
      challengeId: string;
      provider: string;
      isDemoStub: boolean;
      alreadyConsumed: boolean;
      attempts: number;
      maxAttempts: number;
    }
  | {
      ok: false;
      reason: "NOT_FOUND" | "ALREADY_CONSUMED" | "INVALIDATED" | "EXPIRED" | "EXHAUSTED" | "INVALID_CODE";
    };

/**
 * Locks and verifies an `OtpChallenge` strictly inside the caller's tenant transaction
 * (`SELECT ... FOR UPDATE`), without consuming it yet so callers (e.g., guest booking)
 * can atomically execute cap checks, patient matching, and slot allocation before consumption.
 *
 * When `allowConsumedMatch` is true, an already-consumed challenge whose exact
 * `(challengeId, phoneHash, purpose, subjectUserId, codeHash)` matches returns
 * `{ ok: true, alreadyConsumed: true }` strictly so callers can safely serve idempotent replays.
 *
 * CRITICAL: On `{ ok: false }`, callers MUST allow the transaction to COMMIT (never throw
 * inside `tx`) so failed `attempts += 1` / `invalidatedAt` updates cannot be rolled back.
 */
export async function verifyOtpChallengeInTx(
  tx: Prisma.TransactionClient,
  tenant: TenantContext,
  input: {
    challengeId: string;
    phone: string;
    code: string;
    purpose: OtpPurpose;
    subjectUserId?: string | null;
    allowConsumedMatch?: boolean;
  }
): Promise<OtpVerificationResult> {
  const validTenant = assertValidTenantContext(tenant);
  const canonicalPhone = normalizeCanonicalPhone(input.phone);
  const challengeId = input.challengeId.trim();
  const code = input.code.trim();
  const subjectUserId = input.subjectUserId ?? null;

  if (!challengeId || !canonicalPhone || !code) {
    return { ok: false, reason: "NOT_FOUND" };
  }

  const phoneHash = hashPhoneHmac(canonicalPhone);
  const expectedHash = computeOtpCodeHash({
    challengeId,
    phoneHash,
    purpose: input.purpose,
    subjectUserId,
    code,
  });

  await tx.$queryRaw`
    SELECT "id" FROM "OtpChallenge"
    WHERE "id" = ${challengeId}
      AND "organizationId" = ${validTenant.organizationId}
      AND "facilityId" = ${validTenant.facilityId}
    FOR UPDATE
  `;

  const row = await tx.otpChallenge.findFirst({
    where: {
      id: challengeId,
      organizationId: validTenant.organizationId,
      facilityId: validTenant.facilityId,
    },
  });
  if (!row) return { ok: false, reason: "NOT_FOUND" };

  const bindingMatches =
    row.phoneHash === phoneHash &&
    row.purpose === input.purpose &&
    (row.subjectUserId ?? null) === subjectUserId;
  const codeMatches = bindingMatches && timingSafeHexEqual(row.codeHash, expectedHash);

  if (row.consumedAt) {
    if (input.allowConsumedMatch && codeMatches) {
      return {
        ok: true,
        challengeId: row.id,
        provider: row.provider,
        isDemoStub: row.provider === "DEV_ONLY_OTP_TRANSPORT",
        alreadyConsumed: true,
        attempts: row.attempts,
        maxAttempts: row.maxAttempts,
      };
    }
    return { ok: false, reason: "ALREADY_CONSUMED" };
  }
  if (row.invalidatedAt) return { ok: false, reason: "INVALIDATED" };

  const now = new Date();
  if (row.expiresAt.getTime() <= now.getTime()) {
    await tx.otpChallenge.update({
      where: { id: row.id },
      data: { invalidatedAt: now },
    });
    return { ok: false, reason: "EXPIRED" };
  }

  // Wrong binding (phone, purpose, or user) still counts against attempt budget to deter guessing
  if (!codeMatches) {
    const nextAttempts = row.attempts + 1;
    const exhausted = nextAttempts >= row.maxAttempts;
    await tx.otpChallenge.update({
      where: { id: row.id },
      data: {
        attempts: nextAttempts,
        ...(exhausted ? { invalidatedAt: now } : {}),
      },
    });
    return {
      ok: false,
      reason: exhausted ? "EXHAUSTED" : "INVALID_CODE",
    };
  }

  return {
    ok: true,
    challengeId: row.id,
    provider: row.provider,
    isDemoStub: row.provider === "DEV_ONLY_OTP_TRANSPORT",
    alreadyConsumed: false,
    attempts: row.attempts,
    maxAttempts: row.maxAttempts,
  };
}

/**
 * Atomically marks a verified, locked `OtpChallenge` as consumed inside the same transaction.
 */
export async function consumeOtpChallengeInTx(
  tx: Prisma.TransactionClient,
  tenant: TenantContext,
  challenge: { challengeId: string; attempts: number; maxAttempts: number }
): Promise<boolean> {
  const validTenant = assertValidTenantContext(tenant);
  const now = new Date();
  const cas = await tx.otpChallenge.updateMany({
    where: {
      id: challenge.challengeId,
      organizationId: validTenant.organizationId,
      facilityId: validTenant.facilityId,
      consumedAt: null,
      invalidatedAt: null,
    },
    data: {
      consumedAt: now,
      attempts: Math.min(challenge.attempts + 1, challenge.maxAttempts),
    },
  });
  return cas.count === 1;
}

/**
 * Verifies and atomically consumes a single-use `OtpChallenge` bound strictly to
 * `(organizationId, facilityId, challengeId, phoneHash, purpose, subjectUserId)`.
 *
 * CRITICAL: Failed attempts COMMIT (`attempts += 1`, setting `invalidatedAt` when exhausted)
 * BEFORE throwing `401`, so brute-force limits can NEVER be bypassed via rollback.
 * Concurrent verification calls serialize on `SELECT ... FOR UPDATE`, guaranteeing exact-once win.
 */
export async function verifyAndConsumeOtpChallenge(
  tenant: TenantContext,
  input: {
    challengeId: string;
    phone: string;
    code: string;
    purpose: OtpPurpose;
    subjectUserId?: string | null;
  }
): Promise<{ challengeId: string; provider: string; isDemoStub: boolean }> {
  const validTenant = assertValidTenantContext(tenant);

  const outcome = await withTenantTransaction(validTenant, async (tx) => {
    const check = await verifyOtpChallengeInTx(tx, validTenant, input);
    if (!check.ok) return check;
    const consumed = await consumeOtpChallengeInTx(tx, validTenant, check);
    if (!consumed) return { ok: false as const, reason: "ALREADY_CONSUMED" as const };
    return {
      ok: true as const,
      challengeId: check.challengeId,
      provider: check.provider,
      isDemoStub: check.isDemoStub,
    };
  });

  if (!outcome.ok) {
    throw unauthorized("Invalid or expired verification code");
  }
  return outcome;
}
