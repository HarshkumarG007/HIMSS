import { describe, expect, it } from "vitest";
import {
  addLocalDays,
  assertIanaTimezone,
  deriveDepartmentPrefix,
  formatMinuteLocal,
  getLocalDateKey,
  getLocalWeekday,
  isValidIanaTimezone,
  localDateTimeToUtc,
} from "@/lib/timezone";

describe("ADR-030 — Facility IANA Time-Zone Helpers", () => {
  it("validates IANA time zones and rejects invalid strings", () => {
    expect(isValidIanaTimezone("Asia/Kolkata")).toBe(true);
    expect(isValidIanaTimezone("America/New_York")).toBe(true);
    expect(isValidIanaTimezone("Mars/Olympus_Mons")).toBe(false);
    expect(() => assertIanaTimezone("Not/A_Zone")).toThrow(/Invalid IANA timezone/);
  });

  it("converts Asia/Kolkata local schedule times to exact UTC instants", () => {
    const nineAmIst = localDateTimeToUtc("2026-12-21", 9 * 60, "Asia/Kolkata");
    expect(nineAmIst.toISOString()).toBe("2026-12-21T03:30:00.000Z");
    expect(getLocalDateKey(new Date("2026-12-20T19:00:00.000Z"), "Asia/Kolkata")).toBe(
      "2026-12-21"
    );
    expect(getLocalWeekday("2026-12-21")).toBe(1); // Monday
  });

  it("handles DST transitions cleanly across IANA zones", () => {
    // 2026-03-08 is US spring-forward day: 09:00 EDT is UTC-4 (13:00Z), 01:00 EST is UTC-5 (06:00Z)
    expect(localDateTimeToUtc("2026-03-08", 60, "America/New_York").toISOString()).toBe(
      "2026-03-08T06:00:00.000Z"
    );
    expect(localDateTimeToUtc("2026-03-08", 9 * 60, "America/New_York").toISOString()).toBe(
      "2026-03-08T13:00:00.000Z"
    );
  });

  it("performs pure calendar day arithmetic and prefix derivation", () => {
    expect(addLocalDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(formatMinuteLocal(540)).toBe("09:00");
    expect(formatMinuteLocal(785)).toBe("13:05");
    expect(deriveDepartmentPrefix("general")).toBe("GENE");
    expect(deriveDepartmentPrefix("gm")).toBe("GM");
    expect(deriveDepartmentPrefix("---")).toBe("OPD");
  });
});
