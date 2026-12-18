import { describe, expect, it } from "vitest";
import {
  AUDIT_GENESIS_PREV_HASH,
  buildAuditExportBundle,
  canonicalizeJson,
  computeAuditRecordHash,
  computeDbAuditRecordHash,
  generateEd25519AuditKeypair,
  serializeCanonicalAuditPayload,
  verifyAuditExportBundle,
  verifyDbAuditChain,
  verifyPageSet,
  type AuditRecordInput,
} from "@/lib/audit-export";

function sampleRecords(): AuditRecordInput[] {
  return [
    {
      id: "aud_02",
      actorUserId: "user_admin_1",
      action: "USER_CREATED",
      entityType: "User",
      entityId: "user_doc_1",
      details: { b: 2, a: 1, nested: { z: true, y: null } },
      createdAt: new Date("2026-12-17T06:00:00.125Z"),
    },
    {
      id: "aud_01",
      actorUserId: null, // tests explicit null handling & identical timestamp tie-breaker id ordering
      action: "LOGIN_FAILED",
      entityType: "User",
      entityId: "unknown@hims.demo",
      details: { attempts: 1, ipMasked: true },
      createdAt: new Date("2026-12-17T06:00:00.125Z"),
    },
    {
      id: "aud_03",
      actorUserId: "user_rec_1",
      action: "PAYMENT_RECORDED",
      entityType: "Bill",
      entityId: "bill_1",
      details: { amountPaise: 50000, mode: "UPI", idempotencyKey: "pay_001" },
      createdAt: new Date("2026-12-17T06:01:10.500Z"),
    },
  ];
}

