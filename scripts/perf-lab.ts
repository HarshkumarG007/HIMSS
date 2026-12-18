/**
 * Reproducible Stepped Concurrency & Contention Performance Laboratory Runner.
 * Target ONLY isolated non-production deployments/local instances.
 *
 * Usage:
 *   BASE_URL=http://127.0.0.1:3199 PG_TELEMETRY_URL=postgresql://... npm run perf:run
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "../src/generated/prisma/client";
import { createPgPrismaClient } from "../src/lib/prisma-factory";
import {
  summarizeStageMetrics,
  type PostgresTelemetrySnapshot,
  type ProcessTelemetrySample,
  type StageReport,
  type StageSample,
} from "../src/lib/perf-metrics";

const BASE_URL = (process.env.BASE_URL || "http://127.0.0.1:3199").replace(/\/$/, "");
const PG_TELEMETRY_URL = process.env.PG_TELEMETRY_URL || process.env.DATABASE_URL;
const TARGET_PID = process.env.PERF_TARGET_PID ? Number(process.env.PERF_TARGET_PID) : null;

if (/himss-portal\.vercel\.app/i.test(BASE_URL)) {
  throw new Error(`REFUSED: perf-lab must never target production URL (${BASE_URL})`);
}

function cookieFromSetCookie(res: Response): string {
  const arr = res.headers.getSetCookie
    ? res.headers.getSetCookie()
    : [res.headers.get("set-cookie")].filter(Boolean);
  return arr
    .filter((c): c is string => typeof c === "string" && c.length > 0)
    .map((c) => c.split(";")[0])
    .filter((p) => p.includes("="))
    .join("; ");
}

async function httpJson<T>(
  method: string,
  path: string,
  options: { cookie?: string; body?: unknown; headers?: Record<string, string> } = {}
): Promise<{ status: number; durationMs: number; json: { data?: T; error?: unknown }; headers: Headers }> {
  const started = performance.now();
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      Origin: BASE_URL,
      ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(options.cookie ? { Cookie: options.cookie } : {}),
      ...(options.headers ?? {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const text = await res.text();
  const durationMs = performance.now() - started;
  let json: { data?: T; error?: unknown } = {};
  try {
    json = JSON.parse(text) as { data?: T; error?: unknown };
  } catch {
    // non-json response
  }
  return { status: res.status, durationMs, json, headers: res.headers };
}

async function samplePostgres(prisma: PrismaClient): Promise<PostgresTelemetrySnapshot> {
  const [activity, locks, dbStats, settings] = await Promise.all([
    prisma.$queryRaw<
      Array<{
        active_conn: number;
        idle_conn: number;
        idle_in_tx: number;
        total_conn: number;
      }>
    >`
      SELECT
        count(*) FILTER (WHERE state = 'active')::int AS active_conn,
        count(*) FILTER (WHERE state = 'idle')::int AS idle_conn,
        count(*) FILTER (WHERE state LIKE 'idle in transaction%')::int AS idle_in_tx,
        count(*)::int AS total_conn
      FROM pg_stat_activity
      WHERE datname = current_database()
    `,
    prisma.$queryRaw<Array<{ waiting_locks: number }>>`
      SELECT count(*)::int AS waiting_locks
      FROM pg_locks
      WHERE NOT granted
    `,
    prisma.$queryRaw<Array<{ deadlocks: number; commits: number; rollbacks: number }>>`
      SELECT
        COALESCE(deadlocks, 0)::int AS deadlocks,
        COALESCE(xact_commit, 0)::int AS commits,
        COALESCE(xact_rollback, 0)::int AS rollbacks
      FROM pg_stat_database
      WHERE datname = current_database()
    `,
    prisma.$queryRaw<Array<{ max_conn: number }>>`
      SELECT current_setting('max_connections')::int AS max_conn
    `,
  ]);

  return {
    activeConnections: activity[0]?.active_conn ?? 0,
    idleConnections: activity[0]?.idle_conn ?? 0,
    idleInTransaction: activity[0]?.idle_in_tx ?? 0,
    waitingLocks: locks[0]?.waiting_locks ?? 0,
    totalConnections: activity[0]?.total_conn ?? 0,
    maxConnections: settings[0]?.max_conn ?? 100,
    deadlocks: dbStats[0]?.deadlocks ?? 0,
    commits: dbStats[0]?.commits ?? 0,
    rollbacks: dbStats[0]?.rollbacks ?? 0,
  };
}

function startProcessMonitor(pid: number): {
  stop: () => Promise<ProcessTelemetrySample[]>;
} {
  const samples: ProcessTelemetrySample[] = [];
  const startWall = performance.now();

  if (process.platform === "win32") {
    const psCmd = `while ($true) { $p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if (-not $p) { break }; "$($p.WorkingSet64),$($p.TotalProcessorTime.TotalSeconds)"; Start-Sleep -Milliseconds 400 }`;
    const child = spawn("powershell.exe", ["-NoProfile", "-Command", psCmd], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    let buf = "";
    child.stdout.on("data", (chunk) => {
      buf += chunk.toString();
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() ?? "";
      for (const line of lines) {
        const [wsStr, cpuStr] = line.trim().split(",");
        const ws = Number(wsStr);
        const cpu = Number(cpuStr);
        if (Number.isFinite(ws) && Number.isFinite(cpu)) {
          samples.push({
            rssMb: ws / (1024 * 1024),
            cpuSeconds: cpu,
            wallMs: performance.now() - startWall,
          });
        }
      }
    });
    return {
      stop: async () => {
        child.kill();
        return samples;
      },
    };
  }

  return { stop: async () => samples };
}

async function runStage(params: {
  name: string;
  virtualUsers: number;
  durationMs: number;
  cookie: string;
  doctor: { id: string; department: string };
  patientIds: string[];
  billIds: string[];
  telemetryPrisma: PrismaClient | null;
  seqOffset: { value: number };
}): Promise<StageReport> {
  const samples: StageSample[] = [];
  const pgSnapshots: PostgresTelemetrySnapshot[] = [];

  const pgStart = params.telemetryPrisma
    ? await samplePostgres(params.telemetryPrisma).catch(() => null)
    : null;
  if (pgStart) pgSnapshots.push(pgStart);

  let stopSampling = false;
  const pgTimer = params.telemetryPrisma
    ? setInterval(() => {
        if (stopSampling || !params.telemetryPrisma) return;
        void samplePostgres(params.telemetryPrisma)
          .then((s) => pgSnapshots.push(s))
          .catch(() => undefined);
      }, 450)
    : null;

  const procMonitor = TARGET_PID ? startProcessMonitor(TARGET_PID) : null;
  const stageStarted = performance.now();
  const stopAt = stageStarted + params.durationMs;

  const workers = Array.from({ length: params.virtualUsers }, async (_, vuIdx) => {
    while (performance.now() < stopAt) {
      const iterSeq = ++params.seqOffset.value;
      const roll = Math.random();

      try {
        if (roll < 0.45) {
          const paths = [
            "/api/patients?q=a&limit=20",
            "/api/bills?limit=20",
            "/api/appointments?limit=20",
            "/api/dashboard",
          ];
          const res = await httpJson("GET", paths[iterSeq % paths.length], {
            cookie: params.cookie,
          });
          samples.push({ durationMs: res.durationMs, status: res.status });
        } else if (roll < 0.65) {
          const phoneTail = String(10000000 + ((iterSeq * 37 + vuIdx) % 89999999));
          const res = await httpJson("POST", "/api/patients", {
            cookie: params.cookie,
            body: {
              fullName: `Perf Patient ${iterSeq}`,
              ageYears: 34,
              gender: iterSeq % 2 === 0 ? "FEMALE" : "MALE",
              phone: `+91-98${phoneTail}`,
              address: `${(iterSeq % 900) + 10} Perf Avenue`,
              emergencyContactName: "Perf Guardian",
              emergencyContactPhone: "+91-98000-00011",
            },
          });
          samples.push({
            durationMs: res.durationMs,
            status: res.status,
            expectedContention: res.status === 409,
          });
        } else if (roll < 0.85) {
          const slotMs = Date.now() + 172_800_000 + iterSeq * 60_000;
          const res = await httpJson("POST", "/api/appointments", {
            cookie: params.cookie,
            body: {
              patientId: params.patientIds[iterSeq % params.patientIds.length],
              doctorId: params.doctor.id,
              department: params.doctor.department,
              scheduledAt: new Date(slotMs).toISOString(),
              reason: "Performance benchmark OPD slot",
            },
          });
          samples.push({
            durationMs: res.durationMs,
            status: res.status,
            expectedContention: res.status === 409,
          });
        } else if (roll < 0.95) {
          const targetBill = params.billIds[vuIdx % params.billIds.length];
          const res = await httpJson("POST", `/api/bills/${targetBill}/payments`, {
            cookie: params.cookie,
            headers: { "Idempotency-Key": `perf_pay_${iterSeq}_${vuIdx}` },
            body: {
              amountPaise: 100,
              mode: "UPI",
              reference: `PERF-${iterSeq}`,
            },
          });
          samples.push({
            durationMs: res.durationMs,
            status: res.status,
            expectedContention: res.status === 409,
          });
        } else {
          const res = await httpJson("GET", "/api/health");
          samples.push({ durationMs: res.durationMs, status: res.status });
        }
      } catch {
        samples.push({ durationMs: performance.now() - stageStarted, status: 599 });
      }
    }
  });

  await Promise.all(workers);
  const elapsedMs = performance.now() - stageStarted;
  stopSampling = true;
  if (pgTimer) clearInterval(pgTimer);

  const pgEnd = params.telemetryPrisma
    ? await samplePostgres(params.telemetryPrisma).catch(() => null)
    : null;
  if (pgEnd) pgSnapshots.push(pgEnd);

  const processSamples = procMonitor ? await procMonitor.stop() : undefined;

  return summarizeStageMetrics({
    stageName: params.name,
    virtualUsers: params.virtualUsers,
    elapsedMs,
    samples,
    pgSnapshots,
    pgStart,
    pgEnd,
    processSamples,
  });
}

async function main() {
  const telemetryPrisma = PG_TELEMETRY_URL
    ? createPgPrismaClient(PG_TELEMETRY_URL)
    : null;

  try {
    // 1. Authenticate synthetic reception operator cleanly
    const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE_URL },
      body: JSON.stringify({
        email: process.env.DEMO_RECEPTION_EMAIL || "reception@hims.demo",
        password: process.env.DEMO_RECEPTION_PASSWORD || "Reception@1234",
      }),
    });
    if (loginRes.status !== 200) {
      throw new Error(`Setup login failed (${loginRes.status})`);
    }
    const cookie = cookieFromSetCookie(loginRes);

    // 2. Discover active doctor + patients + wards, create 8 sharded bench bills & 1 contention ward/bed
    const [patsRes, docsRes, wardsRes] = await Promise.all([
      httpJson<{ patients: Array<{ id: string }> }>("GET", "/api/patients?limit=20", { cookie }),
      httpJson<{ doctors: Array<{ id: string; department: string }> }>(
        "GET",
        "/api/doctors?active=true",
        { cookie }
      ),
      httpJson<{ wards: Array<{ beds: Array<{ id: string; status: string }> }> }>(
        "GET",
        "/api/wards",
        { cookie }
      ),
    ]);

    const patientIds = (patsRes.json.data?.patients ?? []).map((p) => p.id);
    const doctor = docsRes.json.data?.doctors?.[0];
    if (!doctor || patientIds.length === 0) {
      throw new Error("Missing seeded doctor or patients for performance setup");
    }

    // Create 8 sharded open bench bills so parallel mixed writes distribute realistically
    const billIds: string[] = [];
    for (let i = 0; i < 8; i++) {
      const created = await httpJson<{ bill: { id: string } }>("POST", "/api/bills", {
        cookie,
        body: {
          patientId: patientIds[i % patientIds.length],
          items: [
            {
              category: "PROCEDURE",
              description: `Perf Bench Shard ${i + 1}`,
              quantity: 5,
              unitPricePaise: 5_000_000, // ₹50,000 * 5 = ₹2.5L per shard
            },
          ],
        },
      });
      if (created.json.data?.bill.id) {
        billIds.push(created.json.data.bill.id);
      }
    }

    const stagesConfig = [
      { name: "Stage 1 (10 VUs)", virtualUsers: 10, durationMs: 10_000 },
      { name: "Stage 2 (25 VUs)", virtualUsers: 25, durationMs: 12_000 },
      { name: "Stage 3 (50 VUs)", virtualUsers: 50, durationMs: 12_000 },
      { name: "Stage 4 (100 VUs)", virtualUsers: 100, durationMs: 12_000 },
      { name: "Stage 5 Saturation (150 VUs)", virtualUsers: 150, durationMs: 10_000 },
    ];

    const seqOffset = { value: 0 };
    const stageReports: StageReport[] = [];
    for (const cfg of stagesConfig) {
      const report = await runStage({
        ...cfg,
        cookie,
        doctor,
        patientIds,
        billIds,
        telemetryPrisma,
        seqOffset,
      });
      stageReports.push(report);
      console.error(
        `[PERF] ${report.stageName}: ${report.totalRequests} reqs, ${report.rps} RPS, p50=${report.latencyMs.p50}ms p95=${report.latencyMs.p95}ms p99=${report.latencyMs.p99}ms, 5xx=${report.http5xx}`
      );
    }

    // Contention Stress A: 50-way identical Idempotency-Key storm on 1 single fresh bill
    const stormBillRes = await httpJson<{ bill: { id: string } }>("POST", "/api/bills", {
      cookie,
      body: {
        patientId: patientIds[0],
        items: [
          {
            category: "LABORATORY",
            description: "50-Way Idempotency Storm Target",
            quantity: 1,
            unitPricePaise: 500_000,
          },
        ],
      },
    });
    const stormBillId = stormBillRes.json.data!.bill.id;
    const stormKey = `perf_storm_${randomUUID()}`;
    const stormStarted = performance.now();
    const stormResults = await Promise.all(
      Array.from({ length: 50 }, () =>
        httpJson<{ bill: { amountPaidPaise: number }; idempotentReplay?: boolean }>(
          "POST",
          `/api/bills/${stormBillId}/payments`,
          {
            cookie,
            headers: { "Idempotency-Key": stormKey },
            body: { amountPaise: 100_000, mode: "UPI", reference: "PERF-STORM-50" },
          }
        )
      )
    );
    const stormElapsed = performance.now() - stormStarted;
    const stormCreated = stormResults.filter((r) => r.status === 201).length;
    const stormReplayed = stormResults.filter((r) => r.status === 200).length;
    const storm5xx = stormResults.filter((r) => r.status >= 500).length;
    const stormBillAfter = await httpJson<{ bill: { amountPaidPaise: number; balancePaise: number } }>(
      "GET",
      `/api/bills/${stormBillId}`,
      { cookie }
    );

    // Contention Stress B: 30-way Bed Allocation FOR UPDATE NOWAIT race on 1 available bed + 30 fresh patients
    const availBed = (wardsRes.json.data?.wards ?? [])
      .flatMap((w) => w.beds)
      .find((b) => b.status === "AVAILABLE");

    let bedRaceSummary: Record<string, unknown> | null = null;
    if (availBed) {
      const racePatients: string[] = [];
      for (let i = 0; i < 30; i++) {
        const phoneTail = String(70000000 + i * 113 + (Date.now() % 1000));
        const p = await httpJson<{ patient: { id: string } }>("POST", "/api/patients", {
          cookie,
          body: {
            fullName: `BedRace Patient ${i} ${Date.now()}`,
            ageYears: 40,
            gender: "MALE",
            phone: `+91-97${phoneTail}`,
            address: "1 Bed Race Lane",
            emergencyContactName: "Race Guardian",
            emergencyContactPhone: "+91-98000-00011",
          },
        });
        if (p.json.data?.patient.id) racePatients.push(p.json.data.patient.id);
      }
      const bedRaceStarted = performance.now();
      const raceRes = await Promise.all(
        racePatients.map((pid) =>
          httpJson("POST", "/api/admissions", {
            cookie,
            body: {
              patientId: pid,
              attendingDoctorId: doctor.id,
              bedId: availBed.id,
              department: doctor.department,
              reason: "30-way NOWAIT performance contention test",
            },
          })
        )
      );
      const bedRaceElapsed = performance.now() - bedRaceStarted;
      bedRaceSummary = {
        totalAttempts: racePatients.length,
        elapsedMs: Math.round(bedRaceElapsed * 100) / 100,
        created201: raceRes.filter((r) => r.status === 201).length,
        conflict409: raceRes.filter((r) => r.status === 409).length,
        http5xx: raceRes.filter((r) => r.status >= 500).length,
      };
    }

    const fullOutput = {
      baseUrl: BASE_URL,
      executedAt: new Date().toISOString(),
      stages: stageReports,
      contention50WayPaymentIdempotency: {
        totalRequests: 50,
        elapsedMs: Math.round(stormElapsed * 100) / 100,
        created201: stormCreated,
        replayed200: stormReplayed,
        http5xx: storm5xx,
        finalAmountPaidPaise: stormBillAfter.json.data?.bill.amountPaidPaise ?? null,
        finalBalancePaise: stormBillAfter.json.data?.bill.balancePaise ?? null,
      },
      contention30WayBedNowait: bedRaceSummary,
    };

    console.log(JSON.stringify(fullOutput, null, 2));
  } finally {
    if (telemetryPrisma) {
      await telemetryPrisma.$disconnect();
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
