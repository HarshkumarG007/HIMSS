import { createHash } from "node:crypto";

/**
 * Deterministic Holistic & Integrative Care Safety Engine (Phases 19–22, ADR-032).
 *
 * CRITICAL BOUNDARIES:
 *  - ZERO AI / LLM clinical diagnosis or automated prescribing.
 *  - Dedicated `FOOD_ALLERGEN_SYNONYMS` — NEVER reuses `DRUG_CLASS_SYNONYMS`.
 *  - Cross-professional conflicts are FLAGGED ONLY — never auto-resolved and
 *    never mutate `PrescriptionItem`.
 */

export const HIC_SAFETY_DISCLAIMER =
  "Deterministic screening rules only — NOT a licensed medical nutrition, physical therapy, or psychiatric diagnosis device. Final judgment belongs solely to the credentialed practitioner.";

export const WELLNESS_SCREENING_DISCLAIMER =
  "Screening band, not diagnosis. Interpret only alongside qualified clinical evaluation.";

export const FOOD_ALLERGEN_SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  peanut: ["peanut", "groundnut", "mungfali", "moongfali", "arachis", "peanut butter"],
  tree_nut: [
    "almond",
    "badam",
    "cashew",
    "kaju",
    "walnut",
    "akhrot",
    "pistachio",
    "pista",
    "hazelnut",
    "pecan",
    "macadamia",
    "tree nut",
  ],
  dairy: [
    "milk",
    "dairy",
    "lactose",
    "casein",
    "whey",
    "paneer",
    "curd",
    "dahi",
    "yogurt",
    "ghee",
    "butter",
    "cheese",
    "cream",
  ],
  gluten: [
    "gluten",
    "wheat",
    "atta",
    "maida",
    "suji",
    "semolina",
    "barley",
    "rye",
    "roti",
    "chapati",
    "dalia",
    "seitan",
  ],
  soy: ["soy", "soya", "soybean", "tofu", "edamame", "miso", "tempeh"],
  egg: ["egg", "anda", "albumin", "mayonnaise", "omelette"],
  shellfish: ["shellfish", "shrimp", "prawn", "crab", "lobster", "oyster", "mussel", "clam", "jhinga"],
  fish: ["fish", "salmon", "tuna", "mackerel", "sardine", "machhli"],
  sesame: ["sesame", "til", "tahini"],
  mustard: ["mustard", "sarson", "rai"],
};

export interface FoodConflictAlert {
  level: "CRITICAL";
  code: "FOOD_ALLERGEN_MATCH";
  allergenGroup: string;
  recordedAllergen: string;
  planItemLabel: string;
  message: string;
}

export interface ContraindicationAlert {
  level: "CRITICAL";
  code: string;
  conditionFlag: string;
  intervention: string;
  message: string;
}

export interface CrossProfessionalConflictFlag {
  code: string;
  severity: "HIGH" | "MEDIUM";
  medicationKeyword: string;
  planKeyword: string;
  message: string;
}

export interface PreventiveSuggestion {
  ruleCode: "BMI_GE_30" | "AGE_GE_40_SEDENTARY" | "MH_SCREEN_REQUESTED";
  recommendedCategory: "NUTRITION_DIETETICS" | "PREVENTIVE_HEALTH" | "MENTAL_WELLNESS";
  reason: string;
}

/**
 * Defensively normalizes food, allergen, and intervention text against Unicode
 * NFKC width spoofing, combining accents, zero-width invisibles, and non-ASCII hyphens.
 */
export function normalizeHicText(raw: string): string {
  return raw
    .normalize("NFKC")
    .replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, "")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function stableCompare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function containsTerm(normalizedText: string, term: string): boolean {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, "i");
  return pattern.test(normalizedText);
}

