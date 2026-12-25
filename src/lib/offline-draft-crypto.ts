/**
 * Zero-dependency WebCrypto AES-256-GCM Encryption Helper for Scoped Field Drafts.
 *
 * SECURITY BOUNDARY (ADR-033 Safe Subset):
 *  - Scoped strictly to append-only INTAKE_NOTE / VITALS_DRAFT field drafts.
 *  - NEVER used for Beds, Bills, Payments, Refunds, Slots, or PharmacyDispense.
 *  - Derives a 256-bit AES-GCM key in-memory via PBKDF2-SHA256 from an operator passphrase.
 *  - Ciphertext + random 96-bit IV + random 128-bit salt are encoded as base64 strings.
 *  - Plaintext drafts are never persisted in localStorage or Service Worker caches.
 */

export interface EncryptedFieldEnvelope {
  v: 1;
  saltB64: string;
  ivB64: string;
  cipherB64: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const buf = new ArrayBuffer(bin.length);
  const view = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i += 1) {
    view[i] = bin.charCodeAt(i);
  }
  return view;
}

async function deriveKey(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>
): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await globalThis.crypto.subtle.importKey(
    "raw",
    enc.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return globalThis.crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations: 150_000,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function encryptFieldDraft(
  plaintextJson: string,
  passphrase: string
): Promise<EncryptedFieldEnvelope> {
  if (passphrase.length < 8) {
    throw new Error("Draft vault passphrase must be at least 8 characters.");
  }
  const saltBuf = new ArrayBuffer(16);
  const salt = new Uint8Array(saltBuf);
  const ivBuf = new ArrayBuffer(12);
  const iv = new Uint8Array(ivBuf);
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(iv);

  const key = await deriveKey(passphrase, salt);
  const enc = new TextEncoder();
  const cipher = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    enc.encode(plaintextJson)
  );
  return {
    v: 1,
    saltB64: bytesToBase64(salt),
    ivB64: bytesToBase64(iv),
    cipherB64: bytesToBase64(new Uint8Array(cipher)),
  };
}

export async function decryptFieldDraft(
  envelope: EncryptedFieldEnvelope,
  passphrase: string
): Promise<string> {
  const salt = base64ToBytes(envelope.saltB64);
  const iv = base64ToBytes(envelope.ivB64);
  const cipher = base64ToBytes(envelope.cipherB64);
  const key = await deriveKey(passphrase, salt);
  const plainBuf = await globalThis.crypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    key,
    cipher
  );
  return new TextDecoder().decode(plainBuf);
}
