import {
  decryptFieldDraft,
  encryptFieldDraft,
  type EncryptedFieldEnvelope,
} from "./offline-draft-crypto";

/**
 * Ciphertext-Only Local Vault for Scoped Field Drafts (ADR-033 Safe Subset).
 *
 * SECURITY & PRIVACY BOUNDARIES:
 *  - Strictly allows INTAKE_NOTE and VITALS_DRAFT only.
 *  - Persists AES-256-GCM ciphertext envelopes ONLY in IndexedDB (never localStorage or SW cache).
 *  - Never stores patient names, clinical notes, or passphrases at rest.
 *  - Plaintext exists transiently in memory strictly during encrypt / decrypt-to-sync.
 */

export const ALLOWED_FIELD_DRAFT_KINDS = ["INTAKE_NOTE", "VITALS_DRAFT"] as const;
export type AllowedFieldDraftKind = (typeof ALLOWED_FIELD_DRAFT_KINDS)[number];

/** Maximum automatic retry attempts before requiring manual operator review. */
export const MAX_AUTO_RETRY_ATTEMPTS = 6;
const BASE_RETRY_BACKOFF_MS = 5_000;
const MAX_RETRY_BACKOFF_MS = 5 * 60_000;

/**
 * Safety-critical workflows STRICTLY BLOCKED from offline writes under ADR-033.
 * Never queue these in IndexedDB — require live authoritative PostgreSQL 18 transactions.
 */
export const BLOCKED_OFFLINE_WORKFLOWS = [
  "Medication prescribing, dispensing & eMAR ADMINISTERED entries",
  "Bed allocation, transfer & discharge finality",
  "Billing, payments, refunds & idempotency ledgers",
  "MentalHealthNote (MHCA 2017) clinical records",
  "Critical lab result acknowledgement & recall overrides",
] as const;

export interface VaultHealthSummary {
  pendingCount: number;
  retryingCount: number;
  exhaustedCount: number;
  oldestPendingIso: string | null;
  nextRetryAtIso: string | null;
  maxAttemptsReached: boolean;
}

/**
 * Deterministic capped exponential backoff (5s -> 10s -> 20s -> ... -> 5m cap).
 * Returns 0 when no failed attempts have occurred yet.
 */
export function computeRetryBackoffMs(attempts: number): number {
  if (!Number.isFinite(attempts) || attempts <= 0) return 0;
  const clamped = Math.min(Math.floor(attempts) - 1, 10);
  return Math.min(BASE_RETRY_BACKOFF_MS * 2 ** clamped, MAX_RETRY_BACKOFF_MS);
}

/** Pure health summary derived strictly from metadata (zero plaintext / PHI). */
export function summarizeVaultHealth(
  records: ReadonlyArray<Pick<EncryptedVaultRecord, "createdAtIso" | "attempts">>,
  nowMs: number = Date.now()
): VaultHealthSummary {
  if (records.length === 0) {
    return {
      pendingCount: 0,
      retryingCount: 0,
      exhaustedCount: 0,
      oldestPendingIso: null,
      nextRetryAtIso: null,
      maxAttemptsReached: false,
    };
  }

  let retryingCount = 0;
  let exhaustedCount = 0;
  let oldestPendingIso: string | null = null;
  let soonestDelayMs: number | null = null;

  for (const r of records) {
    if (!oldestPendingIso || r.createdAtIso.localeCompare(oldestPendingIso) < 0) {
      oldestPendingIso = r.createdAtIso;
    }
    if (r.attempts > 0) {
      retryingCount += 1;
      if (r.attempts >= MAX_AUTO_RETRY_ATTEMPTS) {
        exhaustedCount += 1;
      } else {
        const delay = computeRetryBackoffMs(r.attempts);
        if (soonestDelayMs === null || delay < soonestDelayMs) {
          soonestDelayMs = delay;
        }
      }
    }
  }

  return {
    pendingCount: records.length,
    retryingCount,
    exhaustedCount,
    oldestPendingIso,
    nextRetryAtIso: soonestDelayMs !== null ? new Date(nowMs + soonestDelayMs).toISOString() : null,
    maxAttemptsReached: exhaustedCount > 0,
  };
}

const DB_NAME = "hospitalos_demo_field_vault_v1";
const STORE_NAME = "encrypted_drafts";
const DB_VERSION = 1;

export interface EncryptedVaultRecord {
  clientDraftId: string;
  patientId: string;
  kind: AllowedFieldDraftKind;
  baseVersion: number;
  createdAtIso: string;
  attempts: number;
  lastError: string | null;
  envelope: EncryptedFieldEnvelope;
}

export interface DraftVaultStorage {
  list(): Promise<EncryptedVaultRecord[]>;
  put(record: EncryptedVaultRecord): Promise<void>;
  remove(clientDraftId: string): Promise<void>;
  clear(): Promise<void>;
}

export function assertAllowedDraftKind(kind: string): asserts kind is AllowedFieldDraftKind {
  if (kind !== "INTAKE_NOTE" && kind !== "VITALS_DRAFT") {
    throw new Error(
      `Unsupported offline draft kind "${kind}". Only INTAKE_NOTE and VITALS_DRAFT are permitted.`
    );
  }
}

