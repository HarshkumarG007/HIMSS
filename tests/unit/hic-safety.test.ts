import { describe, expect, it } from "vitest";
import {
  FOOD_ALLERGEN_SYNONYMS,
  WELLNESS_SCREENING_DISCLAIMER,
  detectCarePlanConflicts,
  evaluateFoodAllergenSafety,
  evaluateInterventionsContraindications,
  evaluatePreventiveTriggers,
} from "@/lib/hic-safety";

describe("Phases 19–22 — Deterministic HIC Safety Screening (Zero AI / Zero Drug-Class Reuse)", () => {
  it("uses dedicated FOOD_ALLERGEN_SYNONYMS and catches obfuscated Unicode/zero-width inputs", () => {
    expect(Object.keys(FOOD_ALLERGEN_SYNONYMS)).toContain("peanut");
    expect(Object.keys(FOOD_ALLERGEN_SYNONYMS)).not.toContain("penicillin");

    const check = evaluateFoodAllergenSafety(
      ["Pe\u200Banut"],
      [{ label: "Breakfast shake", guidance: "Add roasted ground\u200Bnut paste" }]
    );
    expect(check.hasConflict).toBe(true);
    expect(check.alerts[0]?.allergenGroup).toBe("peanut");
    expect(check.digest).toMatch(/^[0-9a-f]{64}$/);
  });

  it("catches dairy Indian-language synonyms (paneer/dahi/ghee) without false-matching unrelated text", () => {
    const hit = evaluateFoodAllergenSafety(
      ["milk allergy"],
      [{ label: "Lunch", guidance: "Grilled paneer with dal" }]
    );
    expect(hit.hasConflict).toBe(true);
    expect(hit.alerts[0]?.allergenGroup).toBe("dairy");

    const safe = evaluateFoodAllergenSafety(
      ["peanut"],
      [{ label: "Lunch", guidance: "Steamed idli with sambar" }]
    );
    expect(safe.hasConflict).toBe(false);
  });

  it("flags condition-flag contraindications for yoga/naturopathy/physio interventions", () => {
    const check = evaluateInterventionsContraindications(
      ["glaucoma"],
      ["Sirsasana (headstand) 5 min"]
    );
    expect(check.hasContraindication).toBe(true);
    expect(check.alerts[0]?.code).toBe("GLAUCOMA_INVERSION");
    expect(check.digest).toMatch(/^[0-9a-f]{64}$/);

    const safe = evaluateInterventionsContraindications(
      ["glaucoma"],
      ["Gentle seated pranayama (no breath retention)"]
    );
    expect(safe.hasContraindication).toBe(false);
  });

  it("detects cross-professional medication conflicts as flag-only (never auto-resolves)", () => {
    const flags = detectCarePlanConflicts(
      ["Warfarin 5mg OD", "Insulin Glargine 12U"],
      [
        { label: "Green smoothie", guidance: "Large bowl of palak and kale daily" },
        { label: "Sunday reset", guidance: "24h intermittent fast (upvas)" },
      ]
    );
    const codes = flags.map((f) => f.code);
    expect(codes).toContain("WARFARIN_VITAMIN_K");
    expect(codes).toContain("INSULIN_FASTING");

    // Word-boundary guard: "methi" must NOT match "methicillin"
    expect(
      detectCarePlanConflicts(["Warfarin 5mg"], [{ label: "IV note", guidance: "Prior methicillin" }])
    ).toEqual([]);
  });

  it("emits deterministic preventive triggers (BMI>=30, age>=40+sedentary, MH screen requested)", () => {
    const suggestions = evaluatePreventiveTriggers({
      ageYears: 45,
      weightGrams: 95_000,
      heightCmTenths: 1700, // 170.0 cm -> BMI 32.9
      sedentary: true,
      mentalHealthScreenRequested: true,
    });
    expect(suggestions.map((s) => s.ruleCode)).toEqual([
      "BMI_GE_30",
      "AGE_GE_40_SEDENTARY",
      "MH_SCREEN_REQUESTED",
    ]);
    expect(WELLNESS_SCREENING_DISCLAIMER).toMatch(/screening band, not diagnosis/i);
  });
});
