import { describe, expect, it } from "vitest";
import { computeContinuityRow, evaluateProRedFlags } from "@/lib/continuity-safety";
import { STAFF_LANG_ORDER, STAFF_NAV_LABELS } from "@/lib/i18n/staff";
import { hasPermission } from "@/lib/rbac";
import { acknowledgeClinicalAlertSchema, createProOutcomeSchema } from "@/validators/slice16a-safety-continuity";

describe("Slice 16A — Persistent ClinicalAlert, PRO Red-Flags & Continuity Scorecard", () => {
  it("flags critical red-flag PRO combinations accurately", () => {
    const breathing = evaluateProRedFlags({
      painScore: 2,
      feverReported: false,
      breathingDifficulty: true,
      woundConcern: false,
      medAdherence: "AS_PRESCRIBED",
    });
    expect(breathing.escalationTriggered).toBe(true);
    expect(breathing.severity).toBe("CRITICAL");

    const infection = evaluateProRedFlags({
      painScore: 4,
      feverReported: true,
      breathingDifficulty: false,
      woundConcern: true,
      medAdherence: "AS_PRESCRIBED",
    });
    expect(infection.severity).toBe("CRITICAL");

    const painOnly = evaluateProRedFlags({
      painScore: 9,
      feverReported: false,
      breathingDifficulty: false,
      woundConcern: false,
      medAdherence: "AS_PRESCRIBED",
    });
    expect(painOnly.severity).toBe("CRITICAL");

    const mild = evaluateProRedFlags({
      painScore: 2,
      feverReported: false,
      breathingDifficulty: false,
      woundConcern: false,
      medAdherence: "AS_PRESCRIBED",
    });
    expect(mild.escalationTriggered).toBe(false);
    expect(mild.severity).toBeNull();
  });

  it("computes continuity scorecard stages and overdue flags without dropping patients", () => {
    const row = computeContinuityRow({
      patientId: "p1",
      uhid: "HMS-1",
      fullName: "Synthetic Patient",
      hasSignedConsultation: true,
      totalLabOrders: 2,
      verifiedLabOrders: 1,
      hasActiveCarePlanOrRx: true,
      followUpStatuses: [{ status: "DUE", dueDate: new Date("2026-12-01T00:00:00Z") }],
      outcomeCount: 0,
      openCriticalAlertCount: 1,
      now: new Date("2026-12-25T00:00:00Z"),
    });
    expect(row.stages.DIAGNOSTICS).toBe("PENDING");
    expect(row.stages.FOLLOW_UP).toBe("OVERDUE");
    expect(row.stages.RECOVERY_CHECKIN).toBe("PENDING");
    expect(row.needsAttention).toBe(true);
    expect(row.completionPct).toBe(50);
  });

  it("validates acknowledgement notes >=5 chars, pain bounds 0..10, 31-item nav parity, and strict RBAC", () => {
    expect(acknowledgeClinicalAlertSchema.safeParse({ action: "ACKNOWLEDGED", expectedVersion: 1, acknowledgementNote: "ok" }).success).toBe(false);
    expect(acknowledgeClinicalAlertSchema.safeParse({ action: "ACKNOWLEDGED", expectedVersion: 1, acknowledgementNote: "Reviewed with senior doctor" }).success).toBe(true);
    expect(createProOutcomeSchema.safeParse({ patientId: "pat_1", painScore: 11 }).success).toBe(false);

    const enKeys = Object.keys(STAFF_NAV_LABELS.EN).sort();
    expect(enKeys.length).toBeGreaterThanOrEqual(31);
    for (const lang of STAFF_LANG_ORDER) {
      expect(Object.keys(STAFF_NAV_LABELS[lang]).sort()).toEqual(enKeys);
    }

    expect(hasPermission("PRIVACY_OFFICER", "clinical:alerts_manage")).toBe(false);
    expect(hasPermission("ADMIN", "clinical:alerts_manage")).toBe(false);
    expect(hasPermission("BILLING_CLERK", "continuity:manage")).toBe(false);
    expect(hasPermission("RECEPTION", "continuity:manage")).toBe(false);
    expect(hasPermission("DOCTOR", "clinical:alerts_manage")).toBe(true);
    expect(hasPermission("NURSE", "continuity:manage")).toBe(true);
  });
});
