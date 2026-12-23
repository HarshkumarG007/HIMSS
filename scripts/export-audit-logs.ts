/**
 * Exports deterministic SHA-256 hash-chained AuditLog records and a signed
 * integrity manifest using strictly the least-privilege `hims_audit_reader` role.
 *
 * Streams keyset-paginated batches (`LIMIT 2000`) directly to disk with rolling
 * SHA-256 hashing so heap usage stays O(batch) regardless of table size.
 *
 * Usage:
 *   npm run audit:export -- --out-dir ./audit-exports/latest --generate-ephemeral-key
 *   AUDIT_EXPORT_DATABASE_URL="..." AUDIT_SIGNING_PRIVATE_KEY_PEM="..." npm run audit:export -- --out-dir ./exports
 */
import { createHash, createHmac, createPrivateKey, randomUUID, sign } from "node:crypto";
import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import path from "node:path";
import { createPgPrismaClient } from "../src/lib/prisma-factory";
import {
  AUDIT_EXPORT_SCHEMA_VERSION,
  AUDIT_EXPORT_SCHEMA_VERSION_V2,
  AUDIT_GENESIS_PREV_HASH,
  canonicalizeJson,
  computeAuditRecordHash,
  computeManifestCoreDigest,
  deriveAuditKeyId,
  generateEd25519AuditKeypair,
  normalizeIsoTimestamp,
  normalizeJsonValue,
  serializeCanonicalAuditPayload,
  sha256Hex,
  type AuditExportManifest,
  type AuditHashVersion,
  type AuditSigningConfig,
  type SerializedAuditExportRecord,
} from "../src/lib/audit-export";

const BATCH_SIZE = 2000;

interface AuditLogDbRow {
  id: string;
  seq: bigint | number | string;
  organizationId: string | null;
  facilityId: string | null;
  hashVersion: number;
  actorUserId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  details: unknown;
  createdAt: Date;
}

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

function writeAllSync(fd: number, buf: Buffer): void {
  let offset = 0;
  while (offset < buf.length) {
    const written = writeSync(fd, buf, offset, buf.length - offset);
    if (written <= 0) {
      throw new Error("Short write (0 bytes) while streaming audit export file");
    }
    offset += written;
  }
}

function safeCleanup(fd: number | null, closed: boolean, tmpPath: string): void {
  if (fd !== null && !closed) {
    try {
      closeSync(fd);
    } catch {
      // ignore close failure during cleanup
    }
  }
  try {
    unlinkSync(tmpPath);
  } catch {
    // ignore unlink failure during cleanup
  }
}

function writeAtomic(targetPath: string, contents: string): void {
  const tmpPath = `${targetPath}.tmp-${process.pid}-${randomUUID().slice(0, 8)}`;
  const fd = openSync(tmpPath, "w");
  let closed = false;
  try {
    writeAllSync(fd, Buffer.from(contents, "utf8"));
    fsyncSync(fd);
    closeSync(fd);
    closed = true;
    renameSync(tmpPath, targetPath);
  } catch (err) {
    safeCleanup(fd, closed, tmpPath);
    throw err;
  }
}

function validateEd25519PrivateKey(pem: string, sourceLabel: string): void {
  if (!pem.trim()) {
    throw new Error(`Empty Ed25519 private key from ${sourceLabel}`);
  }
  const keyObj = createPrivateKey(pem);
  if (keyObj.asymmetricKeyType !== "ed25519") {
    throw new Error(
      `Invalid signing key type '${keyObj.asymmetricKeyType ?? "unknown"}' from ${sourceLabel}; expected 'ed25519'`
    );
  }
}

