import { describe, expect, it } from "vitest";
import {
  PATIENT_ACCESS_DICT,
  PATIENT_LOCALES,
  PATIENT_LOCALE_OPTIONS,
  getPatientStrings,
  parsePatientLocale,
} from "@/lib/i18n/patient-access";

describe("5-language patient access localization (EN/HI/MR/BN/TA)", () => {
  it("exposes all 5 locales with native labels and safe URL parsing", () => {
    expect(PATIENT_LOCALES).toEqual(["en", "hi", "mr", "bn", "ta"]);
    expect(PATIENT_LOCALE_OPTIONS.map((o) => o.code)).toEqual([...PATIENT_LOCALES]);
    expect(parsePatientLocale("en")).toBe("en");
    expect(parsePatientLocale("HI")).toBe("hi");
    expect(parsePatientLocale("mr")).toBe("mr");
    expect(parsePatientLocale("bn")).toBe("bn");
    expect(parsePatientLocale("ta")).toBe("ta");
    expect(parsePatientLocale("unknown")).toBe("en");
    expect(parsePatientLocale(null)).toBe("en");
    expect(parsePatientLocale(undefined)).toBe("en");
  });

  it("provides complete non-empty neutral-branded strings for every key across all 5 locales", () => {
    const enKeys = Object.keys(PATIENT_ACCESS_DICT.en).sort();
    for (const locale of PATIENT_LOCALES) {
      const dict = getPatientStrings(locale);
      expect(Object.keys(dict).sort(), `${locale} keys`).toEqual(enKeys);
      for (const [key, value] of Object.entries(dict)) {
        expect(typeof value, `${locale}.${key} type`).toBe("string");
        expect(value.trim().length, `${locale}.${key} non-empty`).toBeGreaterThan(0);
      }
      expect(dict.brandTitle, `${locale} brand must be neutral`).not.toContain("HIMSS");
      expect(dict.brandTitle, `${locale} brand`).toContain("HospitalOS");
    }
  });
});
