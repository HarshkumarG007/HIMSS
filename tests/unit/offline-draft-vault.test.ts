import { describe, expect, it } from "vitest";
import {
  assertAllowedDraftKind,
  createInMemoryVaultStorage,
  decryptVaultRecordNote,
  saveEncryptedDraftToVault,
  syncEncryptedVaultQueue,
} from "@/lib/offline-draft-vault";

describe("Encrypted ciphertext-only field draft vault", () => {
  it("rejects non-draft clinical/financial kinds", () => {
    expect(() => assertAllowedDraftKind("INTAKE_NOTE")).not.toThrow();
    expect(() => assertAllowedDraftKind("VITALS_DRAFT")).not.toThrow();
    for (const forbidden of ["BILL", "PAYMENT", "REFUND", "BED", "PHARMACY_DISPENSE"]) {
      expect(() => assertAllowedDraftKind(forbidden)).toThrow(/Unsupported offline draft kind/);
    }
  });

  it("persists ciphertext only, rejects wrong passphrase, retries failed sync, and removes synced items", async () => {
    const storage = createInMemoryVaultStorage();
    const secretNote = "Synthetic fever 100.4F intake note";
    const passphrase = "Demo-Vault-Passphrase-99!";

    const saved = await saveEncryptedDraftToVault(storage, {
      clientDraftId: "fld_test_1",
      patientId: "pat_synth_1",
      kind: "VITALS_DRAFT",
      baseVersion: 1,
      noteText: secretNote,
      passphrase,
    });

    // Zero plaintext persisted anywhere inside stored record
    const serialized = JSON.stringify(await storage.list());
    expect(serialized).not.toContain(secretNote);
    expect(serialized).not.toContain(passphrase);
    expect(saved.envelope.v).toBe(1);

    // Wrong passphrase fails closed and increments retry metadata
    const wrongResult = await syncEncryptedVaultQueue(storage, "Wrong-Passphrase-123!", async () => ({
      ok: true,
    }));
    expect(wrongResult.synced).toBe(0);
    expect(wrongResult.failed).toBe(1);
    expect(wrongResult.remaining[0]?.attempts).toBe(1);
    expect(wrongResult.remaining[0]?.lastError).toMatch(/Decryption failed/i);

    // Transient offline/server error keeps ciphertext in vault for retry
    const offlineResult = await syncEncryptedVaultQueue(storage, passphrase, async () => ({
      ok: false,
      errorMessage: "Offline",
    }));
    expect(offlineResult.synced).toBe(0);
    expect(offlineResult.failed).toBe(1);
    expect(offlineResult.remaining[0]?.attempts).toBe(2);
    expect(offlineResult.remaining[0]?.lastError).toBe("Offline");

    // Decrypting directly with valid passphrase returns exact plaintext
    expect(await decryptVaultRecordNote(saved, passphrase)).toBe(secretNote);

    // Successful retry deletes ciphertext record from vault
    let sentNote = "";
    const okResult = await syncEncryptedVaultQueue(storage, passphrase, async (payload) => {
      sentNote = payload.payloadJson.note;
      return { ok: true };
    });
    expect(sentNote).toBe(secretNote);
    expect(okResult.synced).toBe(1);
    expect(okResult.failed).toBe(0);
    expect(okResult.remaining).toHaveLength(0);
  });

  it("wipes all queued ciphertext records cleanly", async () => {
    const storage = createInMemoryVaultStorage();
    await saveEncryptedDraftToVault(storage, {
      clientDraftId: "fld_wipe_1",
      patientId: "pat_synth_2",
      kind: "INTAKE_NOTE",
      baseVersion: 1,
      noteText: "Clear me",
      passphrase: "Demo-Vault-Passphrase-99!",
    });
    expect(await storage.list()).toHaveLength(1);
    await storage.clear();
    expect(await storage.list()).toHaveLength(0);
  });
});