export function evaluateFoodAllergenSafety(
  recordedFoodAllergens: readonly string[],
  planItems: ReadonlyArray<{ label: string; guidance: string }>
): { hasConflict: boolean; alerts: FoodConflictAlert[]; digest: string } {
  const alerts: FoodConflictAlert[] = [];
  const normAllergens = recordedFoodAllergens
    .map((a) => ({ raw: a, norm: normalizeHicText(a) }))
    .filter((a) => a.norm.length >= 2);

  for (const item of planItems) {
    const itemText = normalizeHicText(`${item.label} ${item.guidance}`);
    if (!itemText) continue;

    for (const allergen of normAllergens) {
      let matchedGroup: string | null = null;

      for (const [groupKey, terms] of Object.entries(FOOD_ALLERGEN_SYNONYMS)) {
        const allergenMatchesGroup =
          allergen.norm === groupKey ||
          terms.some((t) => containsTerm(allergen.norm, t));
        if (!allergenMatchesGroup) continue;
        const itemMatchesGroup = terms.some((t) => containsTerm(itemText, t));
        if (itemMatchesGroup) {
          matchedGroup = groupKey;
          break;
        }
      }

      if (!matchedGroup && allergen.norm.length >= 3 && containsTerm(itemText, allergen.norm)) {
        matchedGroup = allergen.norm;
      }

      if (matchedGroup) {
        alerts.push({
          level: "CRITICAL",
          code: "FOOD_ALLERGEN_MATCH",
          allergenGroup: matchedGroup,
          recordedAllergen: allergen.raw,
          planItemLabel: item.label,
          message: `Potential food allergen conflict (${matchedGroup}): care plan item "${item.label}" matches recorded allergen "${allergen.raw}".`,
        });
      }
    }
  }

  const canonical = {
    allergens: normAllergens.map((a) => a.norm).sort(stableCompare),
    items: planItems
      .map((i) => ({ label: normalizeHicText(i.label), guidance: normalizeHicText(i.guidance) }))
      .sort((a, b) => stableCompare(JSON.stringify(a), JSON.stringify(b))),
    alerts: alerts
      .map((a) => ({ group: a.allergenGroup, label: normalizeHicText(a.planItemLabel) }))
      .sort((a, b) => stableCompare(JSON.stringify(a), JSON.stringify(b))),
  };
  const digest = createHash("sha256").update(JSON.stringify(canonical)).digest("hex");

  return {
    hasConflict: alerts.length > 0,
    alerts,
    digest,
  };
}

const CONTRAINDICATION_RULES: ReadonlyArray<{
  code: string;
  conditions: readonly string[];
  interventions: readonly string[];
  message: string;
}> = [
  {
    code: "GLAUCOMA_INVERSION",
    conditions: ["glaucoma", "retinal detachment", "uncontrolled hypertension"],
    interventions: ["headstand", "sirsasana", "sarvangasana", "shoulderstand", "inversion"],
    message: "Inverted yoga postures raise intraocular/blood pressure and require medical clearance.",
  },
  {
    code: "PREGNANCY_DEEP_TWIST",
    conditions: ["pregnancy", "pregnant", "gestation"],
    interventions: ["deep twist", "hot yoga", "kapalabhati", "bhastrika", "supine compression", "prone"],
    message: "High-intra-abdominal-pressure or heated practices require obstetric clearance during pregnancy.",
  },
  {
    code: "UNSTABLE_SPINE_EXTENSION",
    conditions: ["disc herniation", "spondylolisthesis", "spinal fracture", "acute back injury"],
    interventions: ["deep backbend", "chakrasana", "wheel pose", "heavy deadlift", "spinal manipulation"],
    message: "High-load spinal extension/manipulation requires orthopedic clearance.",
  },
  {
    code: "CARDIAC_HIGH_INTENSITY",
    conditions: ["unstable angina", "recent mi", "heart failure", "arrhythmia"],
    interventions: ["hiit", "sprint", "max load", "breath retention", "kumbhaka", "sauna", "cold plunge"],
    message: "Extreme exertion, breath retention, or thermal stress requires cardiology clearance.",
  },
  {
    code: "INSULIN_PROLONGED_FAST",
    conditions: ["insulin", "type 1 diabetes", "hypoglycemia"],
    interventions: ["prolonged fast", "water fast", "24h fast", "dry fast", "upvas"],
    message: "Extended fasting risks severe hypoglycemia in insulin-treated patients.",
  },
];

export function evaluateInterventionsContraindications(
  conditionFlags: readonly string[],
  proposedInterventions: readonly string[]
): { hasContraindication: boolean; alerts: ContraindicationAlert[]; digest: string } {
  const alerts: ContraindicationAlert[] = [];
  const normConditions = conditionFlags.map((c) => ({ raw: c, norm: normalizeHicText(c) }));
  const normInterventions = proposedInterventions.map((i) => ({ raw: i, norm: normalizeHicText(i) }));

  for (const rule of CONTRAINDICATION_RULES) {
    const matchedCond = normConditions.find((c) =>
      rule.conditions.some((rc) => containsTerm(c.norm, normalizeHicText(rc)))
    );
    if (!matchedCond) continue;

    for (const intv of normInterventions) {
      const hit = rule.interventions.some((ri) => containsTerm(intv.norm, normalizeHicText(ri)));
      if (hit) {
        alerts.push({
          level: "CRITICAL",
          code: rule.code,
          conditionFlag: matchedCond.raw,
          intervention: intv.raw,
          message: `${rule.message} (flag: "${matchedCond.raw}", intervention: "${intv.raw}").`,
        });
      }
    }
  }

  const canonical = {
    conditions: normConditions.map((c) => c.norm).sort(stableCompare),
    interventions: normInterventions.map((i) => i.norm).sort(stableCompare),
    codes: alerts.map((a) => `${a.code}:${normalizeHicText(a.intervention)}`).sort(stableCompare),
  };
  const digest = createHash("sha256").update(JSON.stringify(canonical)).digest("hex");

  return { hasContraindication: alerts.length > 0, alerts, digest };
}

