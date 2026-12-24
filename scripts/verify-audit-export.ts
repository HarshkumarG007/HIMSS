/**
 * Offline, database-free streaming verifier for tamper-evident HIMSS AuditLog export bundles.
 * Uses constant O(1) memory per JSONL line (E-M04) with hard line-size limits (P2-4),
 * pre-stream manifest & signature verification (P2-6), explicit key trust (P2-5),
 * and fatal UTF-8 stream decoding (P2-7).
 * Never connects to PostgreSQL or requires DB credentials.
 *
 * Usage:
 *   npm run audit:verify -- --dir ./audit-exports/latest --public-key /trusted/public-key.pem --require-signature
 */
import { createHash, createHmac, timingSafeEqual, verify } from "node:crypto";
import { createReadStream, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  AUDIT_EXPORT_SCHEMA_VERSION,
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

const MAX_JSONL_LINE_CHARS = 16 * 1024 * 1024; // 16 MiB per-line OOM guard (P2-4)

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    const val = process.argv[idx + 1];
    if (val.startsWith("--")) {
      throw new Error(`Missing value for flag ${flag}`);
    }
    return val;
  }
  return undefined;
}

function hasFlag(flag: string): boolean {
  return process.argv.includes(flag);
}

function timingSafeEqualSafe(a: Buffer, b: Buffer): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function validateManifestStructure(raw: unknown, errors: string[]): raw is AuditExportManifest {
  if (!raw || typeof raw !== "object") {
    errors.push("MALFORMED_MANIFEST: manifest must be a JSON object");
    return false;
  }
  const m = raw as Record<string, unknown>;
  const meta = m.metadata as Record<string, unknown> | undefined;
  const integrity = m.integrity as Record<string, unknown> | undefined;
  const sig = m.signature as Record<string, unknown> | undefined;
  if (!meta || typeof meta !== "object" || !integrity || typeof integrity !== "object" || !sig || typeof sig !== "object") {
    errors.push("MALFORMED_MANIFEST: missing metadata, integrity, or signature object");
    return false;
  }
  if (
    meta.schemaVersion !== AUDIT_EXPORT_SCHEMA_VERSION &&
    meta.schemaVersion !== AUDIT_EXPORT_SCHEMA_VERSION_V2
  ) {
    errors.push(`UNSUPPORTED_SCHEMA_VERSION: '${String(meta.schemaVersion)}'`);
  }
  if (meta.hashVersion !== undefined && meta.hashVersion !== 1 && meta.hashVersion !== 2) {
    errors.push(`UNSUPPORTED_HASH_VERSION: '${String(meta.hashVersion)}'`);
  }
  if (typeof meta.chainStartAnchor !== "string" || typeof meta.recordCount !== "number" || !Number.isInteger(meta.recordCount) || meta.recordCount < 0) {
    errors.push("MALFORMED_MANIFEST: invalid chainStartAnchor or recordCount");
  }
  if (typeof integrity.recordsSha256 !== "string" || typeof integrity.manifestSha256 !== "string") {
    errors.push("MALFORMED_MANIFEST: missing recordsSha256 or manifestSha256");
  }
  if (typeof sig.algorithm !== "string") {
    errors.push("MALFORMED_MANIFEST: missing signature.algorithm");
  }
  return errors.length === 0;
}

