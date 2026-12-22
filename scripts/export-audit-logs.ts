/**
 * Exports deterministic SHA-256 hash-chained AuditLog records and a signed
 * integrity manifest using strictly the least-privilege `hims_audit_reader` role.
 *
 * Usage:
 *   npm run audit:export -- --out-dir ./audit-exports/latest --generate-ephemeral-key
 *   AUDIT_EXPORT_DATABASE_URL="..." AUDIT_SIGNING_PRIVATE_KEY_PEM="..." npm run audit:export -- --out-dir ./exports
 */
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { createPgPrismaClient } from "../src/lib/prisma-factory";
import {
  AUDIT_GENESIS_PREV_HASH,
  buildAuditExportBundle,
  generateEd25519AuditKeypair,
  type AuditExportManifest,
  type AuditSigningConfig,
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
  const privateKeyFile = getArg("--private-key");
  const publicKeyFile = getArg("--public-key");
  const orgId = (getArg("--org-id") || process.env.EXPORT_ORG_ID || "").trim();
  const facilityId = (getArg("--facility-id") || process.env.EXPORT_FACILITY_ID || "").trim();
  const allowNonReader = hasFlag("--allow-non-reader-dev");
  const ephemeralKeys = hasFlag("--generate-ephemeral-key");

  if (!orgId || !facilityId) {
    throw new Error(
      "Explicit tenant scope required: pass --org-id and --facility-id (or EXPORT_ORG_ID / EXPORT_FACILITY_ID)"
    );
  }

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
    let prevManifestLastDbSeq: bigint | null = null;

    if (prevCheckpointPath) {
      const prevManifest = JSON.parse(
        readFileSync(path.resolve(process.cwd(), prevCheckpointPath), "utf8")
      ) as AuditExportManifest;
      if (prevManifest.integrity.lastRecordHash) {
        chainStartAnchor = prevManifest.integrity.lastRecordHash;
      }
      if (prevManifest.integrity.lastSeq !== null) {
        startSeq = prevManifest.integrity.lastSeq + 1;
      }
      prevManifestLastRecordId = prevManifest.integrity.lastRecordId ?? null;
      const rawLastDbSeq = (prevManifest.integrity as { lastDbSeq?: string | number | null }).lastDbSeq;
      if (rawLastDbSeq !== undefined && rawLastDbSeq !== null && /^\d+$/.test(String(rawLastDbSeq))) {
        prevManifestLastDbSeq = BigInt(rawLastDbSeq);
      }
    }

    // E-M04: Keyset-paginated read in bounded batches (starts directly at prior checkpoint seq when present)
    const BATCH_SIZE = 2000;
    const rows: Array<{
      id: string;
      seq: bigint | number;
      organizationId: string | null;
      facilityId: string | null;
      hashVersion: number;
      actorUserId: string | null;
      action: string;
      entityType: string;
      entityId: string;
      details: unknown;
      createdAt: Date;
    }> = [];
    let lastFetchedSeq = BigInt(0);
    let checkpointVerifiedBySeq = false;
    if (prevManifestLastDbSeq !== null && prevManifestLastRecordId) {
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
      checkpointVerifiedBySeq = true;
    }

    while (true) {
      const batch = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`
          SELECT
            set_config('app.current_org_id', ${orgId}, true),
            set_config('app.current_facility_id', ${facilityId}, true)
        `;
        return tx.$queryRaw<typeof rows>`
          SELECT "id", "seq", "organizationId", "facilityId", "hashVersion", "actorUserId", "action", "entityType", "entityId", "details", "createdAt"
          FROM "AuditLog"
          WHERE "seq" > ${lastFetchedSeq}
          ORDER BY "seq" ASC
          LIMIT ${BATCH_SIZE}
        `;
      });
      if (batch.length === 0) break;
      rows.push(...batch);
      lastFetchedSeq = BigInt(batch[batch.length - 1].seq);
      if (batch.length < BATCH_SIZE) break;
    }

    // Note: if incremental checkpoint had no lastDbSeq, verify & slice strictly after lastRecordId (fail closed if missing)
    let filteredRows = rows;
    if (prevManifestLastRecordId && !checkpointVerifiedBySeq) {
      const lastIdx = rows.findIndex((r) => r.id === prevManifestLastRecordId);
      if (lastIdx >= 0) {
        filteredRows = rows.slice(lastIdx + 1);
      } else {
        throw new Error(
          `CHECKPOINT_MISSING_IN_DB: prior lastRecordId '${prevManifestLastRecordId}' no longer exists in AuditLog`
        );
      }
    }

    let signing: AuditSigningConfig;
    let ephemeralPublicKeyPem: string | null = null;

    const envPriv = process.env.AUDIT_SIGNING_PRIVATE_KEY_PEM;
    const envPub = process.env.AUDIT_SIGNING_PUBLIC_KEY_PEM;
    const envHmac = process.env.AUDIT_EXPORT_HMAC_KEY;

    if (privateKeyFile) {
      const priv = readFileSync(path.resolve(process.cwd(), privateKeyFile), "utf8");
      const pub = publicKeyFile
        ? readFileSync(path.resolve(process.cwd(), publicKeyFile), "utf8")
        : envPub;
      signing = { mode: "ed25519", privateKeyPem: priv, publicKeyPem: pub };
    } else if (envPriv) {
      signing = { mode: "ed25519", privateKeyPem: envPriv, publicKeyPem: envPub };
    } else if (envHmac) {
      signing = { mode: "hmac-sha256", secret: envHmac };
    } else if (ephemeralKeys) {
      const kp = generateEd25519AuditKeypair();
      signing = { mode: "ed25519", privateKeyPem: kp.privateKeyPem, publicKeyPem: kp.publicKeyPem, keyId: kp.keyId };
      ephemeralPublicKeyPem = kp.publicKeyPem;
    } else {
      throw new Error(
        "Missing external signing key (provide --private-key, AUDIT_SIGNING_PRIVATE_KEY_PEM, AUDIT_EXPORT_HMAC_KEY, or --generate-ephemeral-key for verification drills)"
      );
    }

    const exportId = `audit-${randomUUID()}`;
    const exportVersion = getArg("--hash-version") === "1" ? 1 : 2;
    const bundle = buildAuditExportBundle(
      filteredRows.map((r) => ({
        ...r,
        dbSeq: Number(r.seq),
        hashVersion: exportVersion,
      })),
      {
        exportId,
        sourceRole: role_name,
        chainStartAnchor,
        startSeq,
        ordering: "seq ASC",
        hashVersion: exportVersion,
        signing,
      }
    );

    const writeAtomic = (targetPath: string, contents: string) => {
      const tmpPath = `${targetPath}.tmp-${process.pid}-${randomUUID().slice(0, 8)}`;
      const fd = openSync(tmpPath, "w");
      let closed = false;
      try {
        writeSync(fd, contents, 0, "utf8");
        fsyncSync(fd);
        closeSync(fd);
        closed = true;
        renameSync(tmpPath, targetPath);
      } catch (err) {
        if (!closed) {
          try {
            closeSync(fd);
          } catch {
            // ignore close failure
          }
        }
        try {
          unlinkSync(tmpPath);
        } catch {
          // ignore cleanup failure
        }
        throw err;
      }
    };

    mkdirSync(outDir, { recursive: true });
    writeAtomic(path.join(outDir, "records.jsonl"), bundle.jsonlContent);
    writeAtomic(
      path.join(outDir, "manifest.json"),
      JSON.stringify(bundle.manifest, null, 2) + "\n"
    );
    if (ephemeralPublicKeyPem) {
      writeAtomic(path.join(outDir, "public-key.pem"), ephemeralPublicKeyPem);
    }

    console.log(
      `AUDIT EXPORT OK: exportId=${exportId} role=${role_name} records=${bundle.manifest.metadata.recordCount} sig=${bundle.manifest.signature.algorithm} keyId=${bundle.manifest.signature.keyId ?? "none"} lastHash=${bundle.manifest.integrity.lastRecordHash ?? "empty"} outDir=${outDir}`
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
