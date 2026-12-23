/**
 * Offline, database-free verifier for tamper-evident HIMSS AuditLog export bundles.
 * Never connects to PostgreSQL or requires DB credentials.
 *
 * Usage:
 *   npm run audit:verify -- --dir ./audit-exports/latest --public-key ./audit-exports/latest/public-key.pem
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  AUDIT_GENESIS_PREV_HASH,
  verifyAuditExportBundle,
  type AuditCheckpointExpectation,
  type AuditExportManifest,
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

function main() {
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

  const jsonlContent = readFileSync(jsonlPath, "utf8");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as AuditExportManifest;

  const requireSig = hasFlag("--require-signature");
  const publicKeyPem =
    process.env.AUDIT_SIGNING_PUBLIC_KEY_PEM ||
    (resolvedExplicitPubKey
      ? readFileSync(resolvedExplicitPubKey, "utf8")
      : !requireSig && resolvedDefaultPubKey
        ? readFileSync(resolvedDefaultPubKey, "utf8")
        : undefined);
  const hmacSecret = process.env.AUDIT_EXPORT_HMAC_KEY;

  let checkpoint: AuditCheckpointExpectation | undefined;
  if (checkpointPath) {
    const cpRaw = JSON.parse(
      readFileSync(path.resolve(process.cwd(), checkpointPath), "utf8")
    ) as AuditCheckpointExpectation;
    checkpoint = cpRaw;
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

  const result = verifyAuditExportBundle({
    jsonlContent,
    manifest,
    publicKeyPem,
    hmacSecret,
    allowUnsigned: hasFlag("--allow-unsigned"),
    requireSignature: hasFlag("--require-signature"),
    checkpoint,
  });

  if (!result.valid) {
    console.error("AUDIT VERIFY FAILED:");
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log(
    `AUDIT VERIFY OK: exportId=${manifest.metadata.exportId} level=${result.level} verifiedRecords=${result.verifiedRecords} firstHash=${result.firstRecordHash ?? "empty"} lastHash=${result.lastRecordHash ?? "empty"} recordsSha256=${result.recordsSha256}`
  );
}

main();
