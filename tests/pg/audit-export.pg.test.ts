import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createPgPrismaClient } from "@/lib/prisma-factory";
import { DEFAULT_FACILITY_ID, DEFAULT_ORG_ID } from "@/lib/tenant";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  verifyAuditExportBundle,
  type AuditExportManifest,
} from "@/lib/audit-export";
import {
  assertSafePgTestDatabaseUrl,
  createTestPrismaClient,
} from "./pg-test-helper";

assertSafePgTestDatabaseUrl();

const ownerUrl = process.env.PG_TEST_DATABASE_URL || process.env.DATABASE_URL!;
const ownerPrisma = createTestPrismaClient();
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "postgres", "db", "hims_postgres"]);

let auditReaderUrl!: string;
const createdAuditIds: string[] = [];
const tempDirs: string[] = [];

function deriveLocalReaderUrl(baseUrl: string, password: string): string {
  const u = new URL(baseUrl);
  u.username = "hims_audit_reader";
  u.password = password;
  return u.toString();
}

function runCli(args: string[], env: Record<string, string | undefined>): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    const child = spawn("npx", ["tsx", ...args], {
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
      shell: true,
    });
    let out = "";
    child.stdout.on("data", (d) => (out += d.toString()));
    child.stderr.on("data", (d) => (out += d.toString()));
    child.on("close", (code) => resolve({ code: code ?? 1, out }));
  });
}

