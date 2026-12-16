import { describe, expect, it } from "vitest";
import { computeStayDays, getIstDayRange, getIstYear } from "@/lib/ist";
import { SAMPLE_RATE_CATALOG } from "@/lib/rates";
import { assertPermission, hasPermission } from "@/lib/rbac";

describe("IST timezone helpers", () => {
  it("computes IST year across UTC year boundary", () => {
    // 2026-12-31 19:00 UTC is 2027-01-01 00:30 IST
    const instant = new Date("2026-12-31T19:00:00.000Z");
    expect(getIstYear(instant)).toBe(2027);
  });

  it("computes exact UTC bounds for an IST calendar day", () => {
    const { gte, lte } = getIstDayRange("2026-12-15");
    expect(gte.toISOString()).toBe("2026-12-14T18:30:00.000Z");
    expect(lte.toISOString()).toBe("2026-12-15T18:29:59.999Z");
  });

  it("computes minimum 1 stay day and rounds up partial hospital days", () => {
    expect(
      computeStayDays("2026-12-15T10:00:00.000Z", "2026-12-15T14:00:00.000Z")
    ).toBe(1);
    expect(
      computeStayDays("2026-12-14T10:00:00.000Z", "2026-12-15T14:00:00.000Z")
    ).toBe(2);
  });
});

describe("Permission matrix & sample rate catalog", () => {
  it("enforces role permissions consistently", () => {
    expect(hasPermission("ADMIN", "discharge:override_dues")).toBe(true);
    expect(hasPermission("ADMIN", "beds:status_manage")).toBe(true);
    expect(hasPermission("RECEPTION", "patients:write")).toBe(true);
    expect(hasPermission("RECEPTION", "consultations:read")).toBe(false);
    expect(hasPermission("RECEPTION", "beds:status_manage")).toBe(false);
    expect(hasPermission("DOCTOR", "consultations:write")).toBe(true);
    expect(hasPermission("ADMIN", "consultations:read")).toBe(true);
    expect(hasPermission("ADMIN", "consultations:write")).toBe(false);
    expect(hasPermission("DOCTOR", "appointments:status_own")).toBe(true);
    expect(hasPermission("DOCTOR", "billing:write")).toBe(false);

    expect(() =>
      assertPermission(
        {
          id: "rec_1",
          name: "Reception",
          email: "r@hims.demo",
          role: "RECEPTION",
          active: true,
        },
        "discharge:override_dues"
      )
    ).toThrow(/lacks permission/i);
  });

  it("provides positive integer paise rates in SAMPLE_RATE_CATALOG", () => {
    expect(SAMPLE_RATE_CATALOG.length).toBeGreaterThanOrEqual(8);
    for (const rate of SAMPLE_RATE_CATALOG) {
      expect(Number.isInteger(rate.unitPricePaise)).toBe(true);
      expect(rate.unitPricePaise).toBeGreaterThan(0);
    }
  });
});
