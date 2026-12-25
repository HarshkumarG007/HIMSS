import { describe, expect, it } from "vitest";
import { buildProactiveActionBoard, computeBedTurnaroundUpdate } from "@/lib/emergency-ops";
import { computeTransferRequestHash } from "@/services/emergency-ops-service";
import { hasPermission } from "@/lib/rbac";

describe("Slice 16B-3 & 16B-4 — EmergencyTransfer, Bed Turnaround & Proactive Action Board", () => {
  it("computes bed cleaning start and elapsed turnaround minutes cleanly", () => {
    const t0 = new Date("2026-12-25T10:00:00Z");
    const t1 = new Date("2026-12-25T10:42:00Z");

    const started = computeBedTurnaroundUpdate("AVAILABLE", "CLEANING", {
      lastDirtyAt: null,
      cleaningStartedAt: null,
    }, t0);
    expect(started.cleaningStartedAt).toEqual(t0);
    expect(started.lastDirtyAt).toEqual(t0);

    const finished = computeBedTurnaroundUpdate("CLEANING", "AVAILABLE", {
      lastDirtyAt: t0,
      cleaningStartedAt: t0,
    }, t1);
    expect(finished.cleaningStartedAt).toBeNull();
    expect(finished.lastCleanedAt).toEqual(t1);
    expect(finished.lastTurnaroundMinutes).toBe(42);
    expect(finished.elapsedMinutesComputed).toBe(42);
  });

  it("builds prioritized Action Board items with source, timestamp, confidence, uncertainty, and human owner", () => {
    const board = buildProactiveActionBoard({
      criticalOpenAlerts: 2,
      warningOpenAlerts: 1,
      bedsInCleaning: 6,
      avgLastTurnaroundMin: 38,
      activeTransfersUnacked: 1,
      stalledReferrals24h: 3,
      overdueFollowUps: 4,
      lowStockBatches: 5,
      pendingLabOrders: 16,
      observedAt: new Date("2026-12-25T12:00:00Z"),
    });
    expect(board.zeroPhi).toBe(true);
    expect(board.items[0].severity).toBe("CRITICAL");
    expect(board.totalActionable).toBeGreaterThanOrEqual(5);
    for (const item of board.items) {
      expect(item.dataSource.length).toBeGreaterThan(5);
      expect(item.observedAt).toBe("2026-12-25T12:00:00.000Z");
      expect(item.uncertaintyNote.length).toBeGreaterThan(5);
      expect(item.recommendedHumanAction.length).toBeGreaterThan(5);
      expect(item.ownerDepartment.length).toBeGreaterThan(3);
    }
  });

  it("hashes emergency transfer payloads deterministically and restricts RBAC", () => {
    const h1 = computeTransferRequestHash({
      patientId: "pat_1",
      destinationLabel: "City Trauma ED",
      clinicalHandoffSummary: "Stable airway, SpO2 96%",
    });
    const h2 = computeTransferRequestHash({
      patientId: "pat_1",
      destinationLabel: "  City Trauma ED ",
      clinicalHandoffSummary: "Stable airway, SpO2 96%",
    });
    const h3 = computeTransferRequestHash({
      patientId: "pat_1",
      destinationLabel: "Other ED",
      clinicalHandoffSummary: "Stable airway, SpO2 96%",
    });
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);

    expect(hasPermission("PRIVACY_OFFICER", "emergency:transfer_manage")).toBe(false);
    expect(hasPermission("BILLING_CLERK", "emergency:transfer_manage")).toBe(false);
    expect(hasPermission("LAB_TECH", "emergency:transfer_manage")).toBe(false);
    expect(hasPermission("NURSE", "emergency:transfer_manage")).toBe(true);
    expect(hasPermission("DOCTOR", "emergency:transfer_manage")).toBe(true);
  });
});
