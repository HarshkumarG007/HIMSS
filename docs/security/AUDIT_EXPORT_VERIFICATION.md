# Tamper-Evident External Audit Exports (`AUDIT_EXPORT_VERIFICATION.md`)

**Milestone:** HIMSS Phase 1 — Milestone 03  
**Core Library:** [`src/lib/audit-export.ts`](../../src/lib/audit-export.ts)  
**Exporter CLI (`hims_audit_reader`):** [`npm run audit:export`](../../scripts/export-audit-logs.ts)  
**Offline Verifier (Zero DB Access):** [`npm run audit:verify`](../../scripts/verify-audit-export.ts)

---

## 1. Threat Model & Why Database Triggers Alone Are Not Enough

Milestone 02 (`trg_audit_log_immutable` + `hims_app` least privilege) prevents application runtime SQL compromises from altering or deleting `AuditLog` entries inside PostgreSQL. However, as explicitly recorded in our security boundaries:
- An attacker holding **`neondb_owner`** or Neon control-plane access could still rewrite or purge `"AuditLog"` inside the database.
- A SHA-256 hash chain by itself does not prevent a privileged attacker from rewriting rows *and* recomputing every SHA-256 hash from record `0` forward.

**Milestone 03 closes this verification gap** by exporting deterministic JSONL ledgers via `hims_audit_reader` (`SELECT` on `"AuditLog"` only) and signing manifests **outside Neon** with asymmetric **`Ed25519`** (or `HMAC-SHA256`) keys + external checkpoint anchors verified completely offline without database access.

---

## 2. Export Bundle Architecture (Schema `v1.0.0`)

```text
audit-export-<id>/
  ├── records.jsonl     (Ordered AuditLog entries, seq=0..N-1, prevHash -> recordHash)
  ├── manifest.json     (Export Metadata + Integrity Anchors + manifestSha256 + Ed25519 Signature)
  └── public-key.pem    (Verification public key when generated for isolated drills/CI)
```

```mermaid
flowchart LR
    DB[("Neon AuditLog<br/>SELECT via hims_audit_reader")] -->|"ORDER BY createdAt ASC, id ASC"| Canon["Canonical JSON Serialization<br/>Sorted keys · Explicit nulls · ISO-8601 UTC ms"]
    Canon --> Chain["SHA-256 Record Chain<br/>H('HIMSS-AUDIT-RECORD-v1|' + seq + '|' + payload + '|' + prevHash)"]
    Chain -->|"records.jsonl + recordsSha256"| Manifest["Integrity Manifest<br/>first/last anchors + metadata"]
    Key["External Private Key<br/>(Ed25519 / HMAC outside Neon)"] -->|"Sign manifestSha256"| Signed["manifest.json"]
    Signed & JSONL["records.jsonl"] -->|"Zero DB Access"| Offline["npm run audit:verify<br/>Validates order, chain, digests, signature & checkpoint"]
```

---

## 3. Cryptographic & Serialization Guarantees

1. **Deterministic Canonical Serialization (`canonicalizeJson`):**
   - Keys sorted lexicographically at every depth across `details` JSON blobs.
   - Explicit `null` preservation for nullable fields (`actorUserId: row.actorUserId ?? null`), stripping `undefined`, normalizing `-0 -> 0`, and rejecting non-finite numbers (`NaN`, `Infinity`).
   - Timestamps normalized unconditionally to UTC ISO-8601 millisecond precision (`createdAt.toISOString()`).
2. **Deterministic Total Order (`createdAt ASC, id ASC`):**
   - Eliminates ties when multiple CUIDs commit within the same millisecond (`TIMESTAMP(3)`).
   - Verifier enforces strict monotonic `(createdAt, id)` ordering across exported lines, catching silent row swaps even between identical-timestamp records.
3. **Per-Record Hash Chaining:**
   - Fresh chain starts from `0{64}` (`AUDIT_GENESIS_PREV_HASH`), or incremental exports chain continuously from `previousManifest.integrity.lastRecordHash` and `lastSeq + 1`.
   - `recordHash = SHA-256("HIMSS-AUDIT-RECORD-v1|" + seq + "|" + canonicalPayload + "|" + prevHash)`.
