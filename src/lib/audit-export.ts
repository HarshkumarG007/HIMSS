import { createHash, createHmac, generateKeyPairSync, sign, timingSafeEqual, verify } from "node:crypto";

export const AUDIT_EXPORT_SCHEMA_VERSION = "1.0.0" as const;
export const AUDIT_EXPORT_SCHEMA_VERSION_V2 = "2.0.0" as const;
export type AuditHashVersion = 1 | 2;
export const AUDIT_GENESIS_PREV_HASH = "0".repeat(64);

export interface AuditRecordInput {
  id: string;
  dbSeq?: number | bigint;
  organizationId?: string | null;
  facilityId?: string | null;
  hashVersion?: AuditHashVersion;
  actorUserId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  details: unknown;
  createdAt: Date | string;
}

export interface SerializedAuditExportRecord {
  seq: number;
  dbSeq?: string;
  hashVersion?: AuditHashVersion;
  organizationId?: string | null;
  facilityId?: string | null;
  id: string;
  createdAt: string;
  actorUserId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  details: unknown;
  prevHash: string;
  recordHash: string;
}

export interface AuditCheckpointExpectation {
  expectedFirstRecordId?: string;
  expectedFirstRecordHash?: string;
  expectedPrevHashBeforeFirst?: string;
}

export type AuditOrderingMode = "createdAt ASC, id ASC" | "seq ASC";

export interface AuditExportManifest {
  metadata: {
    exportId: string;
    exportedAt: string;
    schemaVersion: typeof AUDIT_EXPORT_SCHEMA_VERSION | typeof AUDIT_EXPORT_SCHEMA_VERSION_V2;
    hashVersion?: AuditHashVersion;
    chainAlgorithm: "SHA-256";
    ordering: AuditOrderingMode;
    sourceRole: string;
    recordCount: number;
    chainStartAnchor: string;
    predecessorLastRecordHash?: string | null;
    nextExpectedDbSeq?: string | null;
    totalRecords?: number;
    totalRecordsExact?: boolean;
    verificationCommand?: string;
  };
  integrity: {
    firstSeq: number | null;
    lastSeq: number | null;
    firstRecordId: string | null;
    lastRecordId: string | null;
    firstRecordHash: string | null;
    lastRecordHash: string | null;
    recordsSha256: string;
    manifestSha256: string;
  };
  signature: {
    algorithm: "ed25519" | "hmac-sha256" | "unsigned";
    keyId: string | null;
    value: string | null;
  };
}

export interface AuditBundleVerificationResult {
  valid: boolean;
  level: "signed" | "hash-chain-only";
  verifiedRecords: number;
  firstRecordId: string | null;
  lastRecordId: string | null;
  firstRecordHash: string | null;
  lastRecordHash: string | null;
  recordsSha256: string;
  errors: string[];
}

export function normalizeJsonValue(value: unknown): unknown {
  if (value === null || value === undefined) {
    return null;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error(`Non-finite numeric value in canonical JSON: ${value}`);
    }
    return Object.is(value, -0) ? 0 : value;
  }
  if (typeof value === "boolean" || typeof value === "string") {
    return value;
  }
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeJsonValue(item));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    const keys = Object.keys(value as Record<string, unknown>).sort();
    for (const key of keys) {
      const prop = (value as Record<string, unknown>)[key];
      if (prop !== undefined) {
        out[key] = normalizeJsonValue(prop);
      }
    }
    return out;
  }
  return String(value);
}

/** Deterministic RFC-style canonical JSON serialization with sorted keys and ISO timestamps. */
export function canonicalizeJson(value: unknown): string {
  return JSON.stringify(normalizeJsonValue(value));
}

export function sha256Hex(input: string | Buffer): string {
  return createHash("sha256").update(input).digest("hex");
}

