import { describe, expect, it } from "vitest";
import { hasPermission } from "@/lib/rbac";
import { classifyLabInterpretation } from "@/services/lab-service";

describe("Slice 7 — Laboratory / LIS RBAC and Critical Value Detection", () => {
  it("enforces strict lab permissions and keeps PRIVACY_OFFICER blocked", () => {
    expect(hasPermission("DOCTOR", "lab:read")).toBe(true);
    expect(hasPermission("DOCTOR", "lab:order")).toBe(true);
    expect(hasPermission("DOCTOR", "lab:critical_ack")).toBe(true);
    expect(hasPermission("DOCTOR", "lab:manage")).toBe(false);

    expect(hasPermission("LAB_TECH", "lab:read")).toBe(true);
    expect(hasPermission("LAB_TECH", "lab:manage")).toBe(true);
    expect(hasPermission("LAB_TECH", "lab:order")).toBe(false);
    expect(hasPermission("LAB_TECH", "lab:critical_ack")).toBe(false);

    for (const denied of ["RECEPTION", "PHARMACIST", "BILLING_CLERK", "PRIVACY_OFFICER"] as const) {
      expect(hasPermission(denied, "lab:read")).toBe(false);
      expect(hasPermission(denied, "lab:manage")).toBe(false);
    }
  });

  it("classifies numeric values deterministically into NORMAL / ABNORMAL / CRITICAL", () => {
    const kBounds = { numericLow: 3.5, numericHigh: 5.0, criticalLow: 2.5, criticalHigh: 6.5 };
    expect(classifyLabInterpretation(4.2, kBounds)).toBe("NORMAL");
    expect(classifyLabInterpretation(5.4, kBounds)).toBe("ABNORMAL");
    expect(classifyLabInterpretation(2.3, kBounds)).toBe("CRITICAL");
    expect(classifyLabInterpretation(6.8, kBounds)).toBe("CRITICAL");
  });
});
