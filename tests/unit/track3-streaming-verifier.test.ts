import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildAuditExportBundle,
  generateEd25519AuditKeypair,
} from "@/lib/audit-export";

const TSX_CLI = path.join(process.cwd(), "node_modules/tsx/dist/cli.mjs");
const VERIFIER_SCRIPT = path.join(process.cwd(), "scripts/verify-audit-export.ts");

function runVerifier(args: string[], env: Record<string, string | undefined> = {}) {
  try {
    const stdout = execFileSync(process.execPath, [TSX_CLI, VERIFIER_SCRIPT, ...args], {
      encoding: "utf8",
      env: {
        ...process.env,
        DATABASE_URL: "",
        MIGRATION_DATABASE_URL: "",
        AUDIT_EXPORT_DATABASE_URL: "",
        ...env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { exitCode: 0, stdout, stderr: "" };
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    return {
      exitCode: e.status ?? 1,
      stdout: String(e.stdout ?? ""),
      stderr: String(e.stderr ?? ""),
    };
  }
}

describe("Track 3 T3.3 — E-M04 streaming offline audit verifier", () => {
  it("verifies a large UTF-8 v2 Ed25519 bundle (>64KB chunk boundary with ₹/Devanagari) and rejects tampering & unsigned manifests", () => {
    const tmpDir = mkdtempSync(path.join(os.tmpdir(), "himss-t33-verify-"));
    try {
      const keys = generateEd25519AuditKeypair();
      // Build >160 KB of records spanning multiple 64 KB stream chunks with multibyte UTF-8 chars
      const records = Array.from({ length: 180 }, (_, idx) => ({
        id: `aud_stream_${String(idx).padStart(4, "0")}`,
        dbSeq: BigInt(idx + 1),
        organizationId: "org_default",
        facilityId: "fac_default",
        hashVersion: 2 as const,
        actorUserId: "usr_admin",
        action: "BILL_UPDATED",
        entityType: "Bill",
        entityId: `bil_${idx}`,
        details: {
          note: `रोगी शुल्क ₹${1000 + idx}.00 — ${"अस्पताल-परीक्षण-".repeat(40)}`,
        },
        createdAt: new Date(Date.UTC(2026, 11, 23, 0, 0, idx)),
      }));

      const bundle = buildAuditExportBundle(records, {
        exportId: "t33-stream-ed25519",
        ordering: "seq ASC",
        hashVersion: 2,
        signing: {
          mode: "ed25519",
          privateKeyPem: keys.privateKeyPem,
          publicKeyPem: keys.publicKeyPem,
        },
      });
      expect(Buffer.byteLength(bundle.jsonlContent, "utf8")).toBeGreaterThan(150_000);

      writeFileSync(path.join(tmpDir, "records.jsonl"), bundle.jsonlContent, "utf8");
      writeFileSync(path.join(tmpDir, "manifest.json"), JSON.stringify(bundle.manifest, null, 2), "utf8");
      writeFileSync(path.join(tmpDir, "public-key.pem"), keys.publicKeyPem, "utf8");

      const okRes = runVerifier([
        "--dir",
        tmpDir,
        "--public-key",
        path.join(tmpDir, "public-key.pem"),
        "--require-signature",
      ]);
      expect(okRes.exitCode, okRes.stderr).toBe(0);
      expect(okRes.stdout).toContain("AUDIT VERIFY OK");
      expect(okRes.stdout).toContain("verifiedRecords=180");

      // P2-5: co-located public-key.pem must NOT be silently auto-trusted without --public-key or --trust-bundle-key
      const noKeyRes = runVerifier(["--dir", tmpDir]);
      expect(noKeyRes.exitCode).not.toBe(0);
      expect(noKeyRes.stderr).toContain("MISSING_PUBLIC_KEY");

      const trustFlagRes = runVerifier(["--dir", tmpDir, "--trust-bundle-key"]);
      expect(trustFlagRes.exitCode, trustFlagRes.stderr).toBe(0);

      // P2-7: invalid raw UTF-8 byte fails closed with INVALID_UTF8
      const badUtf8Dir = path.join(tmpDir, "bad-utf8");
      mkdirSync(badUtf8Dir, { recursive: true });
      writeFileSync(path.join(badUtf8Dir, "records.jsonl"), Buffer.from([0x7b, 0xff, 0x7d, 0x0a]));
      writeFileSync(path.join(badUtf8Dir, "manifest.json"), JSON.stringify(bundle.manifest, null, 2), "utf8");
      const utf8Res = runVerifier([
        "--dir",
        badUtf8Dir,
        "--public-key",
        path.join(tmpDir, "public-key.pem"),
        "--require-signature",
      ]);
      expect(utf8Res.exitCode).not.toBe(0);
      expect(utf8Res.stderr).toContain("INVALID_UTF8");

      // Tamper a single trailing space byte — must fail RECORDS_DIGEST_MISMATCH + RECORD_COUNT_MISMATCH
      writeFileSync(path.join(tmpDir, "records.jsonl"), `${bundle.jsonlContent} `, "utf8");
      const badRes = runVerifier([
        "--dir",
        tmpDir,
        "--public-key",
        path.join(tmpDir, "public-key.pem"),
        "--require-signature",
      ]);
      expect(badRes.exitCode).not.toBe(0);
      expect(badRes.stderr).toContain("RECORDS_DIGEST_MISMATCH");

      // Unsigned bundle rejected by default, accepted with --allow-unsigned
      const unsignedBundle = buildAuditExportBundle(records.slice(0, 3), {
        exportId: "t33-stream-unsigned",
        ordering: "seq ASC",
        hashVersion: 2,
        signing: { mode: "unsigned" },
      });
      const unsDir = path.join(tmpDir, "unsigned");
      mkdirSync(unsDir, { recursive: true });
      writeFileSync(path.join(unsDir, "records.jsonl"), unsignedBundle.jsonlContent, "utf8");
      writeFileSync(
        path.join(unsDir, "manifest.json"),
        JSON.stringify(unsignedBundle.manifest, null, 2),
        "utf8"
      );

      expect(runVerifier(["--dir", unsDir]).exitCode).not.toBe(0);
      const allowRes = runVerifier(["--dir", unsDir, "--allow-unsigned"]);
      expect(allowRes.exitCode, allowRes.stderr).toBe(0);
      expect(allowRes.stdout).toContain("level=hash-chain-only");
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
