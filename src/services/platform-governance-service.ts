import { createHash, hkdfSync, randomBytes } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";
import { getPlatformPrisma, withPlatformTransaction } from "@/lib/prisma";
import {
  AppError,
  badRequest,
  conflict,
  notFound,
  serviceUnavailable,
  unauthorized,
} from "@/lib/errors";
import { DUMMY_PASSWORD_HASH, verifyPassword } from "@/lib/password";
import {
  decryptTotpSecret,
  hashRecoveryCodeCandidates,
  verifyTotpCode,
} from "@/lib/totp";
import {
  PLATFORM_SESSION_TTL_SECONDS,
  assertStepUpFresh,
  generateOpaquePlatformToken,
  hashPlatformToken,
  readPlatformSessionTokenFromCookies,
  safeEqualHex,
  signPlatformSessionJwt,
  verifyPlatformSessionJwt,
  type AuthenticatedPlatformPrincipal,
  type PlatformRole,
} from "@/lib/platform-security/auth";
import {
  createPasskeyChallenge,
  verifyPasskeyAssertion,
  type StoredPasskeyCredential,
} from "@/lib/platform-security/passkey";
import {
  PLATFORM_FEATURE_CATALOG,
  isPlatformFeatureKey,
  type PlatformFeatureKey,
} from "@/lib/platform-security/catalog";
import {
  evaluateFeatureAccess,
  resolveActiveGovernanceEnv,
  type FeatureAccessDecision,
  type GovernanceEnvironment,
} from "@/lib/platform-security/feature-gate";

const MAX_OWNER_FAILED_LOGINS = 5;
const OWNER_LOCK_MINUTES = 15;
const MAX_REVIEW_WINDOW_DAYS = 90;
const MFA_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const ZERO_HEX_64 = "0".repeat(64);

const SENSITIVE_FIELD_RE =
  /(?:^(?:password|passwordhash|secret|totpsecret|totpsecretenc|totpcode|otp|otpcode|recoverycode|recoverycodes|recoverycodesjson|token|tokenhash|challengetoken|accesstoken|refreshtoken|apikey|privatekey|authorization|cookie|set-cookie)$|(?:password|secret|token|apikey|privatekey|recoverycode|totpcode)$)/i;

const SECRET_TEXT_RE = /\b(Bearer\s+[A-Za-z0-9._-]+|sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{16,})\b/gi;

function scrubSecretText(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  return value.replace(SECRET_TEXT_RE, "[REDACTED]");
}

/**
 * Deep, cycle-safe audit payload redaction.
 * Preserves non-secret `*Key` fields (e.g., `targetFeatureKey`, `idempotencyKey`)
 * while redacting nested credential/token/OTP fields at any depth.
 */
export function sanitizeAuditDetails(
  input: unknown,
  depth = 0,
  seen = new WeakSet<object>()
): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return {};
  }
  const out = sanitizeValue(input, depth, seen);
  return out && typeof out === "object" && !Array.isArray(out)
    ? (out as Record<string, unknown>)
    : {};
}

function sanitizeValue(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (depth > 6) return "[DEPTH_LIMIT]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return scrubSecretText(value);
  if (typeof value !== "object") return value;
  if (seen.has(value)) return "[CIRCULAR]";
  seen.add(value);
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeValue(item, depth + 1, seen));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_FIELD_RE.test(k)) {
      out[k] = "[REDACTED]";
    } else {
      out[k] = sanitizeValue(v, depth + 1, seen);
    }
  }
  return out;
}

export function derivePlatformMfaChallengeKey(): Uint8Array {
  const dedicated = process.env.PLATFORM_SESSION_SECRET?.trim();
  const hospitalBase = process.env.AUTH_SECRET?.trim();
  const base = dedicated || hospitalBase;
  if (
    !dedicated &&
    (process.env.NODE_ENV === "production" || process.env.VERCEL_ENV === "preview")
  ) {
    throw serviceUnavailable(
      "PLATFORM_SESSION_SECRET is required in production/preview.",
      "PLATFORM_AUTH_MISCONFIGURED"
    );
  }
  if (dedicated && hospitalBase && dedicated === hospitalBase) {
    throw serviceUnavailable(
      "PLATFORM_SESSION_SECRET must differ from AUTH_SECRET.",
      "PLATFORM_AUTH_MISCONFIGURED"
    );
  }
  if (!base || base.length < 32) {
    throw serviceUnavailable("Platform auth key is not configured.", "PLATFORM_AUTH_MISCONFIGURED");
  }
  return new Uint8Array(
    hkdfSync(
      "sha256",
      Buffer.from(base, "utf8"),
      Buffer.from("hos-platform-mfa-challenge-salt-v1", "utf8"),
      Buffer.from("hos-platform-mfa-pre-session-hs256", "utf8"),
      32
    )
  );
}

function hashOptional(value: string | null | undefined): string | null {
  if (!value || !value.trim()) return null;
  return createHash("sha256").update(value.trim(), "utf8").digest("hex");
}

/**
 * Inserts a PlatformAuditEvent row whose `seq`, `prevHash`, `recordHash`, `hashVersion`,
 * and field truncation are sealed atomically in PostgreSQL by `trg_platform_audit_event_seal_chain`
 * (locking singleton `PlatformAuditChainState FOR UPDATE`).
 */
async function recordPlatformAuditInTx(
  tx: Prisma.TransactionClient,
  input: {
    principalId: string | null;
    action: string;
    targetType: string;
    targetId?: string | null;
    outcome: "ALLOWED" | "DENIED" | "LOCKED";
    reason?: string | null;
    details?: Record<string, unknown>;
  }
) {
  const safeDetails = sanitizeAuditDetails(input.details ?? {});
  return tx.platformAuditEvent.create({
    data: {
      principalId: input.principalId,
      action: input.action.slice(0, 96),
      targetType: input.targetType.slice(0, 64),
      targetId: input.targetId?.slice(0, 128) ?? null,
      outcome: input.outcome,
      reason: scrubSecretText(input.reason),
      detailsJson: safeDetails as Prisma.InputJsonValue,
      prevHash: ZERO_HEX_64,
      recordHash: ZERO_HEX_64,
      hashVersion: 1,
    },
  });
}

async function recordAnonymousPlatformAudit(input: {
  action: string;
  targetType: string;
  targetId?: string | null;
  outcome: "ALLOWED" | "DENIED" | "LOCKED";
  reason: string;
  details?: Record<string, unknown>;
}) {
  try {
    const id = `pa_${randomBytes(12).toString("hex")}`;
    const safe = JSON.stringify(sanitizeAuditDetails(input.details ?? {}));
    const safeReason = scrubSecretText(input.reason) ?? "";
    await getPlatformPrisma().$executeRaw`
      SELECT public.record_platform_anonymous_audit(
        ${id},
        ${input.action.slice(0, 96)},
        ${input.targetType.slice(0, 64)},
        ${input.targetId?.slice(0, 128) ?? null},
        ${input.outcome}::"PlatformAuditOutcome",
        ${safeReason},
        ${safe}::jsonb
      )
    `;
  } catch (err) {
    console.error("[PLATFORM_AUDIT_ALERT]", {
      action: input.action,
      outcome: input.outcome,
      errorName: err instanceof Error ? err.name : "UnknownError",
      timestamp: new Date().toISOString(),
    });
  }
}

interface LookupPlatformOwnerRow {
  id: string;
  email: string;
  display_name: string;
  password_hash: string;
  role: PlatformRole;
  status: "ACTIVE" | "LOCKED" | "DISABLED";
  session_version: number;
  totp_secret_enc: string | null;
  totp_key_version: number;
  totp_last_step: bigint | null;
  mfa_enrolled_at: Date | null;
  recovery_codes_json: unknown;
  passkey_credential_json: unknown;
  failed_login_count: number;
  locked_until: Date | null;
}