4. **Independent Signature & Checkpoint Verification:**
   - Signs `manifestSha256` outside Neon using `Ed25519` (`AUDIT_SIGNING_PRIVATE_KEY_PEM`) or `HMAC-SHA256` (`AUDIT_EXPORT_HMAC_KEY`).
   - Offline verifier [`verifyAuditExportBundle`](../../src/lib/audit-export.ts) requires **zero PostgreSQL dependencies or connectivity**, and rejects unsigned manifests by default.
   - Passing `--checkpoint` asserts continuity (`chainStartAnchor` or `firstRecordId`/`firstRecordHash`) against externally retained prior checkpoints.

5. **UI-Downloaded Runtime Snapshots (`hash-chain-only` vs. `--allow-unsigned`):**
   - Because runtime Next.js connections use `hims_app` without storing long-term Ed25519 private keys inside application env vars, bundles downloaded from `/audit-logs` (`GET /api/audit-logs/export`) default to `"unsigned"` (`level: "hash-chain-only"`).
   - `npm run audit:verify` **rejects unsigned bundles by default** (`UNSIGNED_REJECTED`) so tampering or accidental stripped signatures fail closed.
   - To verify a UI-downloaded bundle locally, pass `--allow-unsigned` explicitly (also baked into `manifest.metadata.verificationCommand`):
     ```bash
     npm run audit:verify -- --dir ./audit-export-<id> --allow-unsigned
     ```
   - Multi-page paginated exports chain across pages via `chainStartAnchor === previous.lastRecordHash` and must be verified together with `verifyPageSet(pages)` (an isolated page `2+` fails standalone `verifyAuditExportBundle` without a predecessor checkpoint).

---

## 4. Tamper Detection Coverage

| Attack Vector | Detected Failure Code(s) | Verified By |
| :--- | :--- | :--- |
| Modify `action`, `details`, `actorUserId`, or timestamp in any line | `RECORDS_DIGEST_MISMATCH`, `RECORD_HASH_MISMATCH`, downstream `CHAIN_BREAK` | [`audit-export.test.ts`](../../tests/unit/audit-export.test.ts) |
| Delete a middle or trailing record | `RECORD_COUNT_MISMATCH`, `SEQ_GAP`, `CHAIN_BREAK` / `TAIL_MISMATCH` | [`audit-export.test.ts`](../../tests/unit/audit-export.test.ts) |
| Insert a forged record | `RECORD_COUNT_MISMATCH`, `SEQ_GAP` / `CHAIN_BREAK` | [`audit-export.test.ts`](../../tests/unit/audit-export.test.ts) |
| Reorder adjacent records (even matching timestamps) | `SORT_ORDER_VIOLATION`, `SEQ_GAP`, `CHAIN_BREAK` | [`audit-export.test.ts`](../../tests/unit/audit-export.test.ts) |
| Recompute entire SHA-256 chain from scratch without signing key | `SIGNATURE_INVALID` (`Ed25519` / `HMAC`) | [`audit-export.test.ts`](../../tests/unit/audit-export.test.ts) |
| Truncate / replace history cleanly when checkpoint exists | `CHECKPOINT_ANCHOR_MISMATCH` | [`audit-export.test.ts`](../../tests/unit/audit-export.test.ts) & [`audit-export.pg.test.ts`](../../tests/pg/audit-export.pg.test.ts) |

---

## 5. Honest Operational Boundaries

- An `Ed25519` key stored cleanly on CI/external workstation detects any Neon DB owner rewrite, **provided** exported bundles (`records.jsonl`, `manifest.json`) and public/checkpoint anchors are retained in external WORM/immutable object storage or CI artifacts outside the attacker's Neon session.
- If an attacker compromises **both** the Neon `neondb_owner` role **and** the external signing private key **and** overwrites previous off-site checkpoint archives, cryptographic verification cannot detect a full coordinated rewrite. Production deployments should store manifests + archives in S3 Object Lock / Cloudflare R2 WORM buckets or KMS-backed signing keys.
