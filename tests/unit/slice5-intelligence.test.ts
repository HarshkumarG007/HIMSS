import { describe, expect, it, vi } from "vitest";
import {
  computeAvgStayHours,
  computeRatePct,
  computeReceivablesAgingPaise,
  computeWaitTimeStatsMinutes,
} from "@/lib/operations-math";

const { mockCareRel, mockTx } = vi.hoisted(() => ({
  mockCareRel: vi.fn().mockResolvedValue(undefined),
  mockTx: {
    patientAllergy: {
      findMany: vi.fn().mockResolvedValue([
        { id: "a_1", substance: "Penicillin", severity: "LIFE_THREATENING" },
      ]),
    },
    patientVital: {
      findFirst: vi.fn().mockResolvedValue({
        id: "v_1",
        systolicMmHg: 210,
        diastolicMmHg: 120,
        heartRateBpm: 110,
        tempCelsiusTenths: 370,
        spo2Pct: 88,
        respRatePerMin: 24,
      }),
    },
    appointment: {
      findMany: vi.fn().mockResolvedValue([
        { id: "ap_1", status: "CHECKED_IN", scheduledAt: new Date("2026-12-24T04:00:00Z") },
      ]),
    },
    careReferral: {
      findMany: vi.fn().mockResolvedValue([
        { id: "ref_1", mode: "REQUIRED_REVIEW", careService: { nameEn: "Nutrition" } },
      ]),
    },
    carePlan: {
      findMany: vi.fn().mockResolvedValue([
        { id: "cp_1", title: "Diabetic Diet", serviceCategory: "NUTRITION_DIETETICS" },
      ]),
    },
    mentalHealthNote: { findMany: vi.fn(), findFirst: vi.fn() },
  },
}));

vi.mock("@/lib/prisma", () => ({
  withTenantRead: vi.fn(async (_t: unknown, fn: (tx: unknown) => Promise<unknown>) => fn(mockTx)),
}));

vi.mock("@/services/clinical-safety-service", () => ({
  assertDoctorPatientCareRelationship: mockCareRel,
}));

import { getPatientSafetySummary } from "@/services/safety-summary-service";

describe("Slice 5 — Operations Intelligence Math & Unified Safety Summary", () => {
  it("buckets receivables aging cleanly in integer paise and preserves exact sum", () => {
    const now = new Date("2026-12-24T00:00:00Z");
    const dayMs = 86_400_000;
    const aging = computeReceivablesAgingPaise(
      [
        { balancePaise: 10000, createdAt: new Date(now.getTime() - 5 * dayMs) },
        { balancePaise: 20000, createdAt: new Date(now.getTime() - 45 * dayMs) },
        { balancePaise: 30000, createdAt: new Date(now.getTime() - 75 * dayMs) },
        { balancePaise: 40000, createdAt: new Date(now.getTime() - 120 * dayMs) },
        { balancePaise: 0, createdAt: new Date(now.getTime() - 200 * dayMs) },
      ],
      now
    );

    expect(aging.current0To30Paise).toBe(10000);
    expect(aging.days31To60Paise).toBe(20000);
    expect(aging.days61To90Paise).toBe(30000);
    expect(aging.over90DaysPaise).toBe(40000);
    expect(aging.totalOutstandingPaise).toBe(100000);
    expect(aging.openBillCount).toBe(4);
  });

  it("handles zero denominators safely and calculates avg/p90 wait time & ALOS", () => {
    expect(computeRatePct(1, 0)).toBeNull();
    expect(computeRatePct(1, 3)).toBe(33.3);
    expect(computeWaitTimeStatsMinutes([])).toEqual({
      sampleCount: 0,
      avgMinutes: null,
      p90Minutes: null,
    });
    expect(computeAvgStayHours([])).toBeNull();

    const base = new Date("2026-12-24T00:00:00Z");
    const waits = computeWaitTimeStatsMinutes([
      { checkedInAt: base, calledAt: new Date(base.getTime() + 10 * 60_000) },
      { checkedInAt: base, calledAt: new Date(base.getTime() + 20 * 60_000) },
      { checkedInAt: base, calledAt: new Date(base.getTime() + 30 * 60_000) },
      { checkedInAt: null, calledAt: base },
    ]);
    expect(waits.sampleCount).toBe(3);
    expect(waits.avgMinutes).toBe(20);
    expect(waits.p90Minutes).toBe(30);

    expect(
      computeAvgStayHours([
        { admissionAt: base, dischargeAt: new Date(base.getTime() + 24 * 3_600_000) },
        { admissionAt: base, dischargeAt: new Date(base.getTime() + 48 * 3_600_000) },
      ])
    ).toBe(36);
  });

  it("aggregates critical allergies, vitals, missing docs, stalled referrals, and pending reviews without touching MentalHealthNote", async () => {
    const summary = await getPatientSafetySummary("pat_1", {
      id: "u_doc",
      name: "Dr One",
      email: "doc@example.invalid",
      role: "DOCTOR",
      active: true,
      doctorId: "doc_1",
      organizationId: "org_1",
      facilityId: "fac_1",
    });

    expect(mockCareRel).toHaveBeenCalledTimes(1);
    expect(mockTx.mentalHealthNote.findMany).not.toHaveBeenCalled();
    expect(mockTx.mentalHealthNote.findFirst).not.toHaveBeenCalled();
    expect(summary.criticalCount).toBeGreaterThanOrEqual(2);
    expect(summary.alerts.some((a) => a.source === "ALLERGY")).toBe(true);
    expect(summary.alerts.some((a) => a.source === "VITALS")).toBe(true);
    expect(summary.alerts.some((a) => a.code === "MISSING_SIGNED_CONSULTATION")).toBe(true);
    expect(summary.alerts.some((a) => a.code === "STALLED_CARE_REFERRAL")).toBe(true);
    expect(summary.alerts.some((a) => a.code === "CARE_PLAN_REVIEW_PENDING")).toBe(true);
  });

  it("forbids RECEPTION from querying clinical safety summary", async () => {
    await expect(
      getPatientSafetySummary("pat_1", {
        id: "u_rec",
        name: "Reception",
        email: "rec@example.invalid",
        role: "RECEPTION",
        active: true,
        organizationId: "org_1",
        facilityId: "fac_1",
      })
    ).rejects.toMatchObject({ statusCode: 403 });
  });
});