/**
 * Streams a JSONL file byte-for-byte, simultaneously hashing exact raw bytes for `recordsSha256`
 * and validating every non-empty line in bounded O(1) memory.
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
  let prevTimestampMs: number | null = null;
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
      !Number.isInteger(parsed.seq) ||
      parsed.seq < 0 ||
      typeof parsed.id !== "string" ||
      typeof parsed.createdAt !== "string" ||
      typeof parsed.action !== "string" ||
      typeof parsed.entityType !== "string" ||
      typeof parsed.entityId !== "string" ||
      typeof parsed.prevHash !== "string" ||
      typeof parsed.recordHash !== "string"
    ) {
      errors.push(`MALFORMED_JSONL: line ${lineIdx + 1} is missing or has invalid required audit fields`);
      return;
    }

    const parsedTsMs = Date.parse(parsed.createdAt);
    if (Number.isNaN(parsedTsMs)) {
      errors.push(`MALFORMED_JSONL: line ${lineIdx + 1} has invalid createdAt timestamp`);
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
      prevTimestampMs !== null &&
      prevRecordId !== null
    ) {
      const outOfOrder =
        parsedTsMs < prevTimestampMs ||
        (parsedTsMs === prevTimestampMs && parsed.id <= prevRecordId);
      if (outOfOrder) {
        errors.push(
          `SORT_ORDER_VIOLATION: record '${parsed.id}' (${parsed.createdAt}) violates monotonic order after '${prevRecordId}'`
        );
      }
    }
    prevTimestampMs = parsedTsMs;
    prevRecordId = parsed.id;

    if (parsed.prevHash !== expectedPrevHash) {
      errors.push(
        `CHAIN_BREAK: record '${parsed.id}' prevHash='${parsed.prevHash}' != expected '${expectedPrevHash}'`
      );
    }

    let rowVersion: AuditHashVersion;
    if (parsed.hashVersion === undefined) {
      rowVersion = manifestVersion;
    } else if (parsed.hashVersion === 1 || parsed.hashVersion === 2) {
      rowVersion = parsed.hashVersion;
    } else {
      errors.push(
        `UNSUPPORTED_ROW_HASH_VERSION: record '${parsed.id}' has hashVersion='${String(parsed.hashVersion)}'`
      );
      return;
    }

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
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const stream = createReadStream(jsonlPath);
    let aborted = false;

    const failStream = (message: string) => {
      if (aborted) return;
      aborted = true;
      errors.push(message);
      stream.destroy();
      resolve();
    };

    stream.on("data", (chunk: Buffer | string) => {
      if (aborted) return;
      const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
      hasher.update(buf);

      let decoded: string;
      try {
        decoded = decoder.decode(buf, { stream: true });
      } catch {
        failStream("INVALID_UTF8: records.jsonl contains invalid UTF-8 byte sequence");
        return;
      }

      let cursor = 0;
      while (cursor < decoded.length) {
        const nl = decoded.indexOf("\n", cursor);
        if (nl === -1) {
          const slice = decoded.slice(cursor);
          if (lineBuffer.length + slice.length > MAX_JSONL_LINE_CHARS) {
            failStream(`LINE_TOO_LARGE: JSONL line exceeds ${MAX_JSONL_LINE_CHARS} character limit`);
            return;
          }
          lineBuffer += slice;
          break;
        }
        const segment = decoded.slice(cursor, nl);
        if (lineBuffer.length + segment.length > MAX_JSONL_LINE_CHARS) {
          failStream(`LINE_TOO_LARGE: JSONL line exceeds ${MAX_JSONL_LINE_CHARS} character limit`);
          return;
        }
        processLine(lineBuffer + segment);
        lineBuffer = "";
        cursor = nl + 1;
      }
    });

    stream.on("end", () => {
      if (aborted) return;
      try {
        const tail = decoder.decode();
        if (lineBuffer.length + tail.length > MAX_JSONL_LINE_CHARS) {
          errors.push(`LINE_TOO_LARGE: JSONL final line exceeds ${MAX_JSONL_LINE_CHARS} character limit`);
          resolve();
          return;
        }
        lineBuffer += tail;
        if (lineBuffer.length > 0) {
          processLine(lineBuffer);
          lineBuffer = "";
        }
        resolve();
      } catch {
        errors.push("INVALID_UTF8: records.jsonl ends with truncated UTF-8 byte sequence");
        resolve();
      }
    });

    stream.on("error", reject);
  });

  const recordsSha256 = hasher.digest("hex");
  if (!errors.some((e) => e.startsWith("INVALID_UTF8:") || e.startsWith("LINE_TOO_LARGE:"))) {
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

  const rawManifest: unknown = JSON.parse(readFileSync(manifestPath, "utf8"));
  const errors: string[] = [];
  if (!validateManifestStructure(rawManifest, errors)) {
    console.error("AUDIT VERIFY FAILED:");
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
  const manifest = rawManifest;

  const requireSig = hasFlag("--require-signature");
  const allowUnsigned = hasFlag("--allow-unsigned");
  const trustBundleKey = hasFlag("--trust-bundle-key");

  // P2-5: NEVER silently auto-trust a co-located public-key.pem from an untrusted bundle directory.
  const publicKeyPem =
    process.env.AUDIT_SIGNING_PUBLIC_KEY_PEM ||
    (resolvedExplicitPubKey
      ? readFileSync(resolvedExplicitPubKey, "utf8")
      : trustBundleKey && !requireSig && resolvedDefaultPubKey
        ? readFileSync(resolvedDefaultPubKey, "utf8")
        : undefined);
  const hmacSecret = process.env.AUDIT_EXPORT_HMAC_KEY?.trim();

  // P2-6: Validate manifestSha256, signature algorithm, key presence & signature BEFORE streaming JSONL.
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
      errors.push(
        "MISSING_PUBLIC_KEY: Ed25519 verification requires explicit --public-key / AUDIT_SIGNING_PUBLIC_KEY_PEM (or --trust-bundle-key)"
      );
    } else if (!sig.value || !/^[A-Za-z0-9+/]+={0,2}$/.test(sig.value)) {
      errors.push("SIGNATURE_INVALID: Missing or malformed base64 Ed25519 signature value");
    } else {
      let sigValid = false;
      try {
        sigValid = verify(null, digestBuffer, publicKeyPem, Buffer.from(sig.value, "base64"));
      } catch {
        sigValid = false;
      }
      if (!sigValid) {
        errors.push("SIGNATURE_INVALID: Ed25519 manifest signature verification failed");
      }
    }
  } else if (sig.algorithm === "hmac-sha256") {
    if (!hmacSecret || hmacSecret.length < 16) {
      errors.push("MISSING_HMAC_KEY: HMAC-SHA256 verification requires AUDIT_EXPORT_HMAC_KEY (>=16 chars)");
    } else if (!sig.value) {
      errors.push("SIGNATURE_INVALID: Missing HMAC signature value");
    } else {
      const expectedMac = createHmac("sha256", hmacSecret).update(digestBuffer).digest("hex");
      const a = Buffer.from(sig.value, "utf8");
      const b = Buffer.from(expectedMac, "utf8");
      if (!timingSafeEqualSafe(a, b)) {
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
      errors.push(
        `INVALID_PREV_MANIFEST: empty continuation manifest has non-genesis chainStartAnchor '${prevManifest.metadata?.chainStartAnchor ?? "missing"}'`
      );
    } else {
      checkpoint = {
        expectedPrevHashBeforeFirst: priorLastHash ?? AUDIT_GENESIS_PREV_HASH,
      };
    }
  }

  if (manifest.metadata.chainStartAnchor !== AUDIT_GENESIS_PREV_HASH && !checkpoint) {
    errors.push(
      `NON_GENESIS_PAGE_UNVERIFIED: chainStartAnchor '${manifest.metadata.chainStartAnchor}' requires a predecessor checkpoint or verifyPageSet()`
    );
  }

  // Abort immediately before touching multi-GB JSONL if manifest/signature/trust failed.
  if (errors.length > 0) {
    console.error("AUDIT VERIFY FAILED:");
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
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
    `AUDIT VERIFY OK: exportId=${manifest.metadata.exportId} level=${level} verifiedRecords=${streamRes.verifiedCount} recordsSha256=${streamRes.recordsSha256}`
  );
}

main().catch((err) => {
  console.error("AUDIT VERIFY FAILED:");
  console.error(`  - STREAM_ERROR: ${err instanceof Error ? err.message : "unknown"}`);
  process.exit(1);
});
