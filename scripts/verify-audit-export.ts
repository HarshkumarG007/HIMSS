/**
 * Offline, database-free streaming verifier for tamper-evident HIMSS AuditLog export bundles.
 * Uses constant O(1) memory per JSONL line (E-M04) so multi-GB archives verify without heap spikes.
 * Never connects to PostgreSQL or requires DB credentials.
 *
 * Usage:
 *   npm run audit:verify -- --dir ./audit-exports/latest --public-key ./audit-exports/latest/public-key.pem
 */
import { createHash, createHmac, timingSafeEqual, verify } from "node:crypto";
import { createReadStream, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import {
  AUDIT_EXPORT_SCHEMA_VERSION_V2,
  AUDIT_GENESIS_PREV_HASH,
  computeAuditRecordHash,
  computeManifestCoreDigest,
  serializeCanonicalAuditPayload,
  type AuditCheckpointExpectation,
  type AuditExportManifest,
  type AuditHashVersion,
  type SerializedAuditExportRecord,
} from "../src/lib/audit-export";

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return undefined;
}

function hasFlag(flag: string): boolean {
  return process.argv.includes(flag);
}

/**
 * Streams a JSONL file byte-for-byte, simultaneously hashing exact raw bytes for `recordsSha256`
 * and validating every non-empty line in O(1) memory.
 */