interface ReadSessionRow {
  session_id: string;
  principal_id: string;
  email: string;
  display_name: string;
  role: PlatformRole;
  status: "ACTIVE" | "LOCKED" | "DISABLED";
  session_version: number;
  mfa_enrolled_at: Date | null;
  passkey_count: number;
  step_up_verified_at: Date | null;
  expires_at: Date;
}

interface ReserveChallengeRow {
  status: string;
  challenge_id: string | null;
  principal_id: string | null;
  owner_email: string | null;
  owner_display_name: string | null;
  owner_role: PlatformRole | null;
  owner_status: "ACTIVE" | "LOCKED" | "DISABLED" | null;
  session_version: number | null;
  totp_secret_enc: string | null;
  totp_key_version: number | null;
  totp_last_step: bigint | null;
  mfa_enrolled_at: Date | null;
  recovery_codes_json: unknown;
  locked_until: Date | null;
  attempts: number;
  max_attempts: number;
}

interface ConsumeChallengeRow {
  ok: boolean;
  reason: string | null;
  principal_id: string | null;
  email: string | null;
  display_name: string | null;
  role: PlatformRole | null;
  session_version: number;
  passkey_count: number;
}

interface FailureRpcRow {
  failed_count: number;
  locked_until: Date | null;
  became_locked: boolean;
}

function matchRecoveryCodeHash(rawCode: string, stored: unknown): string | null {
  const list = Array.isArray(stored)
    ? (stored as Array<{ hash?: unknown; usedAt?: unknown }>)
    : [];
  const candidates = hashRecoveryCodeCandidates(rawCode);
  for (const item of list) {
    if (!item || item.usedAt || typeof item.hash !== "string") continue;
    if (candidates.some((cand) => safeEqualHex(cand, item.hash as string))) {
      return item.hash;
    }
  }
  return null;
}

function assertBoundedReviewWindow(isoString: string | null | undefined, required: boolean): Date | null {
  if (!isoString) {
    if (required) {
      throw badRequest("A bounded reviewExpiresAt timestamp (max 90 days) is required for pilot/prod.");
    }
    return null;
  }
  const dt = new Date(isoString);
  const now = Date.now();
  if (!Number.isFinite(dt.getTime()) || dt.getTime() <= now) {
    throw badRequest("reviewExpiresAt must be a valid future timestamp.");
  }
  if (dt.getTime() > now + MAX_REVIEW_WINDOW_DAYS * 86_400_000) {
    throw badRequest(`reviewExpiresAt cannot exceed ${MAX_REVIEW_WINDOW_DAYS} days from today.`);
  }
  return dt;
}

export async function getAuthenticatedPlatformPrincipal(
  rawCookieJwt?: string | null
): Promise<AuthenticatedPlatformPrincipal | null> {
  const token = rawCookieJwt ?? (await readPlatformSessionTokenFromCookies());
  const claims = await verifyPlatformSessionJwt(token);
  if (!claims) return null;

  const sessionHash = hashPlatformToken(claims.sid);
  const rows = await getPlatformPrisma().$queryRaw<ReadSessionRow[]>`
    SELECT * FROM public.read_platform_session_by_hash(${sessionHash})
  `;
  const row = rows[0];
  if (!row) return null;
  if (
    row.principal_id !== claims.sub ||
    row.session_version !== claims.ver ||
    row.role !== claims.role
  ) {
    return null;
  }

  return {
    id: row.principal_id,
    sessionId: row.session_id,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    sessionVersion: row.session_version,
    mfaEnrolled: Boolean(row.mfa_enrolled_at),
    passkeyCount: row.passkey_count ?? 0,
    stepUpVerifiedAt: row.step_up_verified_at ? new Date(row.step_up_verified_at) : null,
    expiresAt: new Date(row.expires_at),
  };
}

export async function requirePlatformPrincipal(
  rawCookieJwt?: string | null
): Promise<AuthenticatedPlatformPrincipal> {
  const principal = await getAuthenticatedPlatformPrincipal(rawCookieJwt);
  if (!principal) {
    throw unauthorized("Platform owner authentication required.");
  }
  return principal;
}

export async function requirePlatformOwner(
  rawCookieJwt?: string | null
): Promise<AuthenticatedPlatformPrincipal> {
  const principal = await requirePlatformPrincipal(rawCookieJwt);
  if (principal.role !== "PLATFORM_OWNER") {
    throw new AppError(403, "PLATFORM_OWNER_REQUIRED", "PLATFORM_OWNER authority is required.");
  }
  return principal;
}

/**
 * Step 1 of Platform Login: verifies password ONLY, atomically persists a single-use
 * hashed `PlatformMfaChallenge` (max 5 attempts, 5m TTL), and NEVER mints a session cookie.
 * Equalizes locked-account responses to `401` to avoid account/lock enumeration.
 */
export async function beginPlatformOwnerLogin(emailRaw: string, password: string) {
  const email = emailRaw.trim().toLowerCase();
  const db = getPlatformPrisma();
  const rows = await db.$queryRaw<LookupPlatformOwnerRow[]>`
    SELECT * FROM public.lookup_platform_owner_by_email(${email})
  `;
  const owner = rows[0];

  if (!owner || owner.status !== "ACTIVE") {
    await verifyPassword(password, DUMMY_PASSWORD_HASH);
    await recordAnonymousPlatformAudit({
      action: "PLATFORM_LOGIN_FAILED",
      targetType: "PlatformOwner",
      outcome: "DENIED",
      reason: "Unknown or inactive platform principal.",
    });
    throw unauthorized("Invalid platform credentials.");
  }

  if (owner.locked_until && new Date(owner.locked_until).getTime() > Date.now()) {
    await verifyPassword(password, DUMMY_PASSWORD_HASH);
    await recordAnonymousPlatformAudit({
      action: "PLATFORM_LOGIN_LOCKED",
      targetType: "PlatformOwner",
      targetId: owner.id,
      outcome: "LOCKED",
      reason: "Principal temporarily locked due to failed attempts.",
    });
    throw unauthorized("Invalid platform credentials.");
  }

  const ok = await verifyPassword(password, owner.password_hash);
  if (!ok) {
    const [fail] = await db.$queryRaw<FailureRpcRow[]>`
      SELECT * FROM public.record_platform_owner_auth_failure(
        ${owner.id}, ${MAX_OWNER_FAILED_LOGINS}::integer, ${OWNER_LOCK_MINUTES}::integer
      )
    `;
    if (fail?.became_locked) {
      await withPlatformTransaction(owner.id, (tx) =>
        tx.platformSession.updateMany({
          where: { principalId: owner.id, revokedAt: null },
          data: { revokedAt: new Date() },
        })
      ).catch(() => undefined);
    }
    await recordAnonymousPlatformAudit({
      action: fail?.became_locked ? "PLATFORM_ACCOUNT_LOCKED" : "PLATFORM_LOGIN_FAILED",
      targetType: "PlatformOwner",
      targetId: owner.id,
      outcome: fail?.became_locked ? "LOCKED" : "DENIED",
      reason: "Invalid password.",
    });
    throw unauthorized("Invalid platform credentials.");
  }

  if (!owner.totp_secret_enc || !owner.mfa_enrolled_at) {
    await recordAnonymousPlatformAudit({
      action: "PLATFORM_LOGIN_DENIED_NO_MFA",
      targetType: "PlatformOwner",
      targetId: owner.id,
      outcome: "DENIED",
      reason: "Platform owner account requires enrolled MFA before login.",
    });
    throw new AppError(403, "PLATFORM_MFA_REQUIRED", "Platform owner MFA enrollment is mandatory.");
  }

  const opaqueChallenge = generateOpaquePlatformToken();
  const challengeId = `pmc_${randomBytes(12).toString("hex")}`;
  const expiresAt = new Date(Date.now() + MFA_CHALLENGE_TTL_MS);
  await db.$executeRaw`
    SELECT public.create_platform_mfa_challenge(
      ${challengeId},
      ${opaqueChallenge.hash},
      ${owner.id},
      'LOGIN',
      ${expiresAt}::timestamp
    )
  `;

  return {
    mfaRequired: true as const,
    challengeToken: opaqueChallenge.raw,
    expiresInSeconds: Math.floor(MFA_CHALLENGE_TTL_MS / 1000),
  };
}

