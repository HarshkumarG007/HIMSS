export interface StageSample {
  durationMs: number;
  status: number;
  expectedContention?: boolean;
  endpointTag?: string;
}

export interface PostgresTelemetrySnapshot {
  activeConnections: number;
  idleConnections: number;
  idleInTransaction: number;
  waitingLocks: number;
  totalConnections: number;
  maxConnections: number;
  deadlocks: number;
  commits: number;
  rollbacks: number;
}

export interface ProcessTelemetrySample {
  rssMb: number;
  cpuSeconds: number;
  wallMs: number;
}

export interface StageReport {
  stageName: string;
  virtualUsers: number;
  durationSeconds: number;
  totalRequests: number;
  rps: number;
  latencyMs: {
    min: number;
    p50: number;
    p95: number;
    p99: number;
    max: number;
    avg: number;
  };
  statusCounts: Record<string, number>;
  http2xx: number;
  expectedContention409: number;
  throttled429: number;
  unexpected4xx: number;
  http5xx: number;
  unexpectedErrorRatePct: number;
  http5xxRatePct: number;
  postgres: {
    peakTotalConnections: number;
    peakActiveConnections: number;
    peakWaitingLocks: number;
    maxConnections: number;
    peakPoolUtilizationPct: number;
    deadlocksDelta: number;
    commitsDelta: number;
  } | null;
  serverProcess: {
    peakRssMb: number;
    avgCpuCoresPct: number;
  } | null;
}

/** Computes a linear-interpolated percentile (0..100) cleanly without mutating caller arrays. */
export function computePercentile(sortedAscending: readonly number[], percentile: number): number {
  if (sortedAscending.length === 0) return 0;
  if (percentile <= 0) return sortedAscending[0];
  if (percentile >= 100) return sortedAscending[sortedAscending.length - 1];

  const rank = (percentile / 100) * (sortedAscending.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  const weight = rank - lo;
  const val = sortedAscending[lo] * (1 - weight) + sortedAscending[hi] * weight;
  return Math.round(val * 100) / 100;
}

export function summarizeStageMetrics(params: {
  stageName: string;
  virtualUsers: number;
  elapsedMs: number;
  samples: readonly StageSample[];
  pgSnapshots?: readonly PostgresTelemetrySnapshot[];
  pgStart?: PostgresTelemetrySnapshot | null;
  pgEnd?: PostgresTelemetrySnapshot | null;
  processSamples?: readonly ProcessTelemetrySample[];
}): StageReport {
  const durations = params.samples.map((s) => s.durationMs).sort((a, b) => a - b);
  const total = params.samples.length;
  const durationSeconds = Math.max(params.elapsedMs / 1000, 0.001);
  const rps = Math.round((total / durationSeconds) * 100) / 100;

  const sumMs = durations.reduce((acc, v) => acc + v, 0);
  const statusCounts: Record<string, number> = {};
  let http2xx = 0;
  let expectedContention409 = 0;
  let throttled429 = 0;
  let unexpected4xx = 0;
  let http5xx = 0;

  for (const s of params.samples) {
    const key = String(s.status);
    statusCounts[key] = (statusCounts[key] ?? 0) + 1;

    if (s.status >= 200 && s.status < 300) {
      http2xx += 1;
    } else if (s.status === 409 && s.expectedContention) {
      expectedContention409 += 1;
    } else if (s.status === 429) {
      throttled429 += 1;
    } else if (s.status >= 400 && s.status < 500) {
      unexpected4xx += 1;
    } else {
      http5xx += 1;
    }
  }

  let postgres: StageReport["postgres"] = null;
  if (params.pgSnapshots && params.pgSnapshots.length > 0) {
    const peakTotal = Math.max(...params.pgSnapshots.map((p) => p.totalConnections));
    const peakActive = Math.max(...params.pgSnapshots.map((p) => p.activeConnections));
    const peakLocks = Math.max(...params.pgSnapshots.map((p) => p.waitingLocks));
    const maxConn = Math.max(params.pgSnapshots[0].maxConnections, 1);
    const deadlocksDelta =
      params.pgStart && params.pgEnd
        ? Math.max(0, params.pgEnd.deadlocks - params.pgStart.deadlocks)
        : 0;
    const commitsDelta =
      params.pgStart && params.pgEnd
        ? Math.max(0, params.pgEnd.commits - params.pgStart.commits)
        : 0;

    postgres = {
      peakTotalConnections: peakTotal,
      peakActiveConnections: peakActive,
      peakWaitingLocks: peakLocks,
      maxConnections: maxConn,
      peakPoolUtilizationPct: Math.round((peakTotal / maxConn) * 10000) / 100,
      deadlocksDelta,
      commitsDelta,
    };
  }

  let serverProcess: StageReport["serverProcess"] = null;
  if (params.processSamples && params.processSamples.length >= 1) {
    const peakRssMb = Math.round(Math.max(...params.processSamples.map((p) => p.rssMb)) * 100) / 100;
    let avgCpuCoresPct = 0;
    if (params.processSamples.length >= 2) {
      const first = params.processSamples[0];
      const last = params.processSamples[params.processSamples.length - 1];
      const wallSec = Math.max((last.wallMs - first.wallMs) / 1000, 0.001);
      const cpuDelta = Math.max(0, last.cpuSeconds - first.cpuSeconds);
      avgCpuCoresPct = Math.round((cpuDelta / wallSec) * 10000) / 100;
    }
    serverProcess = { peakRssMb, avgCpuCoresPct };
  }

  const unexpectedErrors = unexpected4xx + http5xx;
  return {
    stageName: params.stageName,
    virtualUsers: params.virtualUsers,
    durationSeconds: Math.round(durationSeconds * 100) / 100,
    totalRequests: total,
    rps,
    latencyMs: {
      min: durations.length > 0 ? Math.round(durations[0] * 100) / 100 : 0,
      p50: computePercentile(durations, 50),
      p95: computePercentile(durations, 95),
      p99: computePercentile(durations, 99),
      max: durations.length > 0 ? Math.round(durations[durations.length - 1] * 100) / 100 : 0,
      avg: total > 0 ? Math.round((sumMs / total) * 100) / 100 : 0,
    },
    statusCounts,
    http2xx,
    expectedContention409,
    throttled429,
    unexpected4xx,
    http5xx,
    unexpectedErrorRatePct: total > 0 ? Math.round((unexpectedErrors / total) * 10000) / 100 : 0,
    http5xxRatePct: total > 0 ? Math.round((http5xx / total) * 10000) / 100 : 0,
    postgres,
    serverProcess,
  };
}