function resolveSigningConfig(): {
  signing: AuditSigningConfig;
  ephemeralPublicKeyPem: string | null;
} {
  const privateKeyFile = getArg("--private-key");
  const publicKeyFile = getArg("--public-key");
  const ephemeralKeys = hasFlag("--generate-ephemeral-key");
  const envPriv = process.env.AUDIT_SIGNING_PRIVATE_KEY_PEM;
  const envPub = process.env.AUDIT_SIGNING_PUBLIC_KEY_PEM;
  const envHmac = process.env.AUDIT_EXPORT_HMAC_KEY;

  if (privateKeyFile) {
    const priv = readFileSync(path.resolve(process.cwd(), privateKeyFile), "utf8");
    validateEd25519PrivateKey(priv, `--private-key (${privateKeyFile})`);
    const pub = publicKeyFile
      ? readFileSync(path.resolve(process.cwd(), publicKeyFile), "utf8")
      : envPub;
    return {
      signing: { mode: "ed25519", privateKeyPem: priv, publicKeyPem: pub },
      ephemeralPublicKeyPem: null,
    };
  }
  if (envPriv) {
    validateEd25519PrivateKey(envPriv, "AUDIT_SIGNING_PRIVATE_KEY_PEM");
    return {
      signing: { mode: "ed25519", privateKeyPem: envPriv, publicKeyPem: envPub },
      ephemeralPublicKeyPem: null,
    };
  }
  if (envHmac) {
    if (envHmac.trim().length < 16) {
      throw new Error("HMAC signing secret must be at least 16 non-whitespace characters");
    }
    return {
      signing: { mode: "hmac-sha256", secret: envHmac },
      ephemeralPublicKeyPem: null,
    };
  }
  if (ephemeralKeys) {
    const kp = generateEd25519AuditKeypair();
    return {
      signing: {
        mode: "ed25519",
        privateKeyPem: kp.privateKeyPem,
        publicKeyPem: kp.publicKeyPem,
        keyId: kp.keyId,
      },
      ephemeralPublicKeyPem: kp.publicKeyPem,
    };
  }
  throw new Error(
    "Missing external signing key (provide --private-key, AUDIT_SIGNING_PRIVATE_KEY_PEM, AUDIT_EXPORT_HMAC_KEY, or --generate-ephemeral-key for verification drills)"
  );
}

function parsePriorDbSeq(prevManifest: AuditExportManifest): bigint | null {
  const nextExpected = prevManifest.metadata.nextExpectedDbSeq;
  if (
    nextExpected !== undefined &&
    nextExpected !== null &&
    /^\d+$/.test(String(nextExpected))
  ) {
    const parsed = BigInt(nextExpected);
    if (parsed >= BigInt(1)) {
      return parsed - BigInt(1);
    }
  }
  const legacyLastDbSeq = (
    prevManifest.integrity as { lastDbSeq?: string | number | null }
  ).lastDbSeq;
  if (
    legacyLastDbSeq !== undefined &&
    legacyLastDbSeq !== null &&
    /^\d+$/.test(String(legacyLastDbSeq))
  ) {
    return BigInt(legacyLastDbSeq);
  }
  return null;
}