/**
 * Step 2 of Platform Login: atomically reserves an attempt on the server-side
 * `PlatformMfaChallenge`, enforces `lockedUntil`, verifies TOTP or single-use recovery code
 * with row locks (`FOR UPDATE`), and consumes the challenge once.
 * Recovery-code login revokes all prior active sessions and does NOT set `stepUpVerifiedAt`.
 */
export async function completePlatformMfaLogin(input: {
  challengeToken: string;
  totpCode?: string;
  recoveryCode?: string;
  deviceLabel?: string;
  userAgent?: string | null;
  ip?: string | null;
}) {
  const db = getPlatformPrisma();
  const tokenHash = hashPlatformToken(input.challengeToken);

  const [reserved] = await db.$queryRaw<ReserveChallengeRow[]>`
    SELECT * FROM public.reserve_platform_mfa_challenge_attempt(${tokenHash})
  `;
  if (!reserved || reserved.status !== "OK" || !reserved.principal_id) {
    await recordAnonymousPlatformAudit({
      action: reserved?.status === "LOCKED" ? "PLATFORM_LOGIN_LOCKED" : "PLATFORM_MFA_FAILED",
      targetType: "PlatformMfaChallenge",
      targetId: reserved?.principal_id ?? null,
      outcome: reserved?.status === "LOCKED" || reserved?.status === "EXHAUSTED" ? "LOCKED" : "DENIED",
      reason: `MFA challenge rejected (${reserved?.status ?? "MISSING"}).`,
    });
    throw unauthorized("Invalid or expired MFA challenge.");
  }

  const principalId = reserved.principal_id;
  let consumed: ConsumeChallengeRow | undefined;

  if (input.totpCode && reserved.totp_secret_enc) {
    const secret = decryptTotpSecret(reserved.totp_secret_enc, {
      userId: principalId,
      factorId: `platform_${principalId}`,
      keyVersion: reserved.totp_key_version ?? 2,
    });
    const res = verifyTotpCode(secret, input.totpCode, {
      lastUsedStep: reserved.totp_last_step,
    });
    if (res.valid && res.matchedStep !== null) {
      const [row] = await db.$queryRaw<ConsumeChallengeRow[]>`
        SELECT * FROM public.consume_platform_mfa_challenge_totp(${tokenHash}, ${res.matchedStep}::bigint)
      `;
      consumed = row;
    }
  } else if (input.recoveryCode) {
    const matchedHash = matchRecoveryCodeHash(input.recoveryCode, reserved.recovery_codes_json);
    if (matchedHash) {
      const [row] = await db.$queryRaw<ConsumeChallengeRow[]>`
        SELECT * FROM public.consume_platform_mfa_challenge_recovery(${tokenHash}, ${matchedHash})
      `;
      consumed = row;
    }
  }

  if (!consumed || !consumed.ok || !consumed.principal_id || !consumed.role || !consumed.email) {
    const [fail] = await db.$queryRaw<FailureRpcRow[]>`
      SELECT * FROM public.record_platform_owner_auth_failure(
        ${principalId}, ${MAX_OWNER_FAILED_LOGINS}::integer, ${OWNER_LOCK_MINUTES}::integer
      )
    `;
    if (fail?.became_locked) {
      await withPlatformTransaction(principalId, (tx) =>
        tx.platformSession.updateMany({
          where: { principalId, revokedAt: null },
          data: { revokedAt: new Date() },
        })
      ).catch(() => undefined);
    }
    await recordAnonymousPlatformAudit({
      action: fail?.became_locked ? "PLATFORM_ACCOUNT_LOCKED" : "PLATFORM_MFA_FAILED",
      targetType: "PlatformOwner",
      targetId: principalId,
      outcome: fail?.became_locked ? "LOCKED" : "DENIED",
      reason: consumed?.reason ?? "Invalid MFA verification code.",
    });
    throw unauthorized("Invalid MFA verification code.");
  }

  const opaqueSid = generateOpaquePlatformToken();
  const expiresAt = new Date(Date.now() + PLATFORM_SESSION_TTL_SECONDS * 1000);
  const usedRecoveryCode = Boolean(input.recoveryCode);
  const stepUpVerifiedAt = usedRecoveryCode ? null : new Date();

  const session = await withPlatformTransaction(consumed.principal_id, async (tx) => {
    const created = await tx.platformSession.create({
      data: {
        principalId: consumed.principal_id!,
        tokenHash: opaqueSid.hash,
        deviceLabel: input.deviceLabel?.slice(0, 80) || "Platform Console",
        userAgentHash: hashOptional(input.userAgent),
        ipHash: hashOptional(input.ip),
        stepUpVerifiedAt,
        expiresAt,
      },
    });
    await recordPlatformAuditInTx(tx, {
      principalId: consumed.principal_id,
      action: usedRecoveryCode ? "PLATFORM_RECOVERY_CODE_USED" : "PLATFORM_LOGIN_MFA_SUCCEEDED",
      targetType: "PlatformSession",
      targetId: created.id,
      outcome: "ALLOWED",
      reason: usedRecoveryCode
        ? "Signed in with single-use recovery code; prior sessions revoked and step-up withheld pending live TOTP verification."
        : null,
    });
    return created;
  });

  const jwt = await signPlatformSessionJwt({
    sub: consumed.principal_id,
    sid: opaqueSid.raw,
    role: consumed.role,
    ver: consumed.session_version,
  });

  return {
    jwt,
    usedRecoveryCode,
    principal: {
      id: consumed.principal_id,
      sessionId: session.id,
      email: consumed.email,
      displayName: consumed.display_name ?? consumed.email,
      role: consumed.role,
      expiresAt,
    },
  };
}

/**
 * WebAuthn / Passkey Assertion Ceremony — Step 1 (truly enumeration-resistant).
 * Always returns `allowCredentials: []` (discoverable/resident credentials only) so callers
 * can never enumerate account existence, enrolled credential IDs, or lockout state.
 * Stores a SHA-256 hash of the challenge strictly when the account is ACTIVE, unlocked,
 * and owns >=1 stored SPKI credential.
 */
export async function beginPlatformPasskeyLogin(emailRaw: string, expectedRpId: string) {
  const email = emailRaw.trim().toLowerCase();
  const db = getPlatformPrisma();
  const rows = await db.$queryRaw<LookupPlatformOwnerRow[]>`
    SELECT * FROM public.lookup_platform_owner_by_email(${email})
  `;
  const owner = rows[0];
  const storedCreds = Array.isArray(owner?.passkey_credential_json)
    ? (owner.passkey_credential_json as StoredPasskeyCredential[])
    : [];
  const hasValidCred = storedCreds.some(
    (c) => c && typeof c.credentialId === "string" && typeof c.publicKeySpkiPem === "string"
  );

  const locked =
    Boolean(owner?.locked_until) && new Date(owner!.locked_until!).getTime() > Date.now();
  const options = createPasskeyChallenge(expectedRpId, []);
  if (!owner || owner.status !== "ACTIVE" || locked || !hasValidCred) {
    return options;
  }

  const challengeHash = hashPlatformToken(options.challenge);
  const challengeId = `pmc_pk_${randomBytes(12).toString("hex")}`;
  const expiresAt = new Date(Date.now() + MFA_CHALLENGE_TTL_MS);

  await db.$executeRaw`
    SELECT public.create_platform_mfa_challenge(
      ${challengeId},
      ${challengeHash},
      ${owner.id},
      'PASSKEY_LOGIN',
      ${expiresAt}::timestamp
    )
  `;
  return options;
}

