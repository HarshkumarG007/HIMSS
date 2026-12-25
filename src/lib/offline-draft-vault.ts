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