async function main() {
  const dbUrl = process.env.AUDIT_EXPORT_DATABASE_URL || process.env.DATABASE_URL;
  if (!dbUrl) {
    throw new Error("Missing AUDIT_EXPORT_DATABASE_URL (hims_audit_reader connection string)");
  }

  const outDir = path.resolve(
    process.cwd(),
    getArg("--out-dir") || `audit-export-${Date.now()}`
  );
  const prevCheckpointPath = getArg("--prev-manifest");
  const orgId = (getArg("--org-id") || process.env.EXPORT_ORG_ID || "").trim();
  const facilityId = (getArg("--facility-id") || process.env.EXPORT_FACILITY_ID || "").trim();
  const allowNonReader = hasFlag("--allow-non-reader-dev");
  const rawHashVersion = getArg("--hash-version");
  if (rawHashVersion !== undefined && rawHashVersion !== "1" && rawHashVersion !== "2") {
    throw new Error(
      `Invalid --hash-version '${rawHashVersion}'; expected '1' or '2'`
    );
  }
  const exportVersion: AuditHashVersion = rawHashVersion === "1" ? 1 : 2;

  if (!orgId || !facilityId) {
    throw new Error(
      "Explicit tenant scope required: pass --org-id and --facility-id (or EXPORT_ORG_ID / EXPORT_FACILITY_ID)"
    );
  }

  // Validate signing credentials before opening output files or querying Postgres.
  const { signing, ephemeralPublicKeyPem } = resolveSigningConfig();

  const prisma = createPgPrismaClient(dbUrl);

  try {
    const [{ role_name }] = await prisma.$queryRaw<Array<{ role_name: string }>>`
      SELECT current_user::text AS role_name
    `;
    if (role_name !== "hims_audit_reader" && !allowNonReader) {
      throw new Error(
        `Audit exporter must authenticate as 'hims_audit_reader', connected as '${role_name}'`
      );
    }

    let chainStartAnchor = AUDIT_GENESIS_PREV_HASH;
    let startSeq = 0;
    let prevManifestLastRecordId: string | null = null;
    let prevManifestLastRecordHash: string | null = null;
    let prevManifestLastDbSeq: bigint | null = null;

    if (prevCheckpointPath) {
      const prevManifest = JSON.parse(
        readFileSync(path.resolve(process.cwd(), prevCheckpointPath), "utf8")
      ) as AuditExportManifest;
      const priorLastHash = prevManifest.integrity?.lastRecordHash ?? null;
      const priorLastId = prevManifest.integrity?.lastRecordId ?? null;
      const priorLastSeq = prevManifest.integrity?.lastSeq;
      const priorStartAnchor = prevManifest.metadata?.chainStartAnchor ?? null;

      if (priorLastHash !== null) {
        if (!priorLastId) {
          throw new Error(
            "INVALID_PREV_MANIFEST: lastRecordHash is set without lastRecordId anchor"
          );
        }
        if (
          typeof priorLastSeq !== "number" ||
          !Number.isInteger(priorLastSeq) ||
          priorLastSeq < 0
        ) {
          throw new Error(
            `INVALID_PREV_MANIFEST: invalid lastSeq '${String(priorLastSeq)}' for anchored continuation`
          );
        }
        chainStartAnchor = priorLastHash;
        prevManifestLastRecordHash = priorLastHash;
        startSeq = priorLastSeq + 1;
        prevManifestLastRecordId = priorLastId;
        prevManifestLastDbSeq = parsePriorDbSeq(prevManifest);
      } else {
        if (priorStartAnchor && priorStartAnchor !== AUDIT_GENESIS_PREV_HASH) {
          throw new Error(
            `INVALID_PREV_MANIFEST: empty continuation manifest has non-genesis chainStartAnchor '${priorStartAnchor}'`
          );
        }
        if (priorLastId) {
          throw new Error(
            "INVALID_PREV_MANIFEST: lastRecordId is set without lastRecordHash"
          );
        }
      }
    }

    // Fail-closed O(1) anchor verification before streaming continuation batches.
    let lastFetchedSeq = BigInt(0);
    if (prevManifestLastRecordId) {
      if (prevManifestLastDbSeq !== null) {
        const anchorRows = await prisma.$transaction(async (tx) => {
          await tx.$queryRaw`
            SELECT
              set_config('app.current_org_id', ${orgId}, true),
              set_config('app.current_facility_id', ${facilityId}, true)
          `;
          return tx.$queryRaw<Array<{ id: string }>>`
            SELECT "id" FROM "AuditLog" WHERE "seq" = ${prevManifestLastDbSeq} LIMIT 1
          `;
        });
        if (anchorRows[0]?.id !== prevManifestLastRecordId) {
          throw new Error(
            `CHECKPOINT_MISSING_IN_DB: prior lastRecordId '${prevManifestLastRecordId}' does not match seq=${prevManifestLastDbSeq.toString()} in AuditLog`
          );
        }
        lastFetchedSeq = prevManifestLastDbSeq;
      } else {
        const anchorRows = await prisma.$transaction(async (tx) => {
          await tx.$queryRaw`
            SELECT
              set_config('app.current_org_id', ${orgId}, true),
              set_config('app.current_facility_id', ${facilityId}, true)
          `;
          return tx.$queryRaw<Array<{ seq: bigint | number | string }>>`
            SELECT "seq" FROM "AuditLog" WHERE "id" = ${prevManifestLastRecordId} LIMIT 1
          `;
        });
        if (anchorRows.length === 0) {
          throw new Error(
            `CHECKPOINT_MISSING_IN_DB: prior lastRecordId '${prevManifestLastRecordId}' no longer exists in AuditLog`
          );
        }
        lastFetchedSeq = BigInt(anchorRows[0].seq);
      }
    }

    mkdirSync(outDir, { recursive: true });
    const recordsPath = path.join(outDir, "records.jsonl");
    const recordsTmpPath = `${recordsPath}.tmp-${process.pid}-${randomUUID().slice(0, 8)}`;
    const fd = openSync(recordsTmpPath, "w");
    let closed = false;

    const recordsHash = createHash("sha256");
    let prevHash = chainStartAnchor;
    let recordCount = 0;
    let firstSeq: number | null = null;
    let lastSeq: number | null = null;
    let firstRecordId: string | null = null;
    let lastRecordId: string | null = null;
    let firstRecordHash: string | null = null;
    let lastRecordHash: string | null = null;
    let lastWrittenDbSeq: bigint | null = null;

    try {
      // E-M04: True O(batch) constant-memory keyset streaming directly to disk.
      while (true) {
        const batch = await prisma.$transaction(async (tx) => {
          await tx.$queryRaw`
            SELECT
              set_config('app.current_org_id', ${orgId}, true),
              set_config('app.current_facility_id', ${facilityId}, true)
          `;
          return tx.$queryRaw<AuditLogDbRow[]>`
            SELECT "id", "seq", "organizationId", "facilityId", "hashVersion", "actorUserId", "action", "entityType", "entityId", "details", "createdAt"
            FROM "AuditLog"
            WHERE "seq" > ${lastFetchedSeq}
            ORDER BY "seq" ASC
            LIMIT ${BATCH_SIZE}
          `;
        });
        if (batch.length === 0) break;

        for (const row of batch) {
          const seq = startSeq + recordCount;
          const dbSeqBig = BigInt(row.seq);
          const dbSeqStr = dbSeqBig.toString();
          const createdAtIso = normalizeIsoTimestamp(row.createdAt);

          const canonicalPayload = serializeCanonicalAuditPayload(
            {
              id: row.id,
              organizationId: row.organizationId,
              facilityId: row.facilityId,
              hashVersion: exportVersion,
              actorUserId: row.actorUserId,
              action: row.action,
              entityType: row.entityType,
              entityId: row.entityId,
              details: row.details,
              createdAt: createdAtIso,
            },
            exportVersion
          );
          const recordHash = computeAuditRecordHash(
            seq,
            canonicalPayload,
            prevHash,
            exportVersion
          );

          const serialized: SerializedAuditExportRecord = {
            seq,
            dbSeq: dbSeqStr,
            ...(exportVersion === 2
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

          const lineBuf = Buffer.from(`${canonicalizeJson(serialized)}\n`, "utf8");
          writeAllSync(fd, lineBuf);
          recordsHash.update(lineBuf);

          if (recordCount === 0) {
            firstSeq = seq;
            firstRecordId = row.id;
            firstRecordHash = recordHash;
          }
          lastSeq = seq;
          lastRecordId = row.id;
          lastRecordHash = recordHash;
          lastWrittenDbSeq = dbSeqBig;
          prevHash = recordHash;
          recordCount += 1;
        }

        lastFetchedSeq = BigInt(batch[batch.length - 1].seq);
        if (batch.length < BATCH_SIZE) break;
      }

      fsyncSync(fd);
      closeSync(fd);
      closed = true;
    } catch (err) {
      safeCleanup(fd, closed, recordsTmpPath);
      throw err;
    }

    const recordsSha256 = recordsHash.digest("hex");
    const exportId = `audit-${randomUUID()}`;
    const defaultVerificationCommand =
      signing.mode === "ed25519"
        ? `npm run audit:verify -- --dir audit-export-${exportId} --public-key audit-export-${exportId}/public-key.pem --require-signature`
        : signing.mode === "hmac-sha256"
          ? `npm run audit:verify -- --dir audit-export-${exportId} --require-signature`
          : `npm run audit:verify -- --dir audit-export-${exportId} --allow-unsigned`;

    const metadata: AuditExportManifest["metadata"] = {
      exportId,
      exportedAt: normalizeIsoTimestamp(new Date()),
      schemaVersion:
        exportVersion === 2
          ? AUDIT_EXPORT_SCHEMA_VERSION_V2
          : AUDIT_EXPORT_SCHEMA_VERSION,
      ...(exportVersion === 2 ? { hashVersion: 2 as const } : {}),
      chainAlgorithm: "SHA-256",
      ordering: "seq ASC",
      sourceRole: role_name,
      recordCount,
      chainStartAnchor,
      ...(prevManifestLastRecordHash !== null
        ? { predecessorLastRecordHash: prevManifestLastRecordHash }
        : {}),
      ...(lastWrittenDbSeq !== null
        ? { nextExpectedDbSeq: (lastWrittenDbSeq + BigInt(1)).toString() }
        : {}),
      verificationCommand: defaultVerificationCommand,
    };

    const coreIntegrity = {
      firstSeq,
      lastSeq,
      firstRecordId,
      lastRecordId,
      firstRecordHash,
      lastRecordHash,
      recordsSha256,
    };

    const manifestSha256 = computeManifestCoreDigest(metadata, coreIntegrity);
    const digestBuffer = Buffer.from(manifestSha256, "utf8");

    let signature: AuditExportManifest["signature"];
    try {
      if (signing.mode === "ed25519") {
        const sigBytes = sign(null, digestBuffer, signing.privateKeyPem);
        const derivedKeyId =
          signing.keyId ??
          (signing.publicKeyPem
            ? deriveAuditKeyId(signing.publicKeyPem)
            : deriveAuditKeyId(sha256Hex(signing.privateKeyPem)));
        signature = {
          algorithm: "ed25519",
          keyId: derivedKeyId,
          value: sigBytes.toString("base64"),
        };
      } else if (signing.mode === "hmac-sha256") {
        const mac = createHmac("sha256", signing.secret)
          .update(digestBuffer)
          .digest("hex");
        signature = {
          algorithm: "hmac-sha256",
          keyId: signing.keyId ?? deriveAuditKeyId(signing.secret),
          value: mac,
        };
      } else {
        signature = {
          algorithm: "unsigned",
          keyId: null,
          value: null,
        };
      }
    } catch (err) {
      safeCleanup(fd, closed, recordsTmpPath);
      throw err;
    }

    const manifest: AuditExportManifest = {
      metadata,
      integrity: {
        ...coreIntegrity,
        manifestSha256,
      },
      signature,
    };

    // Commit records.jsonl only after signing succeeds; publish manifest.json last.
    try {
      renameSync(recordsTmpPath, recordsPath);
    } catch (err) {
      safeCleanup(fd, closed, recordsTmpPath);
      throw err;
    }
    if (ephemeralPublicKeyPem) {
      writeAtomic(path.join(outDir, "public-key.pem"), ephemeralPublicKeyPem);
    }
    writeAtomic(
      path.join(outDir, "manifest.json"),
      JSON.stringify(manifest, null, 2) + "\n"
    );

    console.log(
      `AUDIT EXPORT OK: exportId=${exportId} role=${role_name} records=${manifest.metadata.recordCount} sig=${manifest.signature.algorithm} keyId=${manifest.signature.keyId ?? "none"} lastHash=${manifest.integrity.lastRecordHash ?? "empty"} outDir=${outDir}`
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
