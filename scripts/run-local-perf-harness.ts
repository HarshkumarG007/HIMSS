/**
 * Self-contained local Performance Laboratory orchestrator.
 * Provisions an isolated ephemeral PostgreSQL 18 instance (port 55433), deploys
 * migrations, enforces least-privilege (`hims_app`), seeds synthetic baseline,
 * launches compiled `next start`, runs `scripts/perf-lab.ts` (`10->25->50->100->150` VUs
 * + contention bursts), and verifies database invariants + offline audit exports cleanly.
 *
 * Usage:
 *   npm run perf:local
 */
import { appendFileSync, existsSync, mkdirSync, openSync, closeSync, rmSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import os from "node:os";

const PG_BIN = process.env.PG_BIN_DIR || "C:\\Program Files\\PostgreSQL\\18\\bin";
const PG_PORT = 55433;
const PG_DIR = path.join(os.tmpdir(), "himss-pg18-perf-lab");
const NEXT_PORT = 3199;
const BASE_URL = `http://127.0.0.1:${NEXT_PORT}`;

const OWNER_URL = `postgresql://postgres@127.0.0.1:${PG_PORT}/himss_perf?sslmode=disable`;
const APP_URL = `postgresql://hims_app:hims_app_ci_pass@127.0.0.1:${PG_PORT}/himss_perf?sslmode=disable`;
const AUDIT_URL = `postgresql://hims_audit_reader:hims_audit_ci_pass@127.0.0.1:${PG_PORT}/himss_perf?sslmode=disable`;

function runSyncOrThrow(cmd: string, args: string[], extraEnv: Record<string, string> = {}) {
  const res = spawnSync(cmd, args, {
    env: { ...process.env, ...extraEnv },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    shell: process.platform === "win32" && !cmd.endsWith(".exe"),
  });
  if (res.status !== 0) {
    throw new Error(`Command failed (${cmd} ${args.join(" ")}):\n${res.stdout}\n${res.stderr}`);
  }
  return res.stdout;
}

function runStreamingCapture(cmd: string, args: string[], extraEnv: Record<string, string> = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      env: { ...process.env, ...extraEnv },
      stdio: ["ignore", "pipe", "pipe"],
      shell: process.platform === "win32" && !cmd.endsWith(".exe"),
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.stderr.on("data", (d) => {
      const s = d.toString();
      stderr += s;
      process.stderr.write(s);
    });
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`Command failed (${cmd} ${args.join(" ")}, exit=${code}):\n${stdout}\n${stderr}`));
      } else {
        resolve(stdout);
      }
    });
  });
}

