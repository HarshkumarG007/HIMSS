import { describe, expect, it } from "vitest";
import {
  buildGenericAffordabilityList,
  computeIntegerPaiseEstimate,
  screenInformationalSchemes,
} from "@/lib/affordability";
import { STAFF_LANG_ORDER, STAFF_NAV_LABELS } from "@/lib/i18n/staff";
import { hasPermission } from "@/lib/rbac";

describe("Slice 16B-1 & 16B-2 — Affordability, Informational Screening & Generic Finder", () => {
  it("computes integer-paise cost estimates accurately and rejects floats/negatives", () => {
    const res = computeIntegerPaiseEstimate([
      { label: "Room Charge", quantity: 3, unitPricePaise: 150000, gstRateBps: 500 },
      { label: "Surgeon Fee", quantity: 1, unitPricePaise: 800000, gstRateBps: 0 },
    ]);
    expect(res.subtotalPaise).toBe(1250000);
    expect(res.gstPaise).toBe(22500);
    expect(res.totalPaise).toBe(1272500);

    expect(() =>
      computeIntegerPaiseEstimate([{ label: "Bad", quantity: 1, unitPricePaise: 100.5, gstRateBps: 0 }])
    ).toThrow(/integer/i);
    expect(() =>
      computeIntegerPaiseEstimate([{ label: "Neg", quantity: 1, unitPricePaise: -1, gstRateBps: 0 }])
    ).toThrow(/non-negative/i);
  });

  it("returns EXTERNAL_VERIFICATION_REQUIRED on every scheme screen candidate", () => {
    const res = screenInformationalSchemes(
      { hasRationOrBplCard: true, estimatedAnnualIncomePaise: 18_000_000, requiresInpatientCare: true, stateName: "Rajasthan" },
      new Date("2026-12-25T10:00:00Z")
    );
    expect(res.candidates.length).toBe(3);
    for (const c of res.candidates) {
      expect(c.verificationStatus).toBe("EXTERNAL_VERIFICATION_REQUIRED");
      expect(c.officialEligibilityConfirmed).toBe(false);
      expect(c.screenedAt).toBe("2026-12-25T10:00:00.000Z");
    }
  });

  it("ranks generic medicine availability with MRP provenance, stock freshness, and no auto-substitution", () => {
    const now = new Date("2026-12-25T10:30:00Z");
    const res = buildGenericAffordabilityList(
      [
        {
          medicationId: "m1",
          code: "MED1",
          genericName: "Paracetamol",
          brandName: "BrandExpensive",
          dosageForm: "Tablet",
          strength: "500mg",
          catalogMrpPaise: 2500,
          lowestAvailableBatchMrpPaise: 1200,
          onHandQty: 100,
          lastUpdatedAt: new Date("2026-12-25T10:00:00Z"),
        },
        {
          medicationId: "m2",
          code: "MED2",
          genericName: "Paracetamol",
          brandName: "OutOfStock",
          dosageForm: "Tablet",
          strength: "500mg",
          catalogMrpPaise: 900,
          lowestAvailableBatchMrpPaise: null,
          onHandQty: 0,
          lastUpdatedAt: new Date("2026-12-25T09:00:00Z"),
        },
      ],
      now
    );
    expect(res.items[0].medicationId).toBe("m1");
    expect(res.items[0].mrpPaise).toBe(1200);
    expect(res.items[0].mrpProvenance).toBe("ACTIVE_BATCH_MIN_MRP");
    expect(res.items[0].stockAgeMinutes).toBe(30);
    expect(res.items[0].autoSubstitutionAllowed).toBe(false);
    expect(res.items[0].pharmacistReviewRequired).toBe(true);
  });

  it("enforces 32-item 5-language nav parity and strict affordability RBAC", () => {
    const enKeys = Object.keys(STAFF_NAV_LABELS.EN).sort();
    expect(enKeys.length).toBeGreaterThanOrEqual(32);
    for (const lang of STAFF_LANG_ORDER) {
      expect(Object.keys(STAFF_NAV_LABELS[lang]).sort()).toEqual(enKeys);
    }
    expect(hasPermission("PRIVACY_OFFICER", "affordability:manage")).toBe(false);
    expect(hasPermission("LAB_TECH", "affordability:manage")).toBe(false);
    expect(hasPermission("BILLING_CLERK", "affordability:manage")).toBe(true);
    expect(hasPermission("RECEPTION", "affordability:manage")).toBe(true);
  });
});