const CROSS_PROFESSIONAL_RULES: ReadonlyArray<{
  code: string;
  severity: "HIGH" | "MEDIUM";
  medTerms: readonly string[];
  planTerms: readonly string[];
  message: string;
}> = [
  {
    code: "WARFARIN_VITAMIN_K",
    severity: "HIGH",
    medTerms: ["warfarin", "acitrom", "nicoumalone"],
    planTerms: ["spinach", "palak", "kale", "broccoli", "vitamin k", "methi", "green leafy"],
    message: "Vitamin-K-rich dietary guidance may alter anticoagulant INR. Physician review required (flag only; prescription unchanged).",
  },
  {
    code: "INSULIN_FASTING",
    severity: "HIGH",
    medTerms: ["insulin", "glimepiride", "gliclazide", "sulfonylurea"],
    planTerms: ["fasting", "upvas", "intermittent fast", "skip meal", "low carb crash"],
    message: "Fasting or sharp carbohydrate reduction alongside insulin/sulfonylurea risks hypoglycemia. Physician review required.",
  },
  {
    code: "CKD_HIGH_PROTEIN",
    severity: "HIGH",
    medTerms: ["furosemide", "torsemide", "erythropoietin", "sevelamer", "sodium bicarbonate"],
    planTerms: ["high protein", "whey isolate", "protein powder", "creatine", "potassium rich"],
    message: "High-protein or high-potassium nutrition plan flagged against renal-profile medications. Physician review required.",
  },
  {
    code: "ANTIDEPRESSANT_HERBAL_INTERACTION",
    severity: "MEDIUM",
    medTerms: ["sertraline", "fluoxetine", "escitalopram", "venlafaxine", "amitriptyline"],
    planTerms: ["st john", "ashwagandha high dose", "herbal extract", "kava"],
    message: "Herbal/botanical regimen flagged alongside psychotropic medication. Physician review required.",
  },
];

export function detectCarePlanConflicts(
  activeMedicationNames: readonly string[],
  planItems: ReadonlyArray<{ label: string; guidance: string }>
): CrossProfessionalConflictFlag[] {
  const flags: CrossProfessionalConflictFlag[] = [];
  const normMeds = activeMedicationNames.map((m) => normalizeHicText(m));
  const combinedPlanText = normalizeHicText(
    planItems.map((i) => `${i.label} ${i.guidance}`).join(" ")
  );

  for (const rule of CROSS_PROFESSIONAL_RULES) {
    const matchedMed = normMeds.find((m) =>
      rule.medTerms.some((mt) => containsTerm(m, normalizeHicText(mt)))
    );
    if (!matchedMed) continue;

    const matchedPlan = rule.planTerms.find((pt) =>
      containsTerm(combinedPlanText, normalizeHicText(pt))
    );
    if (!matchedPlan) continue;

    flags.push({
      code: rule.code,
      severity: rule.severity,
      medicationKeyword: matchedMed,
      planKeyword: matchedPlan,
      message: rule.message,
    });
  }

  return flags;
}

export function evaluatePreventiveTriggers(input: {
  ageYears: number;
  weightGrams?: number | null;
  heightCmTenths?: number | null;
  sedentary?: boolean;
  mentalHealthScreenRequested?: boolean;
}): PreventiveSuggestion[] {
  const suggestions: PreventiveSuggestion[] = [];

  if (
    input.weightGrams &&
    input.weightGrams > 0 &&
    input.heightCmTenths &&
    input.heightCmTenths > 0
  ) {
    const kg = input.weightGrams / 1000;
    const meters = input.heightCmTenths / 1000;
    const bmi = kg / (meters * meters);
    if (bmi >= 30) {
      suggestions.push({
        ruleCode: "BMI_GE_30",
        recommendedCategory: "NUTRITION_DIETETICS",
        reason: `BMI ${bmi.toFixed(1)} kg/m² (>= 30.0) meets deterministic nutrition-referral threshold.`,
      });
    }
  }

  if (input.ageYears >= 40 && input.sedentary === true) {
    suggestions.push({
      ruleCode: "AGE_GE_40_SEDENTARY",
      recommendedCategory: "PREVENTIVE_HEALTH",
      reason: "Age >= 40 with sedentary lifestyle flag meets deterministic preventive-review threshold.",
    });
  }

  if (input.mentalHealthScreenRequested === true) {
    suggestions.push({
      ruleCode: "MH_SCREEN_REQUESTED",
      recommendedCategory: "MENTAL_WELLNESS",
      reason: "Patient or clinician requested optional wellness screening.",
    });
  }

  return suggestions;
}