describe("Milestone 03 — Real PostgreSQL Audit Export & Offline CLI Verification (hims_audit_reader)", () => {
  beforeAll(async () => {
    const parsed = new URL(ownerUrl);
    if (process.env.PG_AUDIT_READER_TEST_DATABASE_URL) {
      auditReaderUrl = process.env.PG_AUDIT_READER_TEST_DATABASE_URL;
    } else if (LOCAL_HOSTS.has(parsed.hostname.toLowerCase())) {
      const pw = process.env.PG_LOCAL_AUDIT_PASSWORD || "hims_audit_ci_pass";
      auditReaderUrl = deriveLocalReaderUrl(ownerUrl, pw);
    } else {
      throw new Error(
        "Set PG_AUDIT_READER_TEST_DATABASE_URL when running Milestone 03 PG suite against remote Postgres"
      );
    }

    const ts = Date.now();
    const seeded = await Promise.all([
      ownerPrisma.auditLog.create({
        data: {
          id: `m3-aud-1-${ts}`,
          organizationId: DEFAULT_ORG_ID,
          facilityId: DEFAULT_FACILITY_ID,
          actorUserId: null,
          action: "MILESTONE03_EXPORT_SEED_A",
          entityType: "AuditLog",
          entityId: `m3-ent-${ts}`,
          details: { step: 1, zKey: "alpha", aKey: "beta" },
        },
      }),
      ownerPrisma.auditLog.create({
        data: {
          id: `m3-aud-2-${ts}`,
          organizationId: DEFAULT_ORG_ID,
          facilityId: DEFAULT_FACILITY_ID,
          actorUserId: null,
          action: "MILESTONE03_EXPORT_SEED_B",
          entityType: "Bill",
          entityId: `m3-bill-${ts}`,
          details: { step: 2, amountPaise: 25000, nested: { ok: true, empty: null } },
        },
      }),
    ]);
    createdAuditIds.push(...seeded.map((r) => r.id));
  });

  afterAll(async () => {
    for (const dir of tempDirs) {
      rmSync(dir, { recursive: true, force: true });
    }
    if (createdAuditIds.length > 0) {
      await ownerPrisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
          await tx.auditLog.deleteMany({ where: { id: { in: createdAuditIds } } });
        },
        { maxWait: 10000, timeout: 45000 }
      );
    }
    await ownerPrisma.$disconnect();
  });

  it("exports live AuditLog strictly via hims_audit_reader CLI and passes database-free offline verification + incremental chaining", async () => {
    const outDir1 = mkdtempSync(path.join(tmpdir(), "himss-m3-export1-"));
    const outDir2 = mkdtempSync(path.join(tmpdir(), "himss-m3-export2-"));
    tempDirs.push(outDir1, outDir2);

    // 1. Confirm role separation: hims_audit_reader succeeds on AuditLog SELECT, fails on Patient SELECT
    const readerClient = createPgPrismaClient(auditReaderUrl);
    try {
      const [{ count }] = await readerClient.$transaction(async (tx) => {
        await tx.$queryRaw`
          SELECT
            set_config('app.current_org_id', ${DEFAULT_ORG_ID}, true),
            set_config('app.current_facility_id', ${DEFAULT_FACILITY_ID}, true)
        `;
        return tx.$queryRaw<Array<{ count: number }>>`
          SELECT count(*)::int AS count FROM "AuditLog"
        `;
      });
      expect(count).toBeGreaterThanOrEqual(2);
      await expect(readerClient.$queryRaw`SELECT count(*) FROM "Patient"`).rejects.toThrow(
        /42501|permission denied/i
      );
    } finally {
      await readerClient.$disconnect();
    }

    // 2. Run export CLI strictly with AUDIT_EXPORT_DATABASE_URL (hims_audit_reader)
    const exp1 = await runCli(
      [
        "scripts/export-audit-logs.ts",
        "--org-id",
        DEFAULT_ORG_ID,
        "--facility-id",
        DEFAULT_FACILITY_ID,
        "--out-dir",
        outDir1,
        "--generate-ephemeral-key",
      ],
      {
        AUDIT_EXPORT_DATABASE_URL: auditReaderUrl,
        DATABASE_URL: auditReaderUrl,
      }
    );
    expect(exp1.code, exp1.out).toBe(0);
    expect(exp1.out).toContain("AUDIT EXPORT OK");
    expect(exp1.out).toContain("role=hims_audit_reader");

    // 3. Run independent verifier CLI with ZERO database env vars present
    const ver1 = await runCli(
      [
        "scripts/verify-audit-export.ts",
        "--dir",
        outDir1,
        "--public-key",
        path.join(outDir1, "public-key.pem"),
      ],
      {
        DATABASE_URL: "",
        PG_TEST_DATABASE_URL: "",
        AUDIT_EXPORT_DATABASE_URL: "",
      }
    );
    expect(ver1.code, ver1.out).toBe(0);
    expect(ver1.out).toContain("AUDIT VERIFY OK");

    // 4. Write 1 new AuditLog event and export incremental slice anchored on exp1's manifest
    const extraRow = await ownerPrisma.auditLog.create({
      data: {
        id: `m3-aud-3-${Date.now()}`,
        organizationId: DEFAULT_ORG_ID,
        facilityId: DEFAULT_FACILITY_ID,
        actorUserId: null,
        action: "MILESTONE03_INCREMENTAL_EVENT",
        entityType: "Discharge",
        entityId: "m3-dis-1",
        details: { incremental: true },
      },
    });
    createdAuditIds.push(extraRow.id);

    const exp2 = await runCli(
      [
        "scripts/export-audit-logs.ts",
        "--org-id",
        DEFAULT_ORG_ID,
        "--facility-id",
        DEFAULT_FACILITY_ID,
        "--out-dir",
        outDir2,
        "--prev-manifest",
        path.join(outDir1, "manifest.json"),
        "--generate-ephemeral-key",
      ],
      {
        AUDIT_EXPORT_DATABASE_URL: auditReaderUrl,
        DATABASE_URL: auditReaderUrl,
      }
    );
    expect(exp2.code, exp2.out).toBe(0);

    const m1 = JSON.parse(readFileSync(path.join(outDir1, "manifest.json"), "utf8")) as AuditExportManifest;
    const m2 = JSON.parse(readFileSync(path.join(outDir2, "manifest.json"), "utf8")) as AuditExportManifest;
    expect(m2.metadata.chainStartAnchor).toBe(m1.integrity.lastRecordHash);
    expect(m2.metadata.recordCount).toBeGreaterThanOrEqual(1);

    // R1: standalone non-genesis CLI verification without predecessor fails closed
    const ver2Isolated = await runCli(
      [
        "scripts/verify-audit-export.ts",
        "--dir",
        outDir2,
        "--public-key",
        path.join(outDir2, "public-key.pem"),
      ],
      { DATABASE_URL: "", PG_TEST_DATABASE_URL: "", AUDIT_EXPORT_DATABASE_URL: "" }
    );
    expect(ver2Isolated.code, ver2Isolated.out).toBe(1);
    expect(ver2Isolated.out).toContain("NON_GENESIS_PAGE_UNVERIFIED");

    // Passing --prev-manifest provides the predecessor anchor cleanly offline
    const ver2 = await runCli(
      [
        "scripts/verify-audit-export.ts",
        "--dir",
        outDir2,
        "--prev-manifest",
        path.join(outDir1, "manifest.json"),
        "--public-key",
        path.join(outDir2, "public-key.pem"),
      ],
      { DATABASE_URL: "", PG_TEST_DATABASE_URL: "", AUDIT_EXPORT_DATABASE_URL: "" }
    );
    expect(ver2.code, ver2.out).toBe(0);

    // 5. Mutate exported JSONL file on disk and verify offline verifier exits non-zero cleanly
    const jsonlPath = path.join(outDir1, "records.jsonl");
    const pubPem = readFileSync(path.join(outDir1, "public-key.pem"), "utf8");
    const originalContent = readFileSync(jsonlPath, "utf8");
    const tamperedContent = originalContent.replace("MILESTONE03_EXPORT_SEED_A", "MILESTONE03_TAMPERED");
    writeFileSync(jsonlPath, tamperedContent, "utf8");

    const tamperedCheck = verifyAuditExportBundle({
      jsonlContent: tamperedContent,
      manifest: m1,
      publicKeyPem: pubPem,
    });
    expect(tamperedCheck.valid).toBe(false);
    expect(tamperedCheck.errors.join(" ")).toContain("RECORD_HASH_MISMATCH");

    const verTamperCli = await runCli(
      [
        "scripts/verify-audit-export.ts",
        "--dir",
        outDir1,
        "--public-key",
        path.join(outDir1, "public-key.pem"),
      ],
      { DATABASE_URL: "", PG_TEST_DATABASE_URL: "", AUDIT_EXPORT_DATABASE_URL: "" }
    );
    expect(verTamperCli.code).toBe(1);
    expect(verTamperCli.out).toContain("AUDIT VERIFY FAILED");
  });
});