export function createInMemoryVaultStorage(): DraftVaultStorage {
  const map = new Map<string, EncryptedVaultRecord>();
  return {
    async list() {
      return [...map.values()].sort((a, b) => a.createdAtIso.localeCompare(b.createdAtIso));
    },
    async put(record) {
      map.set(record.clientDraftId, structuredClone(record));
    },
    async remove(clientDraftId) {
      map.delete(clientDraftId);
    },
    async clear() {
      map.clear();
    },
  };
}

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof globalThis.indexedDB === "undefined") {
      reject(new Error("IndexedDB is unavailable in this browser context."));
      return;
    }
    const req = globalThis.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "clientDraftId" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Failed to open encrypted draft vault."));
  });
}

export function createIndexedDbVaultStorage(): DraftVaultStorage {
  async function withStore<T>(
    mode: IDBTransactionMode,
    op: (store: IDBObjectStore) => IDBRequest<T>
  ): Promise<T> {
    const db = await openVaultDb();
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, mode);
        const store = tx.objectStore(STORE_NAME);
        const req = op(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error("IndexedDB vault operation failed."));
      });
    } finally {
      db.close();
    }
  }

  return {
    async list() {
      const rows = await withStore<EncryptedVaultRecord[]>("readonly", (s) => s.getAll());
      return rows.sort((a, b) => a.createdAtIso.localeCompare(b.createdAtIso));
    },
    async put(record) {
      await withStore("readwrite", (s) => s.put(record));
    },
    async remove(clientDraftId) {
      await withStore("readwrite", (s) => s.delete(clientDraftId));
    },
    async clear() {
      await withStore("readwrite", (s) => s.clear());
    },
  };
}

export async function saveEncryptedDraftToVault(
  storage: DraftVaultStorage,
  input: {
    clientDraftId: string;
    patientId: string;
    kind: string;
    baseVersion: number;
    noteText: string;
    passphrase: string;
  }
): Promise<EncryptedVaultRecord> {
  assertAllowedDraftKind(input.kind);
  const trimmedPatient = input.patientId.trim();
  if (!trimmedPatient) {
    throw new Error("Patient ID is required.");
  }
  const trimmedNote = input.noteText.trim();
  if (!trimmedNote) {
    throw new Error("Draft content cannot be empty.");
  }
  if (!Number.isInteger(input.baseVersion) || input.baseVersion < 1) {
    throw new Error("Base version must be a positive integer.");
  }

  const envelope = await encryptFieldDraft(
    JSON.stringify({ note: trimmedNote }),
    input.passphrase
  );

  const record: EncryptedVaultRecord = {
    clientDraftId: input.clientDraftId,
    patientId: trimmedPatient,
    kind: input.kind,
    baseVersion: input.baseVersion,
    createdAtIso: new Date().toISOString(),
    attempts: 0,
    lastError: null,
    envelope,
  };
  await storage.put(record);
  return record;
}

export async function decryptVaultRecordNote(
  record: EncryptedVaultRecord,
  passphrase: string
): Promise<string> {
  assertAllowedDraftKind(record.kind);
  const raw = await decryptFieldDraft(record.envelope, passphrase);
  const parsed = JSON.parse(raw) as { note?: unknown };
  if (typeof parsed.note !== "string") {
    throw new Error("Decrypted draft envelope has invalid schema.");
  }
  return parsed.note;
}

export async function syncEncryptedVaultQueue(
  storage: DraftVaultStorage,
  passphrase: string,
  send: (payload: {
    clientDraftId: string;
    patientId: string;
    kind: AllowedFieldDraftKind;
    baseVersion: number;
    payloadJson: { note: string; encryptedAtClient: true };
  }) => Promise<{ ok: boolean; statusText?: string; errorMessage?: string }>
): Promise<{ synced: number; failed: number; remaining: EncryptedVaultRecord[] }> {
  if (passphrase.length < 8) {
    throw new Error("Vault passphrase must be at least 8 characters to decrypt & sync.");
  }
  const records = await storage.list();
  let synced = 0;
  let failed = 0;

  for (const record of records) {
    let note: string;
    try {
      note = await decryptVaultRecordNote(record, passphrase);
    } catch {
      failed += 1;
      await storage.put({
        ...record,
        attempts: record.attempts + 1,
        lastError: "Decryption failed (check passphrase).",
      });
      continue;
    }

    const res = await send({
      clientDraftId: record.clientDraftId,
      patientId: record.patientId,
      kind: record.kind,
      baseVersion: record.baseVersion,
      payloadJson: { note, encryptedAtClient: true },
    });

    if (res.ok) {
      synced += 1;
      await storage.remove(record.clientDraftId);
    } else {
      failed += 1;
      await storage.put({
        ...record,
        attempts: record.attempts + 1,
        lastError: res.errorMessage ?? res.statusText ?? "Sync failed.",
      });
    }
  }

  return { synced, failed, remaining: await storage.list() };
}