export function normalizeIsoTimestamp(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid audit record timestamp: ${String(value)}`);
  }
  return date.toISOString();
}

export function sortAuditRecordsDeterministically<T extends AuditRecordInput>(
  records: readonly T[]
): T[] {
  return [...records].sort((a, b) => {
    const isoA = normalizeIsoTimestamp(a.createdAt);
    const isoB = normalizeIsoTimestamp(b.createdAt);
    if (isoA < isoB) return -1;
    if (isoA > isoB) return 1;
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  });
}

export function sortAuditRecordsByDbSeq<T extends AuditRecordInput>(
  records: readonly T[]
): T[] {
  return [...records].sort((a, b) => {
    const hasA = a.dbSeq !== undefined;
    const hasB = b.dbSeq !== undefined;
    if (hasA && hasB) {
      const seqA = BigInt(a.dbSeq!);
      const seqB = BigInt(b.dbSeq!);
      if (seqA < seqB) return -1;
      if (seqA > seqB) return 1;
    } else if (hasA !== hasB) {
      return hasA ? -1 : 1;
    }
    const isoA = normalizeIsoTimestamp(a.createdAt);
    const isoB = normalizeIsoTimestamp(b.createdAt);
    if (isoA < isoB) return -1;
    if (isoA > isoB) return 1;
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  });
}

export function serializeCanonicalAuditPayload(
  record: AuditRecordInput,
  hashVersion: AuditHashVersion = record.hashVersion ?? 1
): string {
  if (hashVersion === 2) {
    return canonicalizeJson({
      action: record.action,
      actorUserId: record.actorUserId ?? null,
      createdAt: normalizeIsoTimestamp(record.createdAt),
      details: record.details ?? null,
      entityId: record.entityId,
      entityType: record.entityType,
      facilityId: record.facilityId ?? null,
      id: record.id,
      organizationId: record.organizationId ?? null,
    });
  }
  return canonicalizeJson({
    id: record.id,
    createdAt: normalizeIsoTimestamp(record.createdAt),
    actorUserId: record.actorUserId ?? null,
    action: record.action,
    entityType: record.entityType,
    entityId: record.entityId,
    details: record.details ?? null,
  });
}

export function computeAuditRecordHash(
  seq: number | bigint,
  canonicalPayload: string,
  prevHash: string,
  hashVersion: AuditHashVersion = 1
): string {
  const prefix = hashVersion === 2 ? "HIMSS-AUDIT-RECORD-v2" : "HIMSS-AUDIT-RECORD-v1";
  return sha256Hex(`${prefix}|${String(seq)}|${canonicalPayload}|${prevHash}`);
}

export function computeDbAuditRecordHash(
  record: AuditRecordInput,
  dbPrevHash: string
): string {
  if (record.dbSeq === undefined || record.dbSeq === null) {
    throw new Error("dbSeq is required to compute database ledger recordHash");
  }
  const version: AuditHashVersion = record.hashVersion === 2 ? 2 : 1;
  return computeAuditRecordHash(
    BigInt(record.dbSeq),
    serializeCanonicalAuditPayload(record, version),
    dbPrevHash,
    version
  );
}

export interface DbAuditChainRow extends AuditRecordInput {
  dbSeq: bigint | number;
  dbPrevHash: string;
  dbRecordHash: string;
}

export function verifyDbAuditChain(
  rows: readonly DbAuditChainRow[],
  options?: {
    requireContiguousLinks?: boolean;
    expectedInitialPrevHash?: string;
    expectedInitialVersion?: AuditHashVersion;
    disallowVersionDowngrade?: boolean;
  }
): { ok: boolean; verifiedCount: number; errors: string[] } {
  const errors: string[] = [];
  let verifiedCount = 0;
  let prevVersion: AuditHashVersion | undefined = options?.expectedInitialVersion;

  for (let idx = 0; idx < rows.length; idx++) {
    const row = rows[idx];
    const rawVersion = row.hashVersion ?? 1;
    if (rawVersion !== 1 && rawVersion !== 2) {
      errors.push(`DB_HASH_VERSION_INVALID: seq=${String(row.dbSeq)} hashVersion=${String(rawVersion)}`);
      continue;
    }
    const rowVersion: AuditHashVersion = rawVersion;
    if (options?.disallowVersionDowngrade !== false && prevVersion === 2 && rowVersion === 1) {
      errors.push(`DB_HASH_VERSION_DOWNGRADE: seq=${String(row.dbSeq)} downgraded from v2 to v1`);
      continue;
    }

    const expectedHash = computeDbAuditRecordHash({ ...row, hashVersion: rowVersion }, row.dbPrevHash);
    if (row.dbRecordHash !== expectedHash) {
      errors.push(
        `DB_HASH_MISMATCH: seq=${String(row.dbSeq)} v=${rowVersion} id=${row.id} stored=${row.dbRecordHash} expected=${expectedHash}`
      );
      continue;
    }

    if (idx === 0 && options?.expectedInitialPrevHash !== undefined) {
      if (row.dbPrevHash !== options.expectedInitialPrevHash) {
        errors.push(
          `DB_GENESIS_MISMATCH: seq=${String(row.dbSeq)} prevHash=${row.dbPrevHash} expected=${options.expectedInitialPrevHash}`
        );
        continue;
      }
    }

    if (idx > 0 && options?.requireContiguousLinks !== false) {
      const prev = rows[idx - 1];
      if (BigInt(row.dbSeq) <= BigInt(prev.dbSeq)) {
        errors.push(
          `DB_SEQ_REUSE_OR_OUT_OF_ORDER: seq=${String(row.dbSeq)} <= prior=${String(prev.dbSeq)}`
        );
        continue;
      }
      if (row.dbPrevHash !== prev.dbRecordHash) {
        errors.push(
          `DB_CHAIN_BREAK: seq=${String(row.dbSeq)} prevHash=${row.dbPrevHash} != prior=${prev.dbRecordHash}`
        );
        continue;
      }
    }

    prevVersion = rowVersion;
    verifiedCount += 1;
  }

  return { ok: errors.length === 0, verifiedCount, errors };
}

export function generateEd25519AuditKeypair(): {
  publicKeyPem: string;
  privateKeyPem: string;
  keyId: string;
} {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  return {
    publicKeyPem: publicKey,
    privateKeyPem: privateKey,
    keyId: deriveAuditKeyId(publicKey),
  };
}

export function deriveAuditKeyId(material: string): string {
  return `hims-audit-${sha256Hex(material.trim()).slice(0, 12)}`;
}

export function computeManifestCoreDigest(
  metadata: AuditExportManifest["metadata"],
  integrityWithoutManifestHash: Omit<AuditExportManifest["integrity"], "manifestSha256">
): string {
  return sha256Hex(
    canonicalizeJson({
      metadata,
      integrity: integrityWithoutManifestHash,
    })
  );
}

export type AuditSigningConfig =
  | { mode: "ed25519"; privateKeyPem: string; publicKeyPem?: string; keyId?: string }
  | { mode: "hmac-sha256"; secret: string; keyId?: string }
  | { mode: "unsigned" };

export function buildAuditExportBundle(
  inputRecords: readonly AuditRecordInput[],
  options: {
    exportId: string;
    exportedAt?: Date | string;
    sourceRole?: string;
    chainStartAnchor?: string;
    predecessorLastRecordHash?: string | null;
    nextExpectedDbSeq?: string | null;
    totalRecords?: number;
    totalRecordsExact?: boolean;
    verificationCommand?: string;
    startSeq?: number;
    ordering?: AuditOrderingMode;
    hashVersion?: AuditHashVersion;
    signing: AuditSigningConfig;
  }
): {
  jsonlContent: string;
  manifest: AuditExportManifest;
  records: SerializedAuditExportRecord[];
} {
  const hashVersion: AuditHashVersion = options.hashVersion === 2 ? 2 : 1;
  const ordering: AuditOrderingMode = options.ordering ?? "createdAt ASC, id ASC";
  const ordered =
    ordering === "seq ASC"
      ? sortAuditRecordsByDbSeq(inputRecords)
      : sortAuditRecordsDeterministically(inputRecords);
  const startAnchor = options.chainStartAnchor ?? AUDIT_GENESIS_PREV_HASH;
  const startSeq = options.startSeq ?? 0;

  let prevHash = startAnchor;
  const serializedRecords: SerializedAuditExportRecord[] = [];
  const jsonLines: string[] = [];

  for (let idx = 0; idx < ordered.length; idx++) {
    const row = ordered[idx];
    const seq = startSeq + idx;
    const createdAtIso = normalizeIsoTimestamp(row.createdAt);
    const canonicalPayload = serializeCanonicalAuditPayload(
      {
        ...row,
        createdAt: createdAtIso,
      },
      hashVersion
    );
    const recordHash = computeAuditRecordHash(seq, canonicalPayload, prevHash, hashVersion);

    const serialized: SerializedAuditExportRecord = {
      seq,
      ...(ordering === "seq ASC" && row.dbSeq !== undefined
        ? { dbSeq: String(row.dbSeq) }
        : {}),
      ...(hashVersion === 2
        ? {
            hashVersion: 2 as const,
            organizationId: row.organizationId ?? null,
            facilityId: row.facilityId ?? null,
          }
        : {}),
      id: row.id,
      createdAt: createdAtIso,
      actorUserId: row.actorUserId ?? null,
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      details: normalizeJsonValue(row.details ?? null),
      prevHash,
      recordHash,
    };

    serializedRecords.push(serialized);
    jsonLines.push(canonicalizeJson(serialized));
    prevHash = recordHash;
  }

  const jsonlContent = jsonLines.length > 0 ? `${jsonLines.join("\n")}\n` : "";
  const recordsSha256 = sha256Hex(Buffer.from(jsonlContent, "utf8"));

  const defaultVerificationCommand =
    options.signing.mode === "ed25519"
      ? `npm run audit:verify -- --dir audit-export-${options.exportId} --public-key audit-export-${options.exportId}/public-key.pem --require-signature`
      : options.signing.mode === "hmac-sha256"
        ? `npm run audit:verify -- --dir audit-export-${options.exportId} --require-signature`
        : `npm run audit:verify -- --dir audit-export-${options.exportId} --allow-unsigned`;

  const metadata: AuditExportManifest["metadata"] = {
    exportId: options.exportId,
    exportedAt: normalizeIsoTimestamp(options.exportedAt ?? new Date()),
    schemaVersion: hashVersion === 2 ? AUDIT_EXPORT_SCHEMA_VERSION_V2 : AUDIT_EXPORT_SCHEMA_VERSION,
    ...(hashVersion === 2 ? { hashVersion: 2 as const } : {}),
    chainAlgorithm: "SHA-256",
    ordering,
    sourceRole: options.sourceRole ?? "hims_audit_reader",
    recordCount: serializedRecords.length,
    chainStartAnchor: startAnchor,
    ...(options.predecessorLastRecordHash !== undefined
      ? { predecessorLastRecordHash: options.predecessorLastRecordHash }
      : {}),
    ...(options.nextExpectedDbSeq !== undefined
      ? { nextExpectedDbSeq: options.nextExpectedDbSeq }
      : {}),
    ...(options.totalRecords !== undefined ? { totalRecords: options.totalRecords } : {}),
    ...(options.totalRecordsExact !== undefined
      ? { totalRecordsExact: options.totalRecordsExact }
      : {}),
    verificationCommand: options.verificationCommand ?? defaultVerificationCommand,
  };

  const first = serializedRecords[0] ?? null;
  const last = serializedRecords[serializedRecords.length - 1] ?? null;

  const coreIntegrity = {
    firstSeq: first ? first.seq : null,
    lastSeq: last ? last.seq : null,
    firstRecordId: first ? first.id : null,
    lastRecordId: last ? last.id : null,
    firstRecordHash: first ? first.recordHash : null,
    lastRecordHash: last ? last.recordHash : null,
    recordsSha256,
  };

  const manifestSha256 = computeManifestCoreDigest(metadata, coreIntegrity);
  const digestBuffer = Buffer.from(manifestSha256, "utf8");

  let signature: AuditExportManifest["signature"];
  if (options.signing.mode === "ed25519") {
    const sigBytes = sign(null, digestBuffer, options.signing.privateKeyPem);
    const derivedKeyId =
      options.signing.keyId ??
      (options.signing.publicKeyPem
        ? deriveAuditKeyId(options.signing.publicKeyPem)
        : deriveAuditKeyId(sha256Hex(options.signing.privateKeyPem)));
    signature = {
      algorithm: "ed25519",
      keyId: derivedKeyId,
      value: sigBytes.toString("base64"),
    };
  } else if (options.signing.mode === "hmac-sha256") {
    if (!options.signing.secret || options.signing.secret.length < 16) {
      throw new Error("HMAC signing secret must be at least 16 characters");
    }
    const mac = createHmac("sha256", options.signing.secret)
      .update(digestBuffer)
      .digest("hex");
    signature = {
      algorithm: "hmac-sha256",
      keyId: options.signing.keyId ?? deriveAuditKeyId(options.signing.secret),
      value: mac,
    };
  } else {
    signature = {
      algorithm: "unsigned",
      keyId: null,
      value: null,
    };
  }

  return {
    jsonlContent,
    records: serializedRecords,
    manifest: {
      metadata,
      integrity: {
        ...coreIntegrity,
        manifestSha256,
      },
      signature,
    },
  };
}

export function verifyAuditExportBundle(input: {
  jsonlContent: string;
  manifest: AuditExportManifest;
  publicKeyPem?: string;
  hmacSecret?: string;
  allowUnsigned?: boolean;
  requireSignature?: boolean;
  allowPartialChain?: boolean;
  checkpoint?: AuditCheckpointExpectation;
}): AuditBundleVerificationResult {
  const errors: string[] = [];
  const { manifest, jsonlContent } = input;

  if (
    manifest.metadata.chainStartAnchor !== AUDIT_GENESIS_PREV_HASH &&
    !input.checkpoint &&
    !input.allowPartialChain
  ) {
    errors.push(
      `NON_GENESIS_PAGE_UNVERIFIED: chainStartAnchor '${manifest.metadata.chainStartAnchor}' requires a predecessor checkpoint or verifyPageSet()`
    );
  }

  // 1. Validate raw records SHA-256 digest before parsing individual lines
  const actualRecordsSha256 = sha256Hex(Buffer.from(jsonlContent, "utf8"));
  if (actualRecordsSha256 !== manifest.integrity.recordsSha256) {
    errors.push(
      `RECORDS_DIGEST_MISMATCH: expected ${manifest.integrity.recordsSha256}, computed ${actualRecordsSha256}`
    );
  }

  // 2. Parse non-empty JSONL lines
  const trimmedLines = jsonlContent
    .split(/\r?\n/)
    .filter((line) => line.length > 0);

  if (trimmedLines.length !== manifest.metadata.recordCount) {
    errors.push(
      `RECORD_COUNT_MISMATCH: manifest expects ${manifest.metadata.recordCount}, JSONL has ${trimmedLines.length}`
    );
  }

  let expectedPrevHash = manifest.metadata.chainStartAnchor;
  let expectedNextSeq: number | null = manifest.integrity.firstSeq ?? (trimmedLines.length > 0 ? 0 : null);
  let prevTimestampIso: string | null = null;
  let prevRecordId: string | null = null;
  let firstRecordId: string | null = null;
  let lastRecordId: string | null = null;
  let firstRecordHash: string | null = null;
  let lastRecordHash: string | null = null;
  let verifiedCount = 0;

  for (let idx = 0; idx < trimmedLines.length; idx++) {
    let parsed: SerializedAuditExportRecord;
    try {
      parsed = JSON.parse(trimmedLines[idx]) as SerializedAuditExportRecord;
    } catch {
      errors.push(`MALFORMED_JSONL: line ${idx + 1} is not valid JSON`);
      continue;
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
      errors.push(`MALFORMED_JSONL: line ${idx + 1} is missing required audit fields`);
      continue;
    }

    if (expectedNextSeq !== null && parsed.seq !== expectedNextSeq) {
      errors.push(
        `SEQ_GAP: line ${idx + 1} has seq=${parsed.seq}, expected ${expectedNextSeq}`
      );
    }
    expectedNextSeq = parsed.seq + 1;

    // Enforce monotonic total order appropriate to manifest ordering mode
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

    const manifestVersion: AuditHashVersion =
      manifest.metadata.schemaVersion === AUDIT_EXPORT_SCHEMA_VERSION_V2 ||
      manifest.metadata.hashVersion === 2
        ? 2
        : 1;
    const rowVersion: AuditHashVersion =
      parsed.hashVersion === 2 ? 2 : parsed.hashVersion === 1 ? 1 : manifestVersion;

    if (manifestVersion === 2 && rowVersion !== 2) {
      errors.push(
        `HASH_VERSION_MISMATCH: record '${parsed.id}' uses v${rowVersion} inside v2 manifest`
      );
      continue;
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
      continue;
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

    if (idx === 0) {
      firstRecordId = parsed.id;
      firstRecordHash = parsed.recordHash;
    }
    lastRecordId = parsed.id;
    lastRecordHash = parsed.recordHash;
    expectedPrevHash = parsed.recordHash;
  }

  // 3. Validate manifest head/tail anchor pointers
  if (firstRecordId !== manifest.integrity.firstRecordId) {
    errors.push(
      `HEAD_MISMATCH: firstRecordId '${firstRecordId}' != manifest '${manifest.integrity.firstRecordId}'`
    );
  }
  if (lastRecordId !== manifest.integrity.lastRecordId) {
    errors.push(
      `TAIL_MISMATCH: lastRecordId '${lastRecordId}' != manifest '${manifest.integrity.lastRecordId}'`
    );
  }
  if (firstRecordHash !== manifest.integrity.firstRecordHash) {
    errors.push(
      `HEAD_HASH_MISMATCH: firstRecordHash '${firstRecordHash}' != manifest '${manifest.integrity.firstRecordHash}'`
    );
  }
  if (lastRecordHash !== manifest.integrity.lastRecordHash) {
    errors.push(
      `TAIL_HASH_MISMATCH: lastRecordHash '${lastRecordHash}' != manifest '${manifest.integrity.lastRecordHash}'`
    );
  }

  // 4. Validate manifest digest itself before checking cryptographic signature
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

  // 5. Cryptographic signature verification (independent of database)
  const digestBuffer = Buffer.from(manifestSha256, "utf8");
  const sig = manifest.signature;
  if (sig.algorithm === "ed25519") {
    if (!input.publicKeyPem) {
      errors.push("MISSING_PUBLIC_KEY: Ed25519 signed manifest requires publicKeyPem verification");
    } else if (!sig.value) {
      errors.push("SIGNATURE_INVALID: Missing Ed25519 signature value");
    } else {
      let sigValid = false;
      try {
        sigValid = verify(
          null,
          digestBuffer,
          input.publicKeyPem,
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
    if (!input.hmacSecret) {
      errors.push("MISSING_HMAC_KEY: HMAC-SHA256 signed manifest requires hmacSecret verification");
    } else if (!sig.value) {
      errors.push("SIGNATURE_INVALID: Missing HMAC signature value");
    } else {
      const expectedMac = createHmac("sha256", input.hmacSecret)
        .update(digestBuffer)
        .digest("hex");
      const a = Buffer.from(sig.value, "utf8");
      const b = Buffer.from(expectedMac, "utf8");
      if (a.length !== b.length || !timingSafeEqual(a, b)) {
        errors.push("SIGNATURE_INVALID: HMAC-SHA256 manifest signature verification failed");
      }
    }
  } else if (input.requireSignature || !input.allowUnsigned) {
    errors.push(
      input.requireSignature
        ? "UNSIGNED_REJECTED: Signed export manifest required (--require-signature)"
        : "UNSIGNED_REJECTED: Unsigned export manifest rejected (provide signed export)"
    );
  }

  const level: "signed" | "hash-chain-only" =
    sig.algorithm === "ed25519" || sig.algorithm === "hmac-sha256"
      ? "signed"
      : "hash-chain-only";

  // 6. Optional external transparency checkpoint continuity check
  if (input.checkpoint) {
    const cp = input.checkpoint;
    if (cp.expectedPrevHashBeforeFirst !== undefined && manifest.metadata.chainStartAnchor !== cp.expectedPrevHashBeforeFirst) {
      errors.push(
        `CHECKPOINT_ANCHOR_MISMATCH: chainStartAnchor '${manifest.metadata.chainStartAnchor}' != expected checkpoint '${cp.expectedPrevHashBeforeFirst}'`
      );
    }
    if (cp.expectedFirstRecordId !== undefined && firstRecordId !== cp.expectedFirstRecordId) {
      errors.push(
        `CHECKPOINT_ANCHOR_MISMATCH: firstRecordId '${firstRecordId}' != expected '${cp.expectedFirstRecordId}'`
      );
    }
    if (cp.expectedFirstRecordHash !== undefined && firstRecordHash !== cp.expectedFirstRecordHash) {
      errors.push(
        `CHECKPOINT_ANCHOR_MISMATCH: firstRecordHash '${firstRecordHash}' != expected '${cp.expectedFirstRecordHash}'`
      );
    }
  }

  return {
    valid: errors.length === 0,
    level,
    verifiedRecords: verifiedCount,
    firstRecordId,
    lastRecordId,
    firstRecordHash,
    lastRecordHash,
    recordsSha256: actualRecordsSha256,
    errors,
  };
}

export interface PageBundleInput {
  jsonlContent?: string;
  records?: readonly SerializedAuditExportRecord[];
  manifest: AuditExportManifest;
  totalRecords?: number;
  hasMore?: boolean;
}

export interface PageSetVerificationResult {
  ok: boolean;
  brokenAtPage: number | null;
  errors: string[];
}

/**
 * Verifies an ordered multi-page audit export sequence end-to-end across page boundaries,
 * enforcing hash linkage, sequential indexing, next-row peek consistency, and non-shrinking totals.
 */
export function verifyPageSet(
  pages: readonly PageBundleInput[],
  options?: {
    publicKeyPem?: string;
    hmacSecret?: string;
    allowUnsigned?: boolean;
    requireSignature?: boolean;
    requireContiguousDbSeq?: boolean;
  }
): PageSetVerificationResult {
  if (pages.length === 0) {
    return {
      ok: false,
      brokenAtPage: 0,
      errors: ["EMPTY_PAGE_SET: expected at least one audit export page"],
    };
  }

  const allErrors: string[] = [];
  let cumulativeRecords = 0;
  let initialExactTotal: number | null = null;
  let highestExactTotal: number | null = null;

  const parsePageRecords = (page: PageBundleInput): SerializedAuditExportRecord[] => {
    if (page.records) return [...page.records];
    if (!page.jsonlContent) return [];
    return page.jsonlContent
      .split(/\r?\n/)
      .filter((l) => l.length > 0)
      .map((l) => JSON.parse(l) as SerializedAuditExportRecord);
  };

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const jsonlContent =
      page.jsonlContent ??
      (page.records && page.records.length > 0
        ? `${page.records.map((r) => canonicalizeJson(r)).join("\n")}\n`
        : "");

    const bundleRes = verifyAuditExportBundle({
      jsonlContent,
      manifest: page.manifest,
      publicKeyPem: options?.publicKeyPem,
      hmacSecret: options?.hmacSecret,
      allowUnsigned: options?.allowUnsigned ?? !options?.requireSignature,
      requireSignature: options?.requireSignature,
      allowPartialChain: i > 0,
    });

    if (!bundleRes.valid) {
      allErrors.push(
        ...bundleRes.errors.map((e) => `page[${i}]: ${e}`)
      );
      return { ok: false, brokenAtPage: i, errors: allErrors };
    }

    const parsedRecords = parsePageRecords(page);
    cumulativeRecords += parsedRecords.length;

    const metaTotalExact = page.manifest.metadata.totalRecordsExact;
    const effectiveTotal = page.manifest.metadata.totalRecords ?? page.totalRecords;
    if (metaTotalExact === true && typeof effectiveTotal === "number") {
      if (i === 0) {
        initialExactTotal = effectiveTotal;
      }
      if (highestExactTotal !== null && effectiveTotal < highestExactTotal) {
        const msg = `page[${i}]: LEDGER_SHRINK_PURGE_DETECTED (totalRecords dropped ${highestExactTotal} -> ${effectiveTotal})`;
        allErrors.push(msg);
        return { ok: false, brokenAtPage: i, errors: allErrors };
      }
      highestExactTotal = Math.max(highestExactTotal ?? 0, effectiveTotal);
    }

    if (i > 0) {
      const prevPage = pages[i - 1];
      const prevLastHash = prevPage.manifest.integrity.lastRecordHash;
      const prevLastSeq = prevPage.manifest.integrity.lastSeq;
      const prevRecords = parsePageRecords(prevPage);

      if (page.manifest.metadata.chainStartAnchor !== prevLastHash) {
        allErrors.push(
          `page[${i}]: CHAIN_ANCHOR_BREAK (chainStartAnchor=${page.manifest.metadata.chainStartAnchor} != prev.lastRecordHash=${prevLastHash})`
        );
        return { ok: false, brokenAtPage: i, errors: allErrors };
      }

      if (
        page.manifest.metadata.predecessorLastRecordHash !== undefined &&
        page.manifest.metadata.predecessorLastRecordHash !== prevLastHash
      ) {
        allErrors.push(
          `page[${i}]: PREDECESSOR_HASH_MISMATCH (predecessor=${page.manifest.metadata.predecessorLastRecordHash} != prev.lastRecordHash=${prevLastHash})`
        );
        return { ok: false, brokenAtPage: i, errors: allErrors };
      }

      if (parsedRecords.length === 0) {
        allErrors.push(`page[${i}]: EMPTY_CONTINUATION_PAGE`);
        return { ok: false, brokenAtPage: i, errors: allErrors };
      }

      if (parsedRecords[0].prevHash !== prevLastHash) {
        allErrors.push(
          `page[${i}]: PREV_HASH_MISMATCH (records[0].prevHash=${parsedRecords[0].prevHash} != prev.lastRecordHash=${prevLastHash})`
        );
        return { ok: false, brokenAtPage: i, errors: allErrors };
      }

      if (
        prevLastSeq !== null &&
        parsedRecords[0].seq !== prevLastSeq + 1
      ) {
        allErrors.push(
          `page[${i}]: SEQ_CONTINUITY_GAP (records[0].seq=${parsedRecords[0].seq} != ${prevLastSeq + 1})`
        );
        return { ok: false, brokenAtPage: i, errors: allErrors };
      }

      if (
        prevPage.manifest.metadata.nextExpectedDbSeq &&
        parsedRecords[0].dbSeq !== prevPage.manifest.metadata.nextExpectedDbSeq
      ) {
        allErrors.push(
          `page[${i}]: DB_BOUNDARY_PURGE_DETECTED (first dbSeq=${parsedRecords[0].dbSeq ?? "missing"} != expected ${prevPage.manifest.metadata.nextExpectedDbSeq})`
        );
        return { ok: false, brokenAtPage: i, errors: allErrors };
      }

      if (options?.requireContiguousDbSeq && prevRecords.length > 0) {
        const prevTailDb = prevRecords[prevRecords.length - 1].dbSeq;
        const currHeadDb = parsedRecords[0].dbSeq;
        if (prevTailDb && currHeadDb && BigInt(currHeadDb) !== BigInt(prevTailDb) + BigInt(1)) {
          allErrors.push(
            `page[${i}]: DB_SEQ_GAP (${prevTailDb} -> ${currHeadDb})`
          );
          return { ok: false, brokenAtPage: i, errors: allErrors };
        }
      }
    }

    if (options?.requireContiguousDbSeq) {
      for (let rIdx = 1; rIdx < parsedRecords.length; rIdx++) {
        const prevDb = parsedRecords[rIdx - 1].dbSeq;
        const currDb = parsedRecords[rIdx].dbSeq;
        if (prevDb && currDb && BigInt(currDb) !== BigInt(prevDb) + BigInt(1)) {
          allErrors.push(
            `page[${i}]: DB_SEQ_GAP (${prevDb} -> ${currDb})`
          );
          return { ok: false, brokenAtPage: i, errors: allErrors };
        }
      }
    }

    // If this final page reports !hasMore (or caller ended page set on tail) from genesis page 0,
    // exported cumulative record count cannot drop below page 0's exact snapshot count.
    if (
      i === pages.length - 1 &&
      page.hasMore === false &&
      initialExactTotal !== null &&
      pages[0].manifest.metadata.chainStartAnchor === AUDIT_GENESIS_PREV_HASH &&
      cumulativeRecords < initialExactTotal
    ) {
      allErrors.push(
        `page[${i}]: LEDGER_PURGE_COUNT_DEFICIT (exported ${cumulativeRecords} cumulative records < initial page exact total ${initialExactTotal})`
      );
      return { ok: false, brokenAtPage: i, errors: allErrors };
    }
  }

  return { ok: true, brokenAtPage: null, errors: [] };
}