interface ReservePasskeyRow {
  status: string;
  challenge_id: string | null;
  principal_id: string | null;
  owner_email: string | null;
  owner_display_name: string | null;
  owner_role: PlatformRole | null;
  session_version: number | null;
  passkey_credential_json: unknown;
  locked_until: Date | null;
  attempts: number;
  max_attempts: number;
}

interface ConsumePasskeyRow {
  ok: boolean;
  reason: string | null;
  principal_id: string | null;
  email: string | null;
  display_name: string | null;
  role: PlatformRole | null;
  session_version: number;
}

/**
 * WebAuthn / Passkey Assertion Ceremony — Step 2 (atomic replay & signCount protected).
 * Verifies challenge existence/purpose/expiry, credential ownership on the account,
 * exact origin, rpIdHash, UP+UV flags, ES256/RS256 signature, and strictly advancing signCount.
 */
export async function completePlatformPasskeyLogin(input: {
  credentialId: string;
  clientDataJSONB64Url: string;
  authenticatorDataB64Url: string;
  signatureB64Url: string;
  expectedOrigin: string;
  expectedRpId: string;
  deviceLabel?: string;
  userAgent?: string | null;
  ip?: string | null;
}) {
  let rawChallenge = "";
  try {
    const clientData = JSON.parse(
      Buffer.from(input.clientDataJSONB64Url, "base64url").toString("utf8")
    ) as { challenge?: unknown };
    rawChallenge = typeof clientData.challenge === "string" ? clientData.challenge : "";
  } catch {
    throw unauthorized("Invalid passkey client data.");
  }
  if (rawChallenge.length < 16) {
    throw unauthorized("Invalid passkey challenge.");
  }

  const db = getPlatformPrisma();
  const tokenHash = hashPlatformToken(rawChallenge);
  const [reserved] = await db.$queryRaw<ReservePasskeyRow[]>`
    SELECT * FROM public.reserve_platform_passkey_challenge(${tokenHash})
  `;
  if (!reserved || reserved.status !== "OK" || !reserved.principal_id) {
    await recordAnonymousPlatformAudit({
      action: reserved?.status === "LOCKED" ? "PLATFORM_LOGIN_LOCKED" : "PLATFORM_PASSKEY_FAILED",
      targetType: "PlatformMfaChallenge",
      targetId: reserved?.principal_id ?? null,
      outcome: reserved?.status === "LOCKED" || reserved?.status === "EXHAUSTED" ? "LOCKED" : "DENIED",
      reason: `Passkey challenge rejected (${reserved?.status ?? "MISSING"}).`,
    });
    throw unauthorized("Invalid or expired passkey challenge.");
  }

  const principalId = reserved.principal_id;
  const creds = Array.isArray(reserved.passkey_credential_json)
    ? (reserved.passkey_credential_json as StoredPasskeyCredential[])
    : [];
  const ownedCred = creds.find((c) => c && c.credentialId === input.credentialId);
  if (!ownedCred) {
    await recordAnonymousPlatformAudit({
      action: "PLATFORM_PASSKEY_UNKNOWN_CRED",
      targetType: "PlatformOwner",
      targetId: principalId,
      outcome: "DENIED",
      reason: "Presented passkey credential is not owned by this principal.",
    });
    throw unauthorized("Passkey verification failed.");
  }

  const verifyResult = verifyPasskeyAssertion({
    credential: ownedCred,
    assertion: {
      credentialId: input.credentialId,
      clientDataJSONB64Url: input.clientDataJSONB64Url,
      authenticatorDataB64Url: input.authenticatorDataB64Url,
      signatureB64Url: input.signatureB64Url,
    },
    expectedChallenge: rawChallenge,
    expectedOrigin: input.expectedOrigin,
    expectedRpId: input.expectedRpId,
  });

  if (!verifyResult.ok) {
    const [fail] = await db.$queryRaw<FailureRpcRow[]>`
      SELECT * FROM public.record_platform_owner_auth_failure(
        ${principalId}, ${MAX_OWNER_FAILED_LOGINS}::integer, ${OWNER_LOCK_MINUTES}::integer
      )
    `;
    if (fail?.became_locked) {
      await withPlatformTransaction(principalId, (tx) =>
        tx.platformSession.updateMany({
          where: { principalId, revokedAt: null },
          data: { revokedAt: new Date() },
        })
      ).catch(() => undefined);
    }
    await recordAnonymousPlatformAudit({
      action: fail?.became_locked ? "PLATFORM_ACCOUNT_LOCKED" : "PLATFORM_PASSKEY_FAILED",
      targetType: "PlatformOwner",
      targetId: principalId,
      outcome: fail?.became_locked ? "LOCKED" : "DENIED",
      reason: verifyResult.reason ?? "Invalid passkey assertion.",
    });
    throw unauthorized("Passkey verification failed.");
  }

  const [consumed] = await db.$queryRaw<ConsumePasskeyRow[]>`
    SELECT * FROM public.consume_platform_passkey_login(
      ${tokenHash},
      ${input.credentialId},
      ${BigInt(verifyResult.newSignCount)}::bigint
    )
  `;
  if (!consumed || !consumed.ok || !consumed.principal_id || !consumed.role || !consumed.email) {
    await recordAnonymousPlatformAudit({
      action: "PLATFORM_PASSKEY_REPLAY_BLOCKED",
      targetType: "PlatformOwner",
      targetId: principalId,
      outcome: "DENIED",
      reason: consumed?.reason ?? "Passkey replay or ownership violation.",
    });
    throw unauthorized("Passkey verification failed.");
  }

  const opaqueSid = generateOpaquePlatformToken();
  const expiresAt = new Date(Date.now() + PLATFORM_SESSION_TTL_SECONDS * 1000);
  const now = new Date();
  const session = await withPlatformTransaction(consumed.principal_id, async (tx) => {
    const created = await tx.platformSession.create({
      data: {
        principalId: consumed.principal_id!,
        tokenHash: opaqueSid.hash,
        deviceLabel: input.deviceLabel?.slice(0, 80) || ownedCred.label || "Passkey Console",
        userAgentHash: hashOptional(input.userAgent),
        ipHash: hashOptional(input.ip),
        stepUpVerifiedAt: now,
        expiresAt,
      },
    });
    await recordPlatformAuditInTx(tx, {
      principalId: consumed.principal_id,
      action: "PLATFORM_LOGIN_PASSKEY_SUCCEEDED",
      targetType: "PlatformSession",
      targetId: created.id,
      outcome: "ALLOWED",
    });
    return created;
  });

  const jwt = await signPlatformSessionJwt({
    sub: consumed.principal_id,
    sid: opaqueSid.raw,
    role: consumed.role,
    ver: consumed.session_version,
  });

  return {
    jwt,
    principal: {
      id: consumed.principal_id,
      sessionId: session.id,
      email: consumed.email,
      displayName: consumed.display_name ?? consumed.email,
      role: consumed.role,
      expiresAt,
    },
  };
}

/**
 * Privileged step-up MFA strictly requires live TOTP (recovery codes disallowed).
 * Locked with `SELECT ... FOR UPDATE`, replay-protected, and lockout-accounted.
 */
