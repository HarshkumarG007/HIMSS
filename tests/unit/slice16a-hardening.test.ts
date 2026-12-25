import { describe, expect, it } from "vitest";
import { computeClinicalAlertRequestHash } from "@/services/continuity-safety-service";
import {
  acknowledgeClinicalAlertSchema,
  createClinicalAlertSchema,
  createMedRecSchema,
  escalateClinicalAlertSchema,
} from "@/validators/slice16a-safety-continuity";

describe("Slice 16A Hardening (#47) — Idempotency, Version CAS & Amendment Contracts", () => {
  it("computes stable request hashes and detects payload mismatches on reused idempotency keys", () => {
    const base = {
      patientId: "pat_1",
      sourceKind: "ALLERGY",
      sourceEntityId: "alg_1",
      severity: "CRITICAL",
      code: "PENICILLIN_CONFLICT",
      message: "Penicillin allergy match flagged",
    };
    const h1 = computeClinicalAlertRequestHash(base);
    const h2 = computeClinicalAlertRequestHash({ ...base, code: "  PENICILLIN_CONFLICT  " });
    const hDiff = computeClinicalAlertRequestHash({ ...base, severity: "WARNING" });

    expect(h1).toBe(h2);
    expect(h1).not.toBe(hDiff);
    expect(h1).toMatch(/^[a-f0-9]{64}$/);
  });

  it("requires idempotencyKey >= 8 chars when provided and rejects missing expectedVersion on ack/escalate", () => {
    expect(
      createClinicalAlertSchema.safeParse({
        patientId: "pat_1",
        sourceKind: "MANUAL_CLINICAL",
        severity: "WARNING",
        code: "TEST_1",
        message: "Short test alert message",
        idempotencyKey: "short",
      }).success
    ).toBe(false);

    expect(
      createClinicalAlertSchema.safeParse({
        patientId: "pat_1",
        sourceKind: "MANUAL_CLINICAL",
        severity: "WARNING",
        code: "TEST_1",
        message: "Short test alert message",
        idempotencyKey: "alert-idem-12345",
      }).success
    ).toBe(true);

    // Must require expectedVersion for optimistic concurrency
    expect(
      acknowledgeClinicalAlertSchema.safeParse({
        action: "ACKNOWLEDGED",
        acknowledgementNote: "Reviewed by attending",
      }).success
    ).toBe(false);
    expect(
      escalateClinicalAlertSchema.safeParse({
        escalationNote: "Escalating to ICU lead",
      }).success
    ).toBe(false);
    expect(
      acknowledgeClinicalAlertSchema.safeParse({
        action: "DISMISSED",
        expectedVersion: 1,
        acknowledgementNote: "Duplicate alert verified",
      }).success
    ).toBe(true);
    expect(
      escalateClinicalAlertSchema.safeParse({
        expectedVersion: 2,
        escalationNote: "Escalating to ICU lead",
      }).success
    ).toBe(true);
  });

  it("accepts versioned supersedesMedRecId amendments in MedicationReconciliation schema", () => {
    const parsed = createMedRecSchema.safeParse({
      stage: "DISCHARGE",
      supersedesMedRecId: "medrec_prev_1",
      homeMeds: [{ name: "Metformin 500mg", dose: "BD", status: "CONTINUE" }],
      discrepancyNotes: "Amended after dose clarification",
      signNow: true,
    });
    expect(parsed.success).toBe(true);
  });
});