async function verifyJsonlStream(
  jsonlPath: string,
  manifest: AuditExportManifest,
  errors: string[]
): Promise<{
  recordsSha256: string;
  verifiedCount: number;
  firstRecordId: string | null;
  lastRecordId: string | null;
  firstRecordHash: string | null;
  lastRecordHash: string | null;
}> {
  const hasher = createHash("sha256");
  let expectedPrevHash = manifest.metadata.chainStartAnchor;
  let expectedNextSeq: number | null = manifest.integrity.firstSeq;
  let prevTimestampIso: string | null = null;
  let prevRecordId: string | null = null;
  let firstRecordId: string | null = null;
  let lastRecordId: string | null = null;
  let firstRecordHash: string | null = null;
  let lastRecordHash: string | null = null;
  let verifiedCount = 0;
  let nonEmptyLineCount = 0;
  let lineBuffer = "";

  const manifestVersion: AuditHashVersion =
    manifest.metadata.schemaVersion === AUDIT_EXPORT_SCHEMA_VERSION_V2 ||
    manifest.metadata.hashVersion === 2
      ? 2
      : 1;

  const processLine = (rawLine: string) => {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line.length === 0) return;

    const lineIdx = nonEmptyLineCount;
    nonEmptyLineCount += 1;

    if (expectedNextSeq === null && lineIdx === 0) {
      expectedNextSeq = 0;
    }

    let parsed: SerializedAuditExportRecord;
    try {
      parsed = JSON.parse(line) as SerializedAuditExportRecord;
    } catch {
      errors.push(`MALFORMED_JSONL: line ${lineIdx + 1} is not valid JSON`);
      return;
    }

    if (
      typeof parsed.seq !== "number" ||
      typeof parsed.id !== "string" ||
      typeof parsed.createdAt !== "string" ||
      typeof parsed.action !== "string" ||
      typeof parsed.entityType !== "string" ||
      typeof parsed.entityId !== "string" ||
      typeof parsed.prevHash !== "string" ||
      typeof parsed.recordHash !== "string"
    ) {
      errors.push(`MALFORMED_JSONL: line ${lineIdx + 1} is missing required audit fields`);
      return;
    }

    if (expectedNextSeq !== null && parsed.seq !== expectedNextSeq) {
      errors.push(
        `SEQ_GAP: line ${lineIdx + 1} has seq=${parsed.seq}, expected ${expectedNextSeq}`
      );
    }
    expectedNextSeq = parsed.seq + 1;

    if (
      manifest.metadata.ordering !== "seq ASC" &&
      prevTimestampIso !== null &&
      prevRecordId !== null
    ) {
      const outOfOrder =
        parsed.createdAt < prevTimestampIso ||
        (parsed.createdAt === prevTimestampIso && parsed.id <= prevRecordId);
      if (outOfOrder) {
        errors.push(
          `SORT_ORDER_VIOLATION: record '${parsed.id}' (${parsed.createdAt}) violates monotonic order after '${prevRecordId}' (${prevTimestampIso})`
        );
      }
    }
    prevTimestampIso = parsed.createdAt;
    prevRecordId = parsed.id;

    if (parsed.prevHash !== expectedPrevHash) {
      errors.push(
        `CHAIN_BREAK: record '${parsed.id}' prevHash='${parsed.prevHash}' != expected '${expectedPrevHash}'`
      );
    }

    const rowVersion: AuditHashVersion =
      parsed.hashVersion === 2 ? 2 : parsed.hashVersion === 1 ? 1 : manifestVersion;

    if (manifestVersion === 2 && rowVersion !== 2) {
      errors.push(
        `HASH_VERSION_MISMATCH: record '${parsed.id}' uses v${rowVersion} inside v2 manifest`
      );
      return;
    }

    let canonicalPayload: string;
    try {
      canonicalPayload = serializeCanonicalAuditPayload(
        {
          id: parsed.id,
          organizationId: parsed.organizationId ?? null,
          facilityId: parsed.facilityId ?? null,
          hashVersion: rowVersion,
          createdAt: parsed.createdAt,
          actorUserId: parsed.actorUserId ?? null,
          action: parsed.action,
          entityType: parsed.entityType,
          entityId: parsed.entityId,
          details: parsed.details ?? null,
        },
        rowVersion
      );
    } catch (err) {
      errors.push(
        `CANONICAL_ERROR: record '${parsed.id}' invalid (${err instanceof Error ? err.message : "unknown"})`
      );
      return;
    }

    const expectedRecordHash = computeAuditRecordHash(
      parsed.seq,
      canonicalPayload,
      parsed.prevHash,
      rowVersion
    );
    if (parsed.recordHash !== expectedRecordHash) {
      errors.push(
        `RECORD_HASH_MISMATCH: record '${parsed.id}' hash tampered (got ${parsed.recordHash}, expected ${expectedRecordHash})`
      );
    } else {
      verifiedCount += 1;
    }

    if (lineIdx === 0) {
      firstRecordId = parsed.id;
      firstRecordHash = parsed.recordHash;
    }
    lastRecordId = parsed.id;
    lastRecordHash = parsed.recordHash;
    expectedPrevHash = parsed.recordHash;
  };

  await new Promise<void>((resolve, reject) => {
    const decoder = new StringDecoder("utf8");
    const stream = createReadStream(jsonlPath);
    stream.on("data", (chunk: Buffer | string) => {
      const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
      hasher.update(buf);
      lineBuffer += decoder.write(buf);
      let newlineIdx = lineBuffer.indexOf("\n");
      while (newlineIdx !== -1) {
        processLine(lineBuffer.slice(0, newlineIdx));
        lineBuffer = lineBuffer.slice(newlineIdx + 1);
        newlineIdx = lineBuffer.indexOf("\n");
      }
    });
    stream.on("end", () => {
      lineBuffer += decoder.end();
      if (lineBuffer.length > 0) {
        processLine(lineBuffer);
        lineBuffer = "";
      }
      resolve();
    });
    stream.on("error", reject);
  });

  const recordsSha256 = hasher.digest("hex");
  if (recordsSha256 !== manifest.integrity.recordsSha256) {
    errors.unshift(
      `RECORDS_DIGEST_MISMATCH: expected ${manifest.integrity.recordsSha256}, computed ${recordsSha256}`
    );
  }
  if (nonEmptyLineCount !== manifest.metadata.recordCount) {
    errors.push(
      `RECORD_COUNT_MISMATCH: manifest expects ${manifest.metadata.recordCount}, JSONL has ${nonEmptyLineCount}`
    );
  }

  return {
    recordsSha256,
    verifiedCount,
    firstRecordId,
    lastRecordId,
    firstRecordHash,
    lastRecordHash,
  };
}

