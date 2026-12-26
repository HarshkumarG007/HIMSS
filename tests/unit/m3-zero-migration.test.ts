import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  formatOperationsIntelligenceCsv,
  neutralizeCsvCell,
} from "@/lib/operations-math";
import {
  ACTION_BOARD_DRILL_DOWNS,
  buildProactiveActionBoard,
} from "@/lib/emergency-ops";
import {
  BLOCKED_OFFLINE_WORKFLOWS,
  MAX_AUTO_RETRY_ATTEMPTS,
  computeRetryBackoffMs,
  summarizeVaultHealth,
} from "@/lib/offline-draft-vault";
import {
  JOURNEY_STAGES,
  filterAndPaginateJourneyEvents,
  type JourneyEvent,
} from "@/services/patient-journey-service";

describe("M3 zero-migration foundations", () => {
  describe("CSV formula-injection neutralization & zero-PHI ops export", () => {
    it("neutralizes spreadsheet formula prefixes and quotes RFC 4180 delimiters", () => {
      expect(neutralizeCsvCell("=SUM(A1:A5)")).toBe("'=SUM(A1:A5)");
      expect(neutralizeCsvCell("+1+1")).toBe("'+1+1");
      expect(neutralizeCsvCell("-10")).toBe("'-10");
      expect(neutralizeCsvCell("@cmd|' /C calc'!A0")).toBe("'@cmd|' /C calc'!A0");
      expect(neutralizeCsvCell("  =cmd")).toBe("'  =cmd");
      expect(neutralizeCsvCell("\t=1")).toBe("'\t=1");
      expect(neutralizeCsvCell('hello, "world"')).toBe('"hello, ""world"""');
      expect(neutralizeCsvCell("line1\nline2")).toBe('"line1\nline2"');
      expect(neutralizeCsvCell(42)).toBe("42");
      expect(neutralizeCsvCell(Number.NaN)).toBe("");
      expect(neutralizeCsvCell(null)).toBe("");
      expect(neutralizeCsvCell(undefined)).toBe("");
    });

    it("formats operations intelligence aggregates with REALITY-FIRST disclaimer and safe cells", () => {
      const csv = formatOperationsIntelligenceCsv({
        windowDays: 30,
        generatedAt: "2026-12-26T00:00:00.000Z",
        waitTime: { sampleCount: 10, avgMinutes: 14.5, p90Minutes: 28 },
        appointments: {
          total: 20,
          completed: 16,
          cancelled: 2,
          noShowTokens: 2,
          completionRatePct: 80,
          noShowRatePct: 10,
        },
        beds: { occupiedBeds: 8, totalBeds: 12, occupancyRatePct: 66.7 },
        avgLengthOfStayHours: 48.2,
        receivablesAgingPaise: {
          current0To30Paise: 50000,
          days31To60Paise: 10000,
          days61To90Paise: 0,
          over90DaysPaise: 0,
          totalOutstandingPaise: 60000,
          openBillCount: 2,
        },
        stalledReferralsCount: 1,
        doctorUtilization: [
          {
            doctorId: "doc_1",
            name: "=Dr. Formula",
            department: "Medicine",
            scheduledCount: 10,
            completedCount: 8,
            completionRatePct: 80,
          },
        ],
      });

      expect(csv).toContain("section,metric,value,unit_or_notes");
      expect(csv).toContain("HospitalOS DEMO - zero-PHI synthetic aggregates");
      expect(csv).toContain("doctor_utilization,'=Dr. Formula (Medicine),80,8/10 completed");
      expect(csv).not.toContain(",=Dr. Formula");
      expect(csv.endsWith("\r\n")).toBe(true);
    });
  });

  describe("Action Board drill-down routes", () => {
    it("points every Action Board category to a real App Router dashboard page", () => {
      const board = buildProactiveActionBoard({
        criticalOpenAlerts: 2,
        warningOpenAlerts: 1,
        bedsInCleaning: 5,
        avgLastTurnaroundMin: 22,
        activeTransfersUnacked: 1,
        stalledReferrals24h: 3,
        overdueFollowUps: 4,
        lowStockBatches: 2,
        pendingLabOrders: 16,
        observedAt: new Date("2026-12-26T00:00:00.000Z"),
      });

      expect(board.zeroPhi).toBe(true);
      expect(board.items.length).toBeGreaterThanOrEqual(7);
      for (const item of board.items) {
        expect(item.drillDownHref).toBe(ACTION_BOARD_DRILL_DOWNS[item.category]);
        const pagePath = path.resolve(
          process.cwd(),
          "src/app/(dashboard)",
          item.drillDownHref.replace(/^\/+/, ""),
          "page.tsx"
        );
        expect(existsSync(pagePath), `Missing page for ${item.drillDownHref}`).toBe(true);
      }
    });
  });

  describe("Offline field draft backoff & sync health", () => {
    it("computes capped exponential retry backoff deterministically", () => {
      expect(computeRetryBackoffMs(0)).toBe(0);
      expect(computeRetryBackoffMs(-2)).toBe(0);
      expect(computeRetryBackoffMs(1)).toBe(5_000);
      expect(computeRetryBackoffMs(2)).toBe(10_000);
      expect(computeRetryBackoffMs(3)).toBe(20_000);
      expect(computeRetryBackoffMs(10)).toBe(300_000);
      expect(computeRetryBackoffMs(99)).toBe(300_000);
    });

    it("summarizes vault health without touching encrypted payloads", () => {
      expect(summarizeVaultHealth([])).toEqual({
        pendingCount: 0,
        retryingCount: 0,
        exhaustedCount: 0,
        oldestPendingIso: null,
        nextRetryAtIso: null,
        maxAttemptsReached: false,
      });

      const nowMs = Date.parse("2026-12-26T00:00:00.000Z");
      const summary = summarizeVaultHealth(
        [
          { createdAtIso: "2026-12-25T22:00:00.000Z", attempts: 0 },
          { createdAtIso: "2026-12-25T21:00:00.000Z", attempts: 2 },
          { createdAtIso: "2026-12-25T23:00:00.000Z", attempts: MAX_AUTO_RETRY_ATTEMPTS },
        ],
        nowMs
      );

      expect(summary.pendingCount).toBe(3);
      expect(summary.retryingCount).toBe(2);
      expect(summary.exhaustedCount).toBe(1);
      expect(summary.oldestPendingIso).toBe("2026-12-25T21:00:00.000Z");
      expect(summary.nextRetryAtIso).toBe(new Date(nowMs + 10_000).toISOString());
      expect(summary.maxAttemptsReached).toBe(true);
      expect(BLOCKED_OFFLINE_WORKFLOWS.some((w) => w.includes("eMAR"))).toBe(true);
    });
  });

  describe("Unified patient timeline filtering & pagination", () => {
    const events: JourneyEvent[] = [
      {
        id: "1",
        stage: "ALLERGY",
        occurredAt: "2026-12-26T10:00:00.000Z",
        title: "Allergy · Penicillin",
        status: "SEVERE",
        summary: "Reaction: Rash",
      },
      {
        id: "2",
        stage: "CONDITION",
        occurredAt: "2026-12-25T10:00:00.000Z",
        title: "Condition · Type 2 Diabetes",
        status: "ACTIVE",
        summary: "ICD-10 E11.9",
      },
      {
        id: "3",
        stage: "ACTIVE_MEDICATION",
        occurredAt: "2026-12-24T10:00:00.000Z",
        title: "Medication · Metformin",
        status: "ACTIVE",
        summary: "500 mg · BD",
      },
      {
        id: "4",
        stage: "DOCUMENT",
        occurredAt: "2026-12-23T10:00:00.000Z",
        title: "Document · Discharge Summary (v1)",
        status: "DISCHARGE",
        summary: "Storage: METADATA_ONLY",
      },
    ];

    it("includes longitudinal EHR stages and supports stage, date, search, and pagination filters", () => {
      expect(JOURNEY_STAGES).toContain("ALLERGY");
      expect(JOURNEY_STAGES).toContain("CONDITION");
      expect(JOURNEY_STAGES).toContain("ACTIVE_MEDICATION");
      expect(JOURNEY_STAGES).toContain("DOCUMENT");

      const byStage = filterAndPaginateJourneyEvents(events, {
        stages: ["ALLERGY", "DOCUMENT"],
      });
      expect(byStage.totalCount).toBe(2);
      expect(byStage.events.map((e) => e.id)).toEqual(["1", "4"]);

      const byDateAndQuery = filterAndPaginateJourneyEvents(events, {
        from: new Date("2026-12-24T00:00:00.000Z"),
        to: new Date("2026-12-25T23:59:59.000Z"),
        q: "metformin",
      });
      expect(byDateAndQuery.totalCount).toBe(1);
      expect(byDateAndQuery.events[0].id).toBe("3");

      const page1 = filterAndPaginateJourneyEvents(events, { limit: 2, offset: 0 });
      expect(page1.events.map((e) => e.id)).toEqual(["1", "2"]);
      expect(page1.hasMore).toBe(true);

      const page2 = filterAndPaginateJourneyEvents(events, { limit: 2, offset: 2 });
      expect(page2.events.map((e) => e.id)).toEqual(["3", "4"]);
      expect(page2.hasMore).toBe(false);
    });
  });
});
