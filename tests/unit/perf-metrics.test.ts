import { describe, expect, it } from "vitest";
import { computePercentile, summarizeStageMetrics } from "@/lib/perf-metrics";

describe("Milestone 04 — Performance Laboratory Metrics Aggregation", () => {
  it("computes linear-interpolated percentiles deterministically without mutating inputs", () => {
    const data = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    expect(computePercentile([], 95)).toBe(0);
    expect(computePercentile(data, 0)).toBe(10);
    expect(computePercentile(data, 50)).toBe(55);
    expect(computePercentile(data, 95)).toBe(95.5);
    expect(computePercentile(data, 100)).toBe(100);
  });

  it("summarizes mixed responses, expected 409 contention vs 5xx errors, Postgres telemetry, and OS CPU/RSS", () => {
    const report = summarizeStageMetrics({
      stageName: "Stage 50 VUs",
      virtualUsers: 50,
      elapsedMs: 10_000,
      samples: [
        { durationMs: 12, status: 200 },
        { durationMs: 18, status: 201 },
        { durationMs: 25, status: 409, expectedContention: true },
        { durationMs: 42, status: 409, expectedContention: true },
        { durationMs: 80, status: 500 },
      ],
      pgSnapshots: [
        {
          activeConnections: 12,
          idleConnections: 18,
          idleInTransaction: 0,
          waitingLocks: 1,
          totalConnections: 30,
          maxConnections: 100,
          deadlocks: 0,
          commits: 100,
          rollbacks: 2,
        },
        {
          activeConnections: 24,
          idleConnections: 16,
          idleInTransaction: 1,
          waitingLocks: 3,
          totalConnections: 41,
          maxConnections: 100,
          deadlocks: 0,
          commits: 350,
          rollbacks: 5,
        },
      ],
      pgStart: {
        activeConnections: 12,
        idleConnections: 18,
        idleInTransaction: 0,
        waitingLocks: 1,
        totalConnections: 30,
        maxConnections: 100,
        deadlocks: 0,
        commits: 100,
        rollbacks: 2,
      },
      pgEnd: {
        activeConnections: 4,
        idleConnections: 26,
        idleInTransaction: 0,
        waitingLocks: 0,
        totalConnections: 30,
        maxConnections: 100,
        deadlocks: 0,
        commits: 350,
        rollbacks: 5,
      },
      processSamples: [
        { rssMb: 140, cpuSeconds: 2.0, wallMs: 0 },
        { rssMb: 192.5, cpuSeconds: 6.5, wallMs: 10_000 },
      ],
    });

    expect(report.totalRequests).toBe(5);
    expect(report.rps).toBe(0.5);
    expect(report.http2xx).toBe(2);
    expect(report.expectedContention409).toBe(2);
    expect(report.http5xx).toBe(1);
    expect(report.http5xxRatePct).toBe(20);
    expect(report.unexpectedErrorRatePct).toBe(20);
    expect(report.latencyMs.p50).toBe(25);
    expect(report.postgres).toEqual({
      peakTotalConnections: 41,
      peakActiveConnections: 24,
      peakWaitingLocks: 3,
      maxConnections: 100,
      peakPoolUtilizationPct: 41,
      deadlocksDelta: 0,
      commitsDelta: 250,
    });
    expect(report.serverProcess).toEqual({
      peakRssMb: 192.5,
      avgCpuCoresPct: 45,
    });
  });
});
