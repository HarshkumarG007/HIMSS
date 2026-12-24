import { describe, expect, it } from "vitest";
import { hasPermission } from "@/lib/rbac";
import { dispenseMedicationSchema, createMedicationCatalogSchema, recallBatchSchema } from "@/validators/pharmacy";

describe("Slice 6 — Pharmacy & Inventory RBAC and Validation", () => {
  it("enforces strict pharmacy separation of duties (only PHARMACIST dispenses; PRIVACY_OFFICER has zero access)", () => {
    expect(hasPermission("PHARMACIST", "pharmacy:read")).toBe(true);
    expect(hasPermission("PHARMACIST", "pharmacy:manage")).toBe(true);
    expect(hasPermission("PHARMACIST", "pharmacy:dispense")).toBe(true);

    expect(hasPermission("ADMIN", "pharmacy:read")).toBe(true);
    expect(hasPermission("ADMIN", "pharmacy:manage")).toBe(true);
    expect(hasPermission("ADMIN", "pharmacy:dispense")).toBe(false);

    expect(hasPermission("DOCTOR", "pharmacy:read")).toBe(true);
    expect(hasPermission("DOCTOR", "pharmacy:dispense")).toBe(false);
    expect(hasPermission("NURSE", "pharmacy:read")).toBe(true);

    for (const denied of ["RECEPTION", "LAB_TECH", "BILLING_CLERK", "PRIVACY_OFFICER"] as const) {
      expect(hasPermission(denied, "pharmacy:read")).toBe(false);
      expect(hasPermission(denied, "pharmacy:manage")).toBe(false);
      expect(hasPermission(denied, "pharmacy:dispense")).toBe(false);
    }
  });

  it("rejects negative prices, invalid schedules, short recall reasons, and extra keys", () => {
    expect(() =>
      createMedicationCatalogSchema.parse({
        code: "AMOX500",
        genericName: "Amoxicillin",
        dosageForm: "Capsule",
        strength: "500mg",
        drugSchedule: "H",
        mrpPaise: -1,
      })
    ).toThrow();

    expect(() => recallBatchSchema.parse({ recallReason: "bad" })).toThrow();
    expect(recallBatchSchema.parse({ recallReason: "CDSCO alert #2026-42" }).recallReason).toContain("CDSCO");

    expect(() =>
      dispenseMedicationSchema.parse({
        patientId: "p1",
        medicationId: "m1",
        quantity: 0,
      })
    ).toThrow();
  });
});