describe("Milestone 03 — Tamper-Evident SHA-256 Hash-Chained Audit Exports", () => {
  it("serializes JSON deterministically across key orderings, explicit nulls, and identical timestamps", () => {
    const a = canonicalizeJson({ b: 2, a: 1, x: undefined, n: null, nested: { z: "k", a: 0 } });
    const b = canonicalizeJson({ nested: { a: -0, z: "k" }, n: null, a: 1, b: 2 });
    expect(a).toBe(b);
    expect(a).toBe('{"a":1,"b":2,"n":null,"nested":{"a":0,"z":"k"}}');

    const kp = generateEd25519AuditKeypair();
    const bundle = buildAuditExportBundle(sampleRecords(), {
      exportId: "exp_order_1",
      signing: { mode: "ed25519", privateKeyPem: kp.privateKeyPem, publicKeyPem: kp.publicKeyPem },
    });

    // Total order must place aud_01 before aud_02 on identical createdAt, followed by aud_03
    expect(bundle.records.map((r) => r.id)).toEqual(["aud_01", "aud_02", "aud_03"]);
    expect(bundle.records[0].actorUserId).toBeNull();
    expect(bundle.records[0].prevHash).toBe(AUDIT_GENESIS_PREV_HASH);
    expect(bundle.records[1].prevHash).toBe(bundle.records[0].recordHash);
    expect(bundle.records[2].prevHash).toBe(bundle.records[1].recordHash);
  });

  it("verifies signed Ed25519 and HMAC-SHA256 export bundles completely offline and rejects unsigned bundles by default", () => {
    const kp = generateEd25519AuditKeypair();
    const bundle = buildAuditExportBundle(sampleRecords(), {
      exportId: "exp_valid_1",
      signing: { mode: "ed25519", privateKeyPem: kp.privateKeyPem, publicKeyPem: kp.publicKeyPem },
    });

    const verified = verifyAuditExportBundle({
      jsonlContent: bundle.jsonlContent,
      manifest: bundle.manifest,
      publicKeyPem: kp.publicKeyPem,
    });
    expect(verified.valid).toBe(true);
    expect(verified.level).toBe("signed");
    expect(verified.errors).toEqual([]);
    expect(verified.verifiedRecords).toBe(3);

    const unsignedSeqBundle = buildAuditExportBundle(sampleRecords(), {
      exportId: "exp_unsigned_1",
      ordering: "seq ASC",
      signing: { mode: "unsigned" },
    });
    expect(unsignedSeqBundle.manifest.metadata.ordering).toBe("seq ASC");
    const unsignedAllowed = verifyAuditExportBundle({
      jsonlContent: unsignedSeqBundle.jsonlContent,
      manifest: unsignedSeqBundle.manifest,
      allowUnsigned: true,
    });
    expect(unsignedAllowed.valid).toBe(true);
    expect(unsignedAllowed.level).toBe("hash-chain-only");

    const requireSigRejected = verifyAuditExportBundle({
      jsonlContent: unsignedSeqBundle.jsonlContent,
      manifest: unsignedSeqBundle.manifest,
      allowUnsigned: true,
      requireSignature: true,
    });
    expect(requireSigRejected.valid).toBe(false);
    expect(requireSigRejected.level).toBe("hash-chain-only");
    expect(requireSigRejected.errors.join(" ")).toContain("UNSIGNED_REJECTED");

    // Wrong verification key fails cleanly
    const otherKp = generateEd25519AuditKeypair();
    const wrongKeyResult = verifyAuditExportBundle({
      jsonlContent: bundle.jsonlContent,
      manifest: bundle.manifest,
      publicKeyPem: otherKp.publicKeyPem,
    });
    expect(wrongKeyResult.valid).toBe(false);
    expect(wrongKeyResult.errors.join(" ")).toContain("SIGNATURE_INVALID");

    // HMAC-SHA256 mode works identically offline
    const hmacSecret = "super-secret-external-hmac-key-32chars";
    const hmacBundle = buildAuditExportBundle(sampleRecords(), {
      exportId: "exp_hmac_1",
      signing: { mode: "hmac-sha256", secret: hmacSecret },
    });
    expect(
      verifyAuditExportBundle({
        jsonlContent: hmacBundle.jsonlContent,
        manifest: hmacBundle.manifest,
        hmacSecret,
      }).valid
    ).toBe(true);

    // Unsigned manifest rejected unless allowUnsigned: true
    const unsignedBundle = buildAuditExportBundle(sampleRecords(), {
      exportId: "exp_unsigned_1",
      signing: { mode: "unsigned" },
    });
    expect(
      verifyAuditExportBundle({
        jsonlContent: unsignedBundle.jsonlContent,
        manifest: unsignedBundle.manifest,
      }).errors.join(" ")
    ).toContain("UNSIGNED_REJECTED");
  });

  it("detects record modification, null/timestamp tampering, deletion, insertion, and reordering", () => {
    const kp = generateEd25519AuditKeypair();
    const bundle = buildAuditExportBundle(sampleRecords(), {
      exportId: "exp_tamper_1",
      signing: { mode: "ed25519", privateKeyPem: kp.privateKeyPem, publicKeyPem: kp.publicKeyPem },
    });

    const lines = bundle.jsonlContent.trim().split("\n");

    // 1. Modify details field inside line 2
    const r2 = JSON.parse(lines[1]);
    r2.details.nested.z = false;
    const modJsonl = [lines[0], canonicalizeJson(r2), lines[2]].join("\n") + "\n";
    const modRes = verifyAuditExportBundle({
      jsonlContent: modJsonl,
      manifest: bundle.manifest,
      publicKeyPem: kp.publicKeyPem,
    });
    expect(modRes.valid).toBe(false);
    expect(modRes.errors.join(" ")).toContain("RECORD_HASH_MISMATCH");

    // 2. Tamper actorUserId null -> user string on line 1
    const r1 = JSON.parse(lines[0]);
    r1.actorUserId = "spoofed_actor";
    const nullTamperJsonl = [canonicalizeJson(r1), lines[1], lines[2]].join("\n") + "\n";
    const nullRes = verifyAuditExportBundle({
      jsonlContent: nullTamperJsonl,
      manifest: bundle.manifest,
      publicKeyPem: kp.publicKeyPem,
    });
    expect(nullRes.valid).toBe(false);
    expect(nullRes.errors.join(" ")).toContain("RECORD_HASH_MISMATCH");

    // 3. Delete middle record (lines[1])
    const deletedJsonl = [lines[0], lines[2]].join("\n") + "\n";
    const delRes = verifyAuditExportBundle({
      jsonlContent: deletedJsonl,
      manifest: bundle.manifest,
      publicKeyPem: kp.publicKeyPem,
    });
    expect(delRes.valid).toBe(false);
    expect(delRes.errors.join(" ")).toContain("RECORD_COUNT_MISMATCH");
    expect(delRes.errors.join(" ")).toContain("SEQ_GAP");
    expect(delRes.errors.join(" ")).toContain("CHAIN_BREAK");

    // 4. Insert forged record at tail
    const forgedPayload = serializeCanonicalAuditPayload({
      id: "aud_forged",
      actorUserId: null,
      action: "FORGED",
      entityType: "Bill",
      entityId: "b",
      details: {},
      createdAt: "2026-12-17T06:02:00.000Z",
    });
    const forgedHash = computeAuditRecordHash(3, forgedPayload, bundle.records[2].recordHash);
    const forgedLine = canonicalizeJson({
      seq: 3,
      id: "aud_forged",
      createdAt: "2026-12-17T06:02:00.000Z",
      actorUserId: null,
      action: "FORGED",
      entityType: "Bill",
      entityId: "b",
      details: {},
      prevHash: bundle.records[2].recordHash,
      recordHash: forgedHash,
    });
    const insertedRes = verifyAuditExportBundle({
      jsonlContent: bundle.jsonlContent + forgedLine + "\n",
      manifest: bundle.manifest,
      publicKeyPem: kp.publicKeyPem,
    });
    expect(insertedRes.valid).toBe(false);
    expect(insertedRes.errors.join(" ")).toContain("RECORD_COUNT_MISMATCH");
    expect(insertedRes.errors.join(" ")).toContain("TAIL_MISMATCH");

    // 5. Swap aud_01 and aud_02 (same timestamp, swapped id order)
    const swappedRes = verifyAuditExportBundle({
      jsonlContent: [lines[1], lines[0], lines[2]].join("\n") + "\n",
      manifest: bundle.manifest,
      publicKeyPem: kp.publicKeyPem,
    });
    expect(swappedRes.valid).toBe(false);
    expect(swappedRes.errors.join(" ")).toContain("SORT_ORDER_VIOLATION");
    expect(swappedRes.errors.join(" ")).toContain("CHAIN_BREAK");
  });

  it("defeats whole-chain rewrite attack via external Ed25519 signature and checkpoint anchor", () => {
    const legKp = generateEd25519AuditKeypair();
    const attackerKp = generateEd25519AuditKeypair();

    const original = buildAuditExportBundle(sampleRecords(), {
      exportId: "exp_legit",
      signing: { mode: "ed25519", privateKeyPem: legKp.privateKeyPem, publicKeyPem: legKp.publicKeyPem },
    });

    // Compromised DB owner alters history & recomputes valid SHA-256 chain signed by attacker key
    const tamperedRows = sampleRecords().slice(0, 2);
    const attackerRebuilt = buildAuditExportBundle(tamperedRows, {
      exportId: "exp_legit",
      signing: { mode: "ed25519", privateKeyPem: attackerKp.privateKeyPem, publicKeyPem: attackerKp.publicKeyPem },
    });

    // Verified against trusted public key stored outside Neon -> SIGNATURE_INVALID!
    const verifyVsTrustedKey = verifyAuditExportBundle({
      jsonlContent: attackerRebuilt.jsonlContent,
      manifest: attackerRebuilt.manifest,
      publicKeyPem: legKp.publicKeyPem,
    });
    expect(verifyVsTrustedKey.valid).toBe(false);
    expect(verifyVsTrustedKey.errors.join(" ")).toContain("SIGNATURE_INVALID");

    // Even incremental checkpoints enforce continuous chainStartAnchor
    const batch2 = buildAuditExportBundle(
      [
        {
          id: "aud_04",
          actorUserId: "user_admin_1",
          action: "DISCHARGE_COMPLETED",
          entityType: "Discharge",
          entityId: "dis_1",
          details: { clean: true },
          createdAt: "2026-12-17T06:05:00.000Z",
        },
      ],
      {
        exportId: "exp_batch_2",
        chainStartAnchor: original.manifest.integrity.lastRecordHash!,
        startSeq: 3,
        signing: { mode: "ed25519", privateKeyPem: legKp.privateKeyPem, publicKeyPem: legKp.publicKeyPem },
      }
    );

    const checkpointBad = verifyAuditExportBundle({
      jsonlContent: batch2.jsonlContent,
      manifest: batch2.manifest,
      publicKeyPem: legKp.publicKeyPem,
      checkpoint: {
        expectedPrevHashBeforeFirst: "f".repeat(64),
      },
    });
    expect(checkpointBad.valid).toBe(false);
    expect(checkpointBad.errors.join(" ")).toContain("CHECKPOINT_ANCHOR_MISMATCH");

    // R1: standalone non-genesis page without checkpoint fails closed, while verifyPageSet passes
    const isolatedPage2 = verifyAuditExportBundle({
      jsonlContent: batch2.jsonlContent,
      manifest: batch2.manifest,
      publicKeyPem: legKp.publicKeyPem,
    });
    expect(isolatedPage2.valid).toBe(false);
    expect(isolatedPage2.errors.join(" ")).toContain("NON_GENESIS_PAGE_UNVERIFIED");

    expect(
      verifyPageSet([original, batch2], {
        publicKeyPem: legKp.publicKeyPem,
        requireSignature: true,
      })
    ).toEqual({ ok: true, brokenAtPage: null, errors: [] });
  });

  it("R1 & R5: rejects purged rows across multi-page exports and emits verificationCommand metadata", () => {
    const recs = sampleRecords().map((r, i) => ({ ...r, dbSeq: BigInt(i + 1) }));
    const p1 = buildAuditExportBundle(recs.slice(0, 2), {
      exportId: "exp_r1_1",
      ordering: "seq ASC",
      startSeq: 0,
      nextExpectedDbSeq: "3",
      totalRecords: 3,
      totalRecordsExact: true,
      signing: { mode: "unsigned" },
    });
    expect(p1.manifest.metadata.verificationCommand).toContain("--allow-unsigned");

    // Clean continuation page 2
    const p2Valid = buildAuditExportBundle(recs.slice(2), {
      exportId: "exp_r1_2",
      ordering: "seq ASC",
      startSeq: 2,
      chainStartAnchor: p1.manifest.integrity.lastRecordHash!,
      predecessorLastRecordHash: p1.manifest.integrity.lastRecordHash!,
      totalRecords: 3,
      totalRecordsExact: true,
      signing: { mode: "unsigned" },
    });
    expect(
      verifyPageSet(
        [
          { ...p1, hasMore: true, totalRecords: 3 },
          { ...p2Valid, hasMore: false, totalRecords: 3 },
        ],
        { requireContiguousDbSeq: true }
      )
    ).toEqual({ ok: true, brokenAtPage: null, errors: [] });

    // Standalone page 2 alone must fail verification (NON_GENESIS_PAGE_UNVERIFIED)
    expect(
      verifyAuditExportBundle({
        jsonlContent: p2Valid.jsonlContent,
        manifest: p2Valid.manifest,
        allowUnsigned: true,
      }).valid
    ).toBe(false);

    // Purged row simulation: row dbSeq=3 deleted before p2 -> dbSeq=4 breaks page set
    const p2Purged = buildAuditExportBundle(
      [
        {
          id: "aud_04",
          dbSeq: BigInt(4),
          actorUserId: "user_admin_1",
          action: "POST_PURGE",
          entityType: "Patient",
          entityId: "p_4",
          details: {},
          createdAt: "2026-12-17T06:05:00.000Z",
        },
      ],
      {
        exportId: "exp_r1_purged",
        ordering: "seq ASC",
        startSeq: 2,
        chainStartAnchor: p1.manifest.integrity.lastRecordHash!,
        predecessorLastRecordHash: p1.manifest.integrity.lastRecordHash!,
        totalRecords: 3,
        totalRecordsExact: false,
        signing: { mode: "unsigned" },
      }
    );
    const purgedCheck = verifyPageSet([
      { ...p1, hasMore: true, totalRecords: 3 },
      { ...p2Purged, hasMore: false, totalRecords: 3 },
    ]);
    expect(purgedCheck.ok).toBe(false);
    expect(purgedCheck.brokenAtPage).toBe(1);
  });

  it("verifies database ledger record hashes and detects row tampering or prevHash breaks", () => {
    const r1Base: AuditRecordInput = {
      id: "db_aud_1",
      dbSeq: BigInt(101),
      actorUserId: null,
      action: "LOGIN_FAILED",
      entityType: "User",
      entityId: "u_1",
      details: { b: 2, aa: 1, nested: { z: true, a: -0 } },
      createdAt: "2026-12-18T12:00:00.123Z",
    };
    const r1Hash = computeDbAuditRecordHash(r1Base, AUDIT_GENESIS_PREV_HASH);

    const r2Base: AuditRecordInput = {
      id: "db_aud_2",
      dbSeq: BigInt(102),
      actorUserId: "u_adm",
      action: "PAYMENT_REFUNDED",
      entityType: "Bill",
      entityId: "bill_1",
      details: { amountPaise: 5000, reason: "Cancelled test" },
      createdAt: "2026-12-18T12:00:01.456Z",
    };
    const r2Hash = computeDbAuditRecordHash(r2Base, r1Hash);

    const rows = [
      { ...r1Base, dbSeq: BigInt(101), dbPrevHash: AUDIT_GENESIS_PREV_HASH, dbRecordHash: r1Hash },
      { ...r2Base, dbSeq: BigInt(102), dbPrevHash: r1Hash, dbRecordHash: r2Hash },
    ];
    expect(verifyDbAuditChain(rows, { expectedInitialPrevHash: AUDIT_GENESIS_PREV_HASH })).toEqual({
      ok: true,
      verifiedCount: 2,
      errors: [],
    });

    const tampered = [
      rows[0],
      { ...rows[1], action: "PAYMENT_TAMPERED" },
    ];
    const tamperedResult = verifyDbAuditChain(tampered);
    expect(tamperedResult.ok).toBe(false);
    expect(tamperedResult.errors[0]).toContain("DB_HASH_MISMATCH");
  });
});