async function waitForHealth(url: string, timeoutMs = 30_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${url}/api/health`);
      if (r.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error("Timed out waiting for local Next.js perf server");
}

async function main() {
  if (!existsSync(path.join(PG_BIN, "initdb.exe"))) {
    throw new Error(`PostgreSQL binaries not found at ${PG_BIN}`);
  }

  if (existsSync(PG_DIR)) {
    try {
      spawnSync(path.join(PG_BIN, "pg_ctl.exe"), ["-D", PG_DIR, "stop", "-m", "immediate"], {
        stdio: "ignore",
      });
    } catch {
      // ignore if not running
    }
    rmSync(PG_DIR, { recursive: true, force: true });
  }
  mkdirSync(PG_DIR, { recursive: true });

  console.error("[HARNESS] Initializing isolated Postgres 18.6 cluster...");
  runSyncOrThrow(path.join(PG_BIN, "initdb.exe"), [
    "-D",
    PG_DIR,
    "-U",
    "postgres",
    "-A",
    "trust",
    "-E",
    "UTF8",
    "--no-locale",
  ]);
  appendFileSync(
    path.join(PG_DIR, "postgresql.conf"),
    `\nport = ${PG_PORT}\nunix_socket_directories = ''\nmax_connections = 100\nlisten_addresses = '127.0.0.1'\n`
  );
  // Note: pg_ctl must NOT inherit stdout/stderr pipes on Windows (postgres.exe keeps pipe handles open)
  const pgStart = spawnSync(
    path.join(PG_BIN, "pg_ctl.exe"),
    ["-D", PG_DIR, "-l", path.join(PG_DIR, "pg.log"), "start"],
    { stdio: "ignore" }
  );
  if (pgStart.status !== 0) {
    throw new Error(`pg_ctl start failed (exit=${pgStart.status})`);
  }

  let server: ReturnType<typeof spawn> | null = null;
  let serverLogFd: number | null = null;
  try {
    runSyncOrThrow(path.join(PG_BIN, "psql.exe"), [
      "-h",
      "127.0.0.1",
      "-p",
      String(PG_PORT),
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-c",
      "CREATE DATABASE himss_perf;",
    ]);

    const ownerEnv = {
      DATABASE_URL: OWNER_URL,
      MIGRATION_DATABASE_URL: OWNER_URL,
    };

    console.error("[HARNESS] Applying 8 Prisma migrations, least-privilege roles & synthetic seed...");
    runSyncOrThrow("npx", ["prisma", "migrate", "deploy"], ownerEnv);
    runSyncOrThrow("npx", ["tsx", "scripts/apply-privilege-separation.ts", "--create-local-roles"], ownerEnv);
    runSyncOrThrow("npm", ["run", "verify:pg-objects"], ownerEnv);
    runSyncOrThrow("npm", ["run", "verify:privileges"], ownerEnv);
    runSyncOrThrow("npx", ["prisma", "db", "seed"], ownerEnv);

    console.error("[HARNESS] Starting compiled Next.js server strictly under hims_app...");
    serverLogFd = openSync(path.join(PG_DIR, "next-server.log"), "a");
    server = spawn(
      process.execPath,
      [path.resolve(process.cwd(), "node_modules/next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", String(NEXT_PORT)],
      {
        env: {
          ...process.env,
          DATABASE_URL: APP_URL,
          AUTH_SECRET: "perf-lab-only-secret-at-least-32-characters-long",
          NODE_ENV: "production",
        },
        stdio: ["ignore", serverLogFd, serverLogFd],
      }
    );

    await waitForHealth(BASE_URL);
    console.error(`[HARNESS] Next.js server PID=${server.pid} ready; running stepped workload...`);

    const perfJsonOut = await runStreamingCapture("npx", ["tsx", "scripts/perf-lab.ts"], {
      BASE_URL,
      PG_TELEMETRY_URL: OWNER_URL,
      PERF_TARGET_PID: String(server.pid),
    });

    console.error("[HARNESS] Verifying post-load PostgreSQL invariants & tamper-evident AuditLog export...");
    const invariantsOut = runSyncOrThrow("npm", ["run", "verify:invariants"], { DATABASE_URL: APP_URL });
    const privOut = runSyncOrThrow("npm", ["run", "verify:privileges"], ownerEnv);

    const exportDir = path.join(PG_DIR, "audit-export-post-perf");
    runSyncOrThrow(
      "npx",
      ["tsx", "scripts/export-audit-logs.ts", "--out-dir", exportDir, "--generate-ephemeral-key"],
      { AUDIT_EXPORT_DATABASE_URL: AUDIT_URL, DATABASE_URL: AUDIT_URL }
    );
    const auditVerifyOut = runSyncOrThrow(
      "npx",
      [
        "tsx",
        "scripts/verify-audit-export.ts",
        "--dir",
        exportDir,
        "--public-key",
        path.join(exportDir, "public-key.pem"),
      ],
      { DATABASE_URL: "", AUDIT_EXPORT_DATABASE_URL: "" }
    );

    const parsedPerf = JSON.parse(perfJsonOut);
    parsedPerf.postLoadVerification = {
      invariants: invariantsOut.trim().split("\n").pop(),
      privileges: privOut.trim().split("\n").pop(),
      auditChainVerify: auditVerifyOut.trim().split("\n").pop(),
    };

    const reportPath = path.join(PG_DIR, "perf-report.json");
    writeFileSync(reportPath, JSON.stringify(parsedPerf, null, 2), "utf8");
    console.log(JSON.stringify(parsedPerf, null, 2));
  } finally {
    if (server?.pid) {
      if (process.platform === "win32") {
        spawnSync("taskkill", ["/pid", String(server.pid), "/T", "/F"], { stdio: "ignore" });
      } else {
        server.kill("SIGTERM");
      }
    }
    if (serverLogFd !== null) {
      try {
        closeSync(serverLogFd);
      } catch {
        // ignore
      }
    }
    spawnSync(path.join(PG_BIN, "pg_ctl.exe"), ["-D", PG_DIR, "stop", "-m", "immediate"], {
      stdio: "ignore",
    });
    await new Promise((r) => setTimeout(r, 600));
    try {
      rmSync(PG_DIR, { recursive: true, force: true });
    } catch {
      // ignore lingering Windows handle on temp directory
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