export async function stepUpPlatformSession(
  principal: AuthenticatedPlatformPrincipal,
  input: { totpCode: string }
) {
  const db = getPlatformPrisma();
  const rows = await db.$queryRaw<LookupPlatformOwnerRow[]>`
    SELECT * FROM public.lookup_platform_owner_by_email(${principal.email})
  `;
  const owner = rows[0];
  if (!owner || owner.id !== principal.id || owner.status !== "ACTIVE") {
    throw unauthorized("Platform principal is inactive.");
  }
  if (owner.locked_until && new Date(owner.locked_until).getTime() > Date.now()) {
    throw unauthorized("Platform account temporarily locked.");
  }
  if (!owner.totp_secret_enc) {
    throw new AppError(403, "PLATFORM_MFA_REQUIRED", "Enrolled TOTP is required for step-up.");
  }

  const secret = decryptTotpSecret(owner.totp_secret_enc, {
    userId: owner.id,
    factorId: `platform_${owner.id}`,
    keyVersion: owner.totp_key_version,
  });
  const res = verifyTotpCode(secret, input.totpCode, {
    lastUsedStep: owner.totp_last_step,
  });

  let verifiedAt: Date | null = null;
  if (res.valid && res.matchedStep !== null) {
    const [rpc] = await db.$queryRaw<
      Array<{ ok: boolean; reason: string | null; step_up_at: Date | null }>
    >`SELECT * FROM public.platform_owner_verify_step_up_totp(${principal.id}, ${principal.sessionId}, ${res.matchedStep}::bigint)`;
    if (rpc?.ok && rpc.step_up_at) {
      verifiedAt = new Date(rpc.step_up_at);
    }
  }

  if (!verifiedAt) {
    const [fail] = await db.$queryRaw<FailureRpcRow[]>`
      SELECT * FROM public.record_platform_owner_auth_failure(
        ${principal.id}, ${MAX_OWNER_FAILED_LOGINS}::integer, ${OWNER_LOCK_MINUTES}::integer
      )
    `;
    await withPlatformTransaction(principal.id, async (tx) => {
      if (fail?.became_locked) {
        await tx.platformSession.updateMany({
          where: { principalId: principal.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      await recordPlatformAuditInTx(tx, {
        principalId: principal.id,
        action: fail?.became_locked ? "PLATFORM_STEP_UP_LOCKED_OUT" : "PLATFORM_STEP_UP_FAILED",
        targetType: "PlatformSession",
        targetId: principal.sessionId,
        outcome: fail?.became_locked ? "LOCKED" : "DENIED",
        reason: "Invalid or replayed TOTP code during step-up verification.",
      });
    });
    throw unauthorized("Invalid step-up TOTP verification code.");
  }

  await withPlatformTransaction(principal.id, (tx) =>
    recordPlatformAuditInTx(tx, {
      principalId: principal.id,
      action: "PLATFORM_STEP_UP_SUCCEEDED",
      targetType: "PlatformSession",
      targetId: principal.sessionId,
      outcome: "ALLOWED",
    })
  );

  return { stepUpVerifiedAt: verifiedAt.toISOString() };
}

export async function revokePlatformSession(
  principal: AuthenticatedPlatformPrincipal,
  targetSessionId: string
) {
  return withPlatformTransaction(principal.id, async (tx) => {
    const existing = await tx.platformSession.findUnique({
      where: { id: targetSessionId },
      include: { principal: { select: { role: true } } },
    });
    if (!existing) throw notFound("Platform session not found.");
    if (existing.principalId !== principal.id) {
      if (
        principal.role !== "PLATFORM_OWNER" ||
        existing.principal.role === "PLATFORM_SECURITY_APPROVER"
      ) {
        throw new AppError(
          403,
          "FORBIDDEN",
          "Cannot revoke an independent security approver's or another principal's session."
        );
      }
    }
    if (!existing.revokedAt) {
      await tx.platformSession.update({
        where: { id: targetSessionId },
        data: { revokedAt: new Date() },
      });
    }
    await recordPlatformAuditInTx(tx, {
      principalId: principal.id,
      action: "PLATFORM_SESSION_REVOKED",
      targetType: "PlatformSession",
      targetId: targetSessionId,
      outcome: "ALLOWED",
    });
    return { revoked: true, sessionId: targetSessionId };
  });
}

export async function listPlatformGovernanceOverview(
  principal: AuthenticatedPlatformPrincipal
) {
  return withPlatformTransaction(principal.id, async (tx) => {
    const [policies, lockdown, approvals, auditEvents, sessions] = await Promise.all([
      tx.platformFeaturePolicy.findMany({ orderBy: { featureKey: "asc" } }),
      tx.platformGlobalLockdown.findUnique({ where: { id: 1 } }),
      tx.platformApprovalRequest.findMany({
        orderBy: { createdAt: "desc" },
        take: 50,
        include: {
          requester: { select: { id: true, displayName: true, role: true } },
          approver: { select: { id: true, displayName: true, role: true } },
        },
      }),
      tx.platformAuditEvent.findMany({
        orderBy: { seq: "desc" },
        take: 100,
        select: {
          id: true,
          seq: true,
          principalId: true,
          action: true,
          targetType: true,
          targetId: true,
          outcome: true,
          reason: true,
          prevHash: true,
          recordHash: true,
          hashVersion: true,
          createdAt: true,
        },
      }),
      tx.platformSession.findMany({
        where: { principalId: principal.id, revokedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          deviceLabel: true,
          stepUpVerifiedAt: true,
          expiresAt: true,
          createdAt: true,
        },
      }),
    ]);

    const policyMap = new Map(policies.map((p) => [p.featureKey, p]));
    const features = PLATFORM_FEATURE_CATALOG.map((def) => {
      const row = policyMap.get(def.featureKey);
      return {
        ...def,
        version: row?.version ?? 1,
        releaseGateApproved: row?.releaseGateApproved ?? false,
        devEnabled: row?.devEnabled ?? false,
        demoEnabled: row?.demoEnabled ?? false,
        pilotEnabled: row?.pilotEnabled ?? false,
        prodEnabled: row?.prodEnabled ?? false,
        killSwitchActive: row?.killSwitchActive ?? false,
        allowedOrgIds: Array.isArray(row?.allowedOrgIdsJson)
          ? (row.allowedOrgIdsJson as string[])
          : [],
        allowedRoles: Array.isArray(row?.allowedRolesJson)
          ? (row.allowedRolesJson as string[])
          : [],
        reviewExpiresAt: row?.reviewExpiresAt?.toISOString() ?? null,
        clinicalApprovalRef: row?.clinicalApprovalRef ?? null,
        regulatoryApprovalRef: row?.regulatoryApprovalRef ?? null,
      };
    });

    return {
      principal: {
        id: principal.id,
        email: principal.email,
        displayName: principal.displayName,
        role: principal.role,
        mfaEnrolled: principal.mfaEnrolled,
        passkeyCount: principal.passkeyCount,
        stepUpVerifiedAt: principal.stepUpVerifiedAt?.toISOString() ?? null,
        expiresAt: principal.expiresAt.toISOString(),
        clinicalDataAccess: false as const,
      },
      lockdown: {
        active: lockdown?.active ?? false,
        reason: lockdown?.reason ?? null,
        activatedAt: lockdown?.activatedAt?.toISOString() ?? null,
        version: lockdown?.version ?? 1,
      },
      features,
      approvals: approvals.map((a) => ({
        ...a,
        expiresAt: a.expiresAt.toISOString(),
        decidedAt: a.decidedAt?.toISOString() ?? null,
        executedAt: a.executedAt?.toISOString() ?? null,
        createdAt: a.createdAt.toISOString(),
      })),
      auditEvents: auditEvents.map((e) => ({
        ...e,
        seq: e.seq.toString(),
        createdAt: e.createdAt.toISOString(),
      })),
      sessions: sessions.map((s) => ({
        ...s,
        stepUpVerifiedAt: s.stepUpVerifiedAt?.toISOString() ?? null,
        expiresAt: s.expiresAt.toISOString(),
        createdAt: s.createdAt.toISOString(),
        current: s.id === principal.sessionId,
      })),
    };
  });
}

function checkReleaseGateRefs(existing: {
  clinicalValidationRequired: boolean;
  regulatoryGateRequired: boolean;
  releaseGateApproved: boolean;
  clinicalApprovalRef: string | null;
  regulatoryApprovalRef: string | null;
}): boolean {
  const clinicalOk =
    !existing.clinicalValidationRequired ||
    Boolean(existing.clinicalApprovalRef && existing.clinicalApprovalRef.trim().length >= 5);
  const regulatoryOk =
    !existing.regulatoryGateRequired ||
    Boolean(existing.regulatoryApprovalRef && existing.regulatoryApprovalRef.trim().length >= 5);
  return existing.releaseGateApproved && clinicalOk && regulatoryOk;
}

export async function updatePlatformFeaturePolicy(
  principal: AuthenticatedPlatformPrincipal,
  featureKey: string,
  input: {
    version: number;
    devEnabled?: boolean;
    demoEnabled?: boolean;
    pilotEnabled?: boolean;
    prodEnabled?: boolean;
    killSwitchActive?: boolean;
    allowedOrgIds?: string[];
    allowedRoles?: string[];
    reviewExpiresAt?: string | null;
    reason: string;
  }
) {
  if (!isPlatformFeatureKey(featureKey)) {
    throw badRequest(`Unknown innovation feature key: ${featureKey}`);
  }
  assertStepUpFresh(principal);

  return withPlatformTransaction(principal.id, async (tx) => {
    const existing = await tx.platformFeaturePolicy.findUnique({ where: { featureKey } });
    if (!existing) throw notFound("Feature policy row not found.");
    if (existing.version !== input.version) {
      throw conflict("Feature policy changed concurrently; refresh and retry.", "VERSION_CONFLICT");
    }

    const nextPilot =
      input.pilotEnabled !== undefined ? input.pilotEnabled : existing.pilotEnabled;
    const nextProd = input.prodEnabled !== undefined ? input.prodEnabled : existing.prodEnabled;
    const nextKillSwitch = input.killSwitchActive ?? existing.killSwitchActive;
    const nextOrgs =
      input.allowedOrgIds ??
      (Array.isArray(existing.allowedOrgIdsJson) ? (existing.allowedOrgIdsJson as string[]) : []);
    const nextRoles =
      input.allowedRoles ??
      (Array.isArray(existing.allowedRolesJson) ? (existing.allowedRolesJson as string[]) : []);
    const nextReviewExpiry =
      input.reviewExpiresAt !== undefined
        ? assertBoundedReviewWindow(input.reviewExpiresAt, nextPilot || nextProd)
        : existing.reviewExpiresAt;

    // Hard zero-trust barrier for BOTH pilot AND prod
    if (input.prodEnabled === true || input.pilotEnabled === true) {
      if (nextKillSwitch) {
        throw conflict(
          "Cannot enable feature in pilot/production while killSwitchActive is true.",
          "KILL_SWITCH_ACTIVE"
        );
      }
      if (
        !checkReleaseGateRefs(existing) ||
        nextOrgs.length === 0 ||
        nextRoles.length === 0 ||
        !nextReviewExpiry ||
        nextReviewExpiry.getTime() <= Date.now()
      ) {
        await recordPlatformAuditInTx(tx, {
          principalId: principal.id,
          action: "PLATFORM_FEATURE_GATE_ENABLE_BLOCKED",
          targetType: "PlatformFeaturePolicy",
          targetId: featureKey,
          outcome: "DENIED",
          reason: "Attempted pilot/prod enablement without satisfied release gate, allow-lists, and review expiry.",
        });
        throw new AppError(
          403,
          "RELEASE_GATE_REQUIRED",
          "Cannot enable feature in pilot/production until clinical & regulatory release gates, explicit allow-lists, and bounded reviewExpiresAt are satisfied."
        );
      }
    }

    // Atomic CAS update preventing concurrent lost updates
    const result = await tx.platformFeaturePolicy.updateMany({
      where: { featureKey, version: input.version },
      data: {
        ...(input.devEnabled !== undefined ? { devEnabled: input.devEnabled } : {}),
        ...(input.demoEnabled !== undefined ? { demoEnabled: input.demoEnabled } : {}),
        ...(input.pilotEnabled !== undefined
          ? { pilotEnabled: nextKillSwitch ? false : input.pilotEnabled }
          : nextKillSwitch
            ? { pilotEnabled: false }
            : {}),
        ...(input.prodEnabled !== undefined
          ? { prodEnabled: nextKillSwitch ? false : input.prodEnabled }
          : nextKillSwitch
            ? { prodEnabled: false }
            : {}),
        killSwitchActive: nextKillSwitch,
        ...(input.allowedOrgIds !== undefined
          ? { allowedOrgIdsJson: input.allowedOrgIds as Prisma.InputJsonValue }
          : {}),
        ...(input.allowedRoles !== undefined
          ? { allowedRolesJson: input.allowedRoles as Prisma.InputJsonValue }
          : {}),
        ...(input.reviewExpiresAt !== undefined ? { reviewExpiresAt: nextReviewExpiry } : {}),
        updatedByPrincipalId: principal.id,
        version: { increment: 1 },
      },
    });
    if (result.count !== 1) {
      throw conflict("Feature policy changed concurrently; refresh and retry.", "VERSION_CONFLICT");
    }

    const updated = await tx.platformFeaturePolicy.findUniqueOrThrow({ where: { featureKey } });
    await recordPlatformAuditInTx(tx, {
      principalId: principal.id,
      action:
        input.killSwitchActive === true
          ? "PLATFORM_KILL_SWITCH_ACTIVATED"
          : "PLATFORM_FEATURE_POLICY_UPDATED",
      targetType: "PlatformFeaturePolicy",
      targetId: featureKey,
      outcome: "ALLOWED",
      reason: input.reason,
      details: { version: updated.version, killSwitchActive: updated.killSwitchActive },
    });

    return updated;
  });
}

async function consumeValidDualApprovalInTx(
  tx: Prisma.TransactionClient,
  params: {
    approvalRequestId: string;
    expectedActionType: string;
    expectedFeatureKey?: string | null;
    notBefore?: Date | null;
  }
) {
  const approval = await tx.platformApprovalRequest.findUnique({
    where: { id: params.approvalRequestId },
    include: {
      approver: { select: { id: true, role: true, status: true, lockedUntil: true } },
    },
  });
  if (
    !approval ||
    approval.actionType !== params.expectedActionType ||
    (params.expectedFeatureKey !== undefined &&
      approval.targetFeatureKey !== params.expectedFeatureKey) ||
    approval.status !== "APPROVED" ||
    !approval.approver ||
    approval.approver.id === approval.requesterPrincipalId ||
    approval.approver.role !== "PLATFORM_SECURITY_APPROVER" ||
    approval.approver.status !== "ACTIVE" ||
    (approval.approver.lockedUntil && approval.approver.lockedUntil.getTime() > Date.now()) ||
    approval.expiresAt.getTime() <= Date.now() ||
    (params.notBefore && approval.createdAt.getTime() < params.notBefore.getTime())
  ) {
    throw new AppError(
      403,
      "DUAL_APPROVAL_REQUIRED",
      `Valid, fresh, non-expired ${params.expectedActionType} approval signed by an active PLATFORM_SECURITY_APPROVER is required.`
    );
  }

  const consumed = await tx.platformApprovalRequest.updateMany({
    where: { id: approval.id, status: "APPROVED" },
    data: { status: "EXECUTED", executedAt: new Date() },
  });
  if (consumed.count !== 1) {
    throw conflict("Approval request has already been consumed.", "APPROVAL_ALREADY_USED");
  }
  return approval;
}

export async function setPlatformGlobalLockdown(
  principal: AuthenticatedPlatformPrincipal,
  input: { active: boolean; reason: string; approvalRequestId?: string }
) {
  assertStepUpFresh(principal);

  return withPlatformTransaction(principal.id, async (tx) => {
    const current = await tx.platformGlobalLockdown.findUnique({ where: { id: 1 } });

    if (!input.active) {
      if (!current?.active) {
        throw conflict("Global emergency lockdown is not currently active.", "LOCKDOWN_NOT_ACTIVE");
      }
      if (!input.approvalRequestId) {
        throw new AppError(
          403,
          "DUAL_APPROVAL_REQUIRED",
          "Releasing global emergency lockdown requires an approved dual-approval request."
        );
      }
      await consumeValidDualApprovalInTx(tx, {
        approvalRequestId: input.approvalRequestId,
        expectedActionType: "RELEASE_GLOBAL_LOCKDOWN",
        expectedFeatureKey: null,
        notBefore: current.activatedAt,
      });
    }

    let updated;
    if (current) {
      const cas = await tx.platformGlobalLockdown.updateMany({
        where: { id: 1, version: current.version },
        data: {
          active: input.active,
          reason: input.reason,
          activatedById: principal.id,
          activatedAt: input.active ? new Date() : null,
          version: { increment: 1 },
        },
      });
      if (cas.count !== 1) {
        throw conflict("Global lockdown state changed concurrently; refresh and retry.", "VERSION_CONFLICT");
      }
      updated = await tx.platformGlobalLockdown.findUniqueOrThrow({ where: { id: 1 } });
    } else {
      updated = await tx.platformGlobalLockdown.create({
        data: {
          id: 1,
          active: input.active,
          reason: input.reason,
          activatedById: principal.id,
          activatedAt: input.active ? new Date() : null,
          version: 1,
        },
      });
    }

    await recordPlatformAuditInTx(tx, {
      principalId: principal.id,
      action: input.active ? "PLATFORM_GLOBAL_LOCKDOWN_ON" : "PLATFORM_GLOBAL_LOCKDOWN_OFF",
      targetType: "PlatformGlobalLockdown",
      targetId: "1",
      outcome: "ALLOWED",
      reason: input.reason,
    });
    return updated;
  });
}

export async function createPlatformApprovalRequest(
  principal: AuthenticatedPlatformPrincipal,
  input: {
    actionType:
      | "RELEASE_GLOBAL_LOCKDOWN"
      | "RELEASE_GATE_ENABLE_PROD"
      | "ASSIGN_CLINICAL_APPROVAL_REF"
      | "ASSIGN_REGULATORY_APPROVAL_REF";
    targetFeatureKey?: PlatformFeatureKey;
    payloadJson: Record<string, unknown>;
    reason: string;
    expiresInHours: number;
  }
) {
  assertStepUpFresh(principal);
  if (principal.role !== "PLATFORM_OWNER") {
    throw new AppError(
      403,
      "PLATFORM_OWNER_REQUIRED",
      "Only PLATFORM_OWNER may initiate privileged dual-approval requests."
    );
  }
  return withPlatformTransaction(principal.id, async (tx) => {
    const created = await tx.platformApprovalRequest.create({
      data: {
        actionType: input.actionType,
        targetFeatureKey: input.targetFeatureKey ?? null,
        payloadJson: sanitizeAuditDetails(input.payloadJson) as Prisma.InputJsonValue,
        reason: scrubSecretText(input.reason) ?? input.reason,
        requesterPrincipalId: principal.id,
        expiresAt: new Date(Date.now() + input.expiresInHours * 3_600_000),
      },
    });
    await recordPlatformAuditInTx(tx, {
      principalId: principal.id,
      action: "PLATFORM_APPROVAL_REQUESTED",
      targetType: "PlatformApprovalRequest",
      targetId: created.id,
      outcome: "ALLOWED",
      reason: input.reason,
      details: { actionType: input.actionType, targetFeatureKey: input.targetFeatureKey ?? null },
    });
    return created;
  });
}

export async function decidePlatformApprovalRequest(
  principal: AuthenticatedPlatformPrincipal,
  approvalId: string,
  input: { decision: "APPROVED" | "REJECTED"; decisionNote: string }
) {
  assertStepUpFresh(principal);
  if (principal.role !== "PLATFORM_SECURITY_APPROVER") {
    throw new AppError(
      403,
      "SECURITY_APPROVER_REQUIRED",
      "Dual-approval invariant: only an independent PLATFORM_SECURITY_APPROVER may decide approval requests."
    );
  }

  let expiredFound = false;
  const result = await withPlatformTransaction(principal.id, async (tx) => {
    const existing = await tx.platformApprovalRequest.findUnique({ where: { id: approvalId } });
    if (!existing) throw notFound("Approval request not found.");
    if (existing.status !== "PENDING") {
      throw conflict("Approval request is already resolved.", "APPROVAL_NOT_PENDING");
    }
    if (existing.expiresAt.getTime() <= Date.now()) {
      await tx.platformApprovalRequest.updateMany({
        where: { id: approvalId, status: "PENDING" },
        data: { status: "EXPIRED" },
      });
      expiredFound = true;
      return null;
    }
    if (existing.requesterPrincipalId === principal.id) {
      await recordPlatformAuditInTx(tx, {
        principalId: principal.id,
        action: "PLATFORM_SELF_APPROVAL_BLOCKED",
        targetType: "PlatformApprovalRequest",
        targetId: approvalId,
        outcome: "DENIED",
        reason: "Requester cannot approve their own privileged change request.",
      });
      throw new AppError(
        403,
        "SELF_APPROVAL_FORBIDDEN",
        "Dual-approval invariant: requester cannot approve or reject their own request."
      );
    }

    const updatedCount = await tx.platformApprovalRequest.updateMany({
      where: { id: approvalId, status: "PENDING" },
      data: {
        status: input.decision,
        approverPrincipalId: principal.id,
        decisionNote: scrubSecretText(input.decisionNote) ?? input.decisionNote,
        decidedAt: new Date(),
      },
    });
    if (updatedCount.count !== 1) {
      throw conflict("Approval request was decided concurrently.", "APPROVAL_NOT_PENDING");
    }

    const updated = await tx.platformApprovalRequest.findUniqueOrThrow({ where: { id: approvalId } });
    await recordPlatformAuditInTx(tx, {
      principalId: principal.id,
      action: `PLATFORM_APPROVAL_${input.decision}`,
      targetType: "PlatformApprovalRequest",
      targetId: approvalId,
      outcome: "ALLOWED",
      reason: input.decisionNote,
    });
    return updated;
  });

  if (expiredFound) {
    throw conflict("Approval request has expired.", "APPROVAL_EXPIRED");
  }
  return result!;
}

/**
 * Executes an approved, non-expired dual-approval ticket atomically (`APPROVED -> EXECUTED`).
 * Covers all 4 privileged action types.
 */
export async function executePlatformApprovalRequest(
  principal: AuthenticatedPlatformPrincipal,
  approvalId: string
) {
  assertStepUpFresh(principal);
  if (principal.role !== "PLATFORM_OWNER") {
    throw new AppError(
      403,
      "PLATFORM_OWNER_REQUIRED",
      "Only PLATFORM_OWNER may execute dual-approved changes."
    );
  }

  return withPlatformTransaction(principal.id, async (tx) => {
    const existing = await tx.platformApprovalRequest.findUnique({ where: { id: approvalId } });
    if (!existing) throw notFound("Approval request not found.");

    if (existing.actionType === "RELEASE_GLOBAL_LOCKDOWN") {
      const current = await tx.platformGlobalLockdown.findUnique({ where: { id: 1 } });
      if (!current?.active) {
        throw conflict("Global lockdown is not active.", "LOCKDOWN_NOT_ACTIVE");
      }
      await consumeValidDualApprovalInTx(tx, {
        approvalRequestId: approvalId,
        expectedActionType: "RELEASE_GLOBAL_LOCKDOWN",
        expectedFeatureKey: null,
        notBefore: current.activatedAt,
      });
      const cas = await tx.platformGlobalLockdown.updateMany({
        where: { id: 1, version: current.version, active: true },
        data: {
          active: false,
          reason: `Released via dual approval ${approvalId}`,
          activatedById: principal.id,
          activatedAt: null,
          version: { increment: 1 },
        },
      });
      if (cas.count !== 1) {
        throw conflict("Global lockdown state changed concurrently; refresh and retry.", "VERSION_CONFLICT");
      }
      const lockdown = await tx.platformGlobalLockdown.findUniqueOrThrow({ where: { id: 1 } });
      await recordPlatformAuditInTx(tx, {
        principalId: principal.id,
        action: "PLATFORM_GLOBAL_LOCKDOWN_OFF",
        targetType: "PlatformGlobalLockdown",
        targetId: "1",
        outcome: "ALLOWED",
        reason: `Executed approval ${approvalId}`,
      });
      return { executed: true, actionType: existing.actionType, lockdown };
    }

    if (!existing.targetFeatureKey || !isPlatformFeatureKey(existing.targetFeatureKey)) {
      throw badRequest("Approval ticket is missing a valid targetFeatureKey.");
    }
    const featureKey = existing.targetFeatureKey;
    const payload = (existing.payloadJson ?? {}) as Record<string, unknown>;

    await consumeValidDualApprovalInTx(tx, {
      approvalRequestId: approvalId,
      expectedActionType: existing.actionType,
      expectedFeatureKey: featureKey,
    });

    if (existing.actionType === "ASSIGN_CLINICAL_APPROVAL_REF") {
      const ref = typeof payload.approvalRef === "string" ? payload.approvalRef.trim() : "";
      if (ref.length < 5) throw badRequest("Invalid clinical approvalRef in ticket.");
      const policy = await tx.platformFeaturePolicy.update({
        where: { featureKey },
        data: { clinicalApprovalRef: ref, updatedByPrincipalId: principal.id, version: { increment: 1 } },
      });
      await recordPlatformAuditInTx(tx, {
        principalId: principal.id,
        action: "PLATFORM_CLINICAL_REF_ASSIGNED",
        targetType: "PlatformFeaturePolicy",
        targetId: featureKey,
        outcome: "ALLOWED",
        reason: `Executed approval ${approvalId}`,
      });
      return { executed: true, actionType: existing.actionType, policy };
    }

    if (existing.actionType === "ASSIGN_REGULATORY_APPROVAL_REF") {
      const ref = typeof payload.approvalRef === "string" ? payload.approvalRef.trim() : "";
      if (ref.length < 5) throw badRequest("Invalid regulatory approvalRef in ticket.");
      const policy = await tx.platformFeaturePolicy.update({
        where: { featureKey },
        data: { regulatoryApprovalRef: ref, updatedByPrincipalId: principal.id, version: { increment: 1 } },
      });
      await recordPlatformAuditInTx(tx, {
        principalId: principal.id,
        action: "PLATFORM_REGULATORY_REF_ASSIGNED",
        targetType: "PlatformFeaturePolicy",
        targetId: featureKey,
        outcome: "ALLOWED",
        reason: `Executed approval ${approvalId}`,
      });
      return { executed: true, actionType: existing.actionType, policy };
    }

    if (existing.actionType === "RELEASE_GATE_ENABLE_PROD") {
      const reviewExpiry = assertBoundedReviewWindow(
        typeof payload.reviewExpiresAt === "string" ? payload.reviewExpiresAt : null,
        true
      );
      const allowedOrgIds = Array.isArray(payload.allowedOrgIds)
        ? payload.allowedOrgIds.filter((v): v is string => typeof v === "string")
        : [];
      const allowedRoles = Array.isArray(payload.allowedRoles)
        ? payload.allowedRoles.filter((v): v is string => typeof v === "string")
        : [];
      if (allowedOrgIds.length === 0 || allowedRoles.length === 0) {
        throw badRequest("Production gate approval ticket requires explicit allow-lists.");
      }
      const policyRow = await tx.platformFeaturePolicy.findUniqueOrThrow({ where: { featureKey } });
      const refsReady = checkReleaseGateRefs({ ...policyRow, releaseGateApproved: true });
      if (!refsReady) {
        throw new AppError(
          403,
          "RELEASE_GATE_REQUIRED",
          "Assign required clinical/regulatory approval references before enabling production."
        );
      }
      const policy = await tx.platformFeaturePolicy.update({
        where: { featureKey },
        data: {
          releaseGateApproved: true,
          prodEnabled: true,
          killSwitchActive: false,
          allowedOrgIdsJson: allowedOrgIds as Prisma.InputJsonValue,
          allowedRolesJson: allowedRoles as Prisma.InputJsonValue,
          reviewExpiresAt: reviewExpiry,
          updatedByPrincipalId: principal.id,
          version: { increment: 1 },
        },
      });
      await recordPlatformAuditInTx(tx, {
        principalId: principal.id,
        action: "PLATFORM_RELEASE_GATE_PROD_ENABLED",
        targetType: "PlatformFeaturePolicy",
        targetId: featureKey,
        outcome: "ALLOWED",
        reason: `Executed approval ${approvalId}`,
      });
      return { executed: true, actionType: existing.actionType, policy };
    }

    throw badRequest(`Unsupported approval actionType: ${existing.actionType}`);
  });
}

interface GateRpcRow {
  feature_key: string;
  clinical_validation_required: boolean;
  regulatory_gate_required: boolean;
  release_gate_approved: boolean;
  dev_enabled: boolean;
  demo_enabled: boolean;
  pilot_enabled: boolean;
  prod_enabled: boolean;
  kill_switch_active: boolean;
  allowed_org_ids_json: unknown;
  allowed_roles_json: unknown;
  review_expires_at: Date | null;
  clinical_approval_ref: string | null;
  regulatory_approval_ref: string | null;
  global_lockdown_active: boolean;
  global_lockdown_reason: string | null;
}

/**
 * Server-side 3-control Feature Access Gateway backed by narrow SECURITY DEFINER RPC.
 * Fails closed (`allowed: false`) on missing policy, DB error, lockdown, or unapproved gate.
 */
export async function checkServerPlatformFeatureGate(params: {
  featureKey: string;
  env?: GovernanceEnvironment;
  organizationId?: string | null;
  actorRole?: string | null;
}): Promise<FeatureAccessDecision> {
  const env = params.env ?? resolveActiveGovernanceEnv();
  try {
    const rows = await getPlatformPrisma().$queryRaw<GateRpcRow[]>`
      SELECT * FROM public.evaluate_platform_feature_gate(${params.featureKey})
    `;
    const row = rows[0];
    if (!row) {
      return evaluateFeatureAccess({
        featureKey: params.featureKey,
        env,
        organizationId: params.organizationId,
        actorRole: params.actorRole,
        globalLockdownActive: false,
        policy: null,
      });
    }
    return evaluateFeatureAccess({
      featureKey: params.featureKey,
      env,
      organizationId: params.organizationId,
      actorRole: params.actorRole,
      globalLockdownActive: row.global_lockdown_active,
      globalLockdownReason: row.global_lockdown_reason,
      policy: {
        featureKey: row.feature_key,
        clinicalValidationRequired: row.clinical_validation_required,
        regulatoryGateRequired: row.regulatory_gate_required,
        releaseGateApproved: row.release_gate_approved,
        devEnabled: row.dev_enabled,
        demoEnabled: row.demo_enabled,
        pilotEnabled: row.pilot_enabled,
        prodEnabled: row.prod_enabled,
        killSwitchActive: row.kill_switch_active,
        allowedOrgIds: Array.isArray(row.allowed_org_ids_json)
          ? (row.allowed_org_ids_json as string[])
          : [],
        allowedRoles: Array.isArray(row.allowed_roles_json)
          ? (row.allowed_roles_json as string[])
          : [],
        reviewExpiresAt: row.review_expires_at ? new Date(row.review_expires_at) : null,
        clinicalApprovalRef: row.clinical_approval_ref,
        regulatoryApprovalRef: row.regulatory_approval_ref,
      },
    });
  } catch {
    return evaluateFeatureAccess({
      featureKey: params.featureKey,
      env,
      organizationId: params.organizationId,
      actorRole: params.actorRole,
      globalLockdownActive: true,
      globalLockdownReason: "Governance evaluation unavailable (fail-closed).",
      policy: null,
    });
  }
}