async function main() {
  const dir = getArg("--dir");
  const jsonlPath = path.resolve(
    process.cwd(),
    getArg("--records") || (dir ? path.join(dir, "records.jsonl") : "records.jsonl")
  );
  const manifestPath = path.resolve(
    process.cwd(),
    getArg("--manifest") || (dir ? path.join(dir, "manifest.json") : "manifest.json")
  );
  const explicitPubKeyArg = getArg("--public-key");
  const defaultDirPubKey = dir ? path.join(dir, "public-key.pem") : undefined;
  const resolvedExplicitPubKey = explicitPubKeyArg
    ? path.resolve(process.cwd(), explicitPubKeyArg)
    : undefined;
  const resolvedDefaultPubKey =
    defaultDirPubKey && existsSync(path.resolve(process.cwd(), defaultDirPubKey))
      ? path.resolve(process.cwd(), defaultDirPubKey)
      : undefined;
  const checkpointPath = getArg("--checkpoint");
  const prevManifestPath = getArg("--prev-manifest");

  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as AuditExportManifest;

  const requireSig = hasFlag("--require-signature");
  const allowUnsigned = hasFlag("--allow-unsigned");
  const publicKeyPem =
    process.env.AUDIT_SIGNING_PUBLIC_KEY_PEM ||
    (resolvedExplicitPubKey
      ? readFileSync(resolvedExplicitPubKey, "utf8")
      : !requireSig && resolvedDefaultPubKey
        ? readFileSync(resolvedDefaultPubKey, "utf8")
        : undefined);
  const hmacSecret = process.env.AUDIT_EXPORT_HMAC_KEY?.trim();

  let checkpoint: AuditCheckpointExpectation | undefined;
  if (checkpointPath) {
    checkpoint = JSON.parse(
      readFileSync(path.resolve(process.cwd(), checkpointPath), "utf8")
    ) as AuditCheckpointExpectation;
  } else if (prevManifestPath) {
    const prevManifest = JSON.parse(
      readFileSync(path.resolve(process.cwd(), prevManifestPath), "utf8")
    ) as AuditExportManifest;
    const priorLastHash = prevManifest.integrity?.lastRecordHash ?? null;
    if (!priorLastHash && prevManifest.metadata?.chainStartAnchor !== AUDIT_GENESIS_PREV_HASH) {
      console.error(
        `AUDIT VERIFY FAILED:\n  - INVALID_PREV_MANIFEST: empty continuation manifest has non-genesis chainStartAnchor '${prevManifest.metadata?.chainStartAnchor ?? "missing"}'`
      );
      process.exit(1);
    }
    checkpoint = {
      expectedPrevHashBeforeFirst: priorLastHash ?? AUDIT_GENESIS_PREV_HASH,
    };
  }

  const errors: string[] = [];
  if (manifest.metadata.chainStartAnchor !== AUDIT_GENESIS_PREV_HASH && !checkpoint) {
    errors.push(
      `NON_GENESIS_PAGE_UNVERIFIED: chainStartAnchor '${manifest.metadata.chainStartAnchor}' requires a predecessor checkpoint or verifyPageSet()`
    );
  }

  const streamRes = await verifyJsonlStream(jsonlPath, manifest, errors);

  if (streamRes.firstRecordId !== manifest.integrity.firstRecordId) {
    errors.push(
      `HEAD_MISMATCH: firstRecordId '${streamRes.firstRecordId}' != manifest '${manifest.integrity.firstRecordId}'`
    );
  }
  if (streamRes.lastRecordId !== manifest.integrity.lastRecordId) {
    errors.push(
      `TAIL_MISMATCH: lastRecordId '${streamRes.lastRecordId}' != manifest '${manifest.integrity.lastRecordId}'`
    );
  }
  if (streamRes.firstRecordHash !== manifest.integrity.firstRecordHash) {
    errors.push(
      `HEAD_HASH_MISMATCH: firstRecordHash '${streamRes.firstRecordHash}' != manifest '${manifest.integrity.firstRecordHash}'`
    );
  }
  if (streamRes.lastRecordHash !== manifest.integrity.lastRecordHash) {
    errors.push(
      `TAIL_HASH_MISMATCH: lastRecordHash '${streamRes.lastRecordHash}' != manifest '${manifest.integrity.lastRecordHash}'`
    );
  }

  const { manifestSha256, ...integrityWithoutDigest } = manifest.integrity;
  const computedManifestSha = computeManifestCoreDigest(
    manifest.metadata,
    integrityWithoutDigest
  );
  if (computedManifestSha !== manifestSha256) {
    errors.push(
      `MANIFEST_DIGEST_MISMATCH: manifestSha256 '${manifestSha256}' != computed '${computedManifestSha}'`
    );
  }

  const digestBuffer = Buffer.from(manifestSha256, "utf8");
  const sig = manifest.signature;
  if (sig.algorithm === "ed25519") {
    if (!publicKeyPem) {
      errors.push("MISSING_PUBLIC_KEY: Ed25519 signed manifest requires publicKeyPem verification");
    } else if (!sig.value) {
      errors.push("SIGNATURE_INVALID: Missing Ed25519 signature value");
    } else {
      let sigValid = false;
      try {
        sigValid = verify(
          null,
          digestBuffer,
          publicKeyPem,
          Buffer.from(sig.value, "base64")
        );
      } catch {
        sigValid = false;
      }
      if (!sigValid) {
        errors.push("SIGNATURE_INVALID: Ed25519 manifest signature verification failed");
      }
    }
  } else if (sig.algorithm === "hmac-sha256") {
    if (!hmacSecret) {
      errors.push("MISSING_HMAC_KEY: HMAC-SHA256 signed manifest requires hmacSecret verification");
    } else if (!sig.value) {
      errors.push("SIGNATURE_INVALID: Missing HMAC signature value");
    } else {
      const expectedMac = createHmac("sha256", hmacSecret)
        .update(digestBuffer)
        .digest("hex");
      const a = Buffer.from(sig.value, "utf8");
      const b = Buffer.from(expectedMac, "utf8");
      if (a.length !== b.length || !expectedMac || !timingSafeEqualSafe(a, b)) {
        errors.push("SIGNATURE_INVALID: HMAC-SHA256 manifest signature verification failed");
      }
    }
  } else if (requireSig || !allowUnsigned) {
    errors.push(
      requireSig
        ? "UNSIGNED_REJECTED: Signed export manifest required (--require-signature)"
        : "UNSIGNED_REJECTED: Unsigned export manifest rejected (provide signed export)"
    );
  }

  const level: "signed" | "hash-chain-only" =
    sig.algorithm === "ed25519" || sig.algorithm === "hmac-sha256"
      ? "signed"
      : "hash-chain-only";

  if (checkpoint) {
    if (
      checkpoint.expectedPrevHashBeforeFirst !== undefined &&
      manifest.metadata.chainStartAnchor !== checkpoint.expectedPrevHashBeforeFirst
    ) {
      errors.push(
        `CHECKPOINT_ANCHOR_MISMATCH: chainStartAnchor '${manifest.metadata.chainStartAnchor}' != expected checkpoint '${checkpoint.expectedPrevHashBeforeFirst}'`
      );
    }
    if (
      checkpoint.expectedFirstRecordId !== undefined &&
      streamRes.firstRecordId !== checkpoint.expectedFirstRecordId
    ) {
      errors.push(
        `CHECKPOINT_ANCHOR_MISMATCH: firstRecordId '${streamRes.firstRecordId}' != expected '${checkpoint.expectedFirstRecordId}'`
      );
    }
    if (
      checkpoint.expectedFirstRecordHash !== undefined &&
      streamRes.firstRecordHash !== checkpoint.expectedFirstRecordHash
    ) {
      errors.push(
        `CHECKPOINT_ANCHOR_MISMATCH: firstRecordHash '${streamRes.firstRecordHash}' != expected '${checkpoint.expectedFirstRecordHash}'`
      );
    }
  }

  if (errors.length > 0) {
    console.error("AUDIT VERIFY FAILED:");
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log(
    `AUDIT VERIFY OK: exportId=${manifest.metadata.exportId} level=${level} verifiedRecords=${streamRes.verifiedCount} firstHash=${streamRes.firstRecordHash ?? "empty"} lastHash=${streamRes.lastRecordHash ?? "empty"} recordsSha256=${streamRes.recordsSha256}`
  );
}

function timingSafeEqualSafe(a: Buffer, b: Buffer): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

main().catch((err) => {
  console.error(
    `AUDIT VERIFY FAILED:\n  - STREAM_ERROR: ${err instanceof Error ? err.message : "unknown"}`
  );
  process.exit(1);
});
