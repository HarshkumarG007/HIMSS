import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";

/**
 * Minimal Zero-Dependency WebAuthn / Passkey Assertion Verifier (ES256 / RS256).
 * Validates challenge, origin, rpIdHash, User Present (UP) & User Verified (UV) flags,
 * cryptographic signature over authenticatorData || sha256(clientDataJSON), and monotonic
 * signCount replay protection.
 *
 * NOTE: Full attestation certificate chain verification requires browser testing on
 * HTTPS production domains (FIDO Alliance MDS / WebAuthn Level 2).
 */

export interface StoredPasskeyCredential {
  credentialId: string;
  publicKeySpkiPem: string;
  algorithm: "ES256" | "RS256";
  signCount: number;
  label: string;
  createdAtIso: string;
}

export interface PasskeyAssertionPayload {
  credentialId: string;
  clientDataJSONB64Url: string;
  authenticatorDataB64Url: string;
  signatureB64Url: string;
}

export function createPasskeyChallenge(rpId: string, credentialIds: string[]) {
  return {
    challenge: randomBytes(32).toString("base64url"),
    rpId,
    timeout: 60_000,
    userVerification: "required" as const,
    allowCredentials: credentialIds.map((id) => ({ id, type: "public-key" as const })),
  };
}

export function verifyPasskeyAssertion(params: {
  credential: StoredPasskeyCredential;
  assertion: PasskeyAssertionPayload;
  expectedChallenge: string;
  expectedOrigin: string;
  expectedRpId: string;
}): { ok: boolean; newSignCount: number; reason?: string } {
  if (params.credential.credentialId !== params.assertion.credentialId) {
    return { ok: false, newSignCount: params.credential.signCount, reason: "Credential ID mismatch." };
  }

  let clientDataBuf: Buffer;
  let authDataBuf: Buffer;
  let sigBuf: Buffer;
  try {
    clientDataBuf = Buffer.from(params.assertion.clientDataJSONB64Url, "base64url");
    authDataBuf = Buffer.from(params.assertion.authenticatorDataB64Url, "base64url");
    sigBuf = Buffer.from(params.assertion.signatureB64Url, "base64url");
  } catch {
    return { ok: false, newSignCount: params.credential.signCount, reason: "Malformed base64url assertion." };
  }

  if (authDataBuf.length < 37) {
    return { ok: false, newSignCount: params.credential.signCount, reason: "Authenticator data truncated." };
  }

  let clientData: { type?: string; challenge?: string; origin?: string };
  try {
    clientData = JSON.parse(clientDataBuf.toString("utf8"));
  } catch {
    return { ok: false, newSignCount: params.credential.signCount, reason: "Invalid clientDataJSON." };
  }

  if (clientData.type !== "webauthn.get") {
    return { ok: false, newSignCount: params.credential.signCount, reason: "Unexpected ceremony type." };
  }
  if (clientData.challenge !== params.expectedChallenge) {
    return { ok: false, newSignCount: params.credential.signCount, reason: "Challenge mismatch." };
  }
  if (clientData.origin !== params.expectedOrigin) {
    return { ok: false, newSignCount: params.credential.signCount, reason: "Origin mismatch." };
  }

  const expectedRpHash = createHash("sha256").update(params.expectedRpId, "utf8").digest();
  if (!authDataBuf.subarray(0, 32).equals(expectedRpHash)) {
    return { ok: false, newSignCount: params.credential.signCount, reason: "RP ID hash mismatch." };
  }

  const flags = authDataBuf[32] ?? 0;
  const userPresent = (flags & 0x01) !== 0;
  const userVerified = (flags & 0x04) !== 0;
  if (!userPresent || !userVerified) {
    return { ok: false, newSignCount: params.credential.signCount, reason: "User presence and verification required." };
  }

  const newSignCount = authDataBuf.readUInt32BE(33);
  // WebAuthn Level 2 §7.2 step 21: if stored signCount > 0, reject ANY non-advancing counter (including 0!).
  if (params.credential.signCount > 0 && newSignCount <= params.credential.signCount) {
    return {
      ok: false,
      newSignCount: params.credential.signCount,
      reason: "Passkey signCount did not advance (possible cloned authenticator).",
    };
  }

  try {
    const clientDataHash = createHash("sha256").update(clientDataBuf).digest();
    const signedPayload = Buffer.concat([authDataBuf, clientDataHash]);
    const pubKey = createPublicKey(params.credential.publicKeySpkiPem);
    const valid = verify("sha256", signedPayload, pubKey, sigBuf);
    if (!valid) {
      return { ok: false, newSignCount: params.credential.signCount, reason: "Invalid passkey signature." };
    }
    return { ok: true, newSignCount: Math.max(params.credential.signCount, newSignCount) };
  } catch {
    return { ok: false, newSignCount: params.credential.signCount, reason: "Signature verification failed." };
  }
}
