import { createHash } from "node:crypto";
import type { AllergySeverity, VitalFlag } from "@/generated/prisma/client";

/**
 * Deterministic OPD Clinical Safety Screening Engine (ADR-031).
 *
 * IMPORTANT BOUNDARY:
 *  - ZERO AI / LLM diagnosis or automated dosing.
 *  - This is a deterministic screening baseline ONLY — NOT a licensed comprehensive
 *    drug-interaction database or medical device.
 *  - Valid UCUM units never imply clinical safety or calibrated sensor accuracy.
 *  - Final clinical judgment belongs solely to the licensed practitioner.
 */

export const UCUM_VITALS_UNITS = {
  systolicMmHg: "mm[Hg]",
  diastolicMmHg: "mm[Hg]",
  heartRateBpm: "/min",
  tempCelsiusTenths: "0.1 Cel",
  spo2Pct: "%",
  respRatePerMin: "/min",
  weightGrams: "g",
  heightCmTenths: "0.1 cm",
} as const;

export const CLINICAL_DISCLAIMER =
  "Deterministic evaluation screen only — NOT a comprehensive drug-interaction database. Final prescribing judgment belongs solely to the licensed clinician.";

const DRUG_CLASS_SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  penicillin: [
    "penicillin",
    "amoxicillin",
    "amoxycillin",
    "amoxyclav",
    "amoxiclav",
    "ampicillin",
    "augmentin",
    "co-amoxiclav",
    "piperacillin",
    "cloxacillin",
    "flucloxacillin",
  ],
  cephalosporin: [
    "cephalosporin",
    "cefixime",
    "cefuroxime",
    "ceftriaxone",
    "cephalexin",
    "cefpodoxime",
    "cefadroxil",
  ],
  sulfa: [
    "sulfa",
    "sulpha",
    "sulfonamide",
    "sulphonamide",
    "sulfamethoxazole",
    "sulphamethoxazole",
    "cotrimoxazole",
    "co-trimoxazole",
    "bactrim",
    "septran",
    "sulfasalazine",
  ],
  nsaid: [
    "nsaid",
    "ibuprofen",
    "diclofenac",
    "naproxen",
    "aspirin",
    "acetylsalicylic",
    "ecosprin",
    "combiflam",
    "ketorolac",
    "aceclofenac",
    "piroxicam",
    "mefenamic",
  ],
  fluoroquinolone: [
    "fluoroquinolone",
    "ciprofloxacin",
    "levofloxacin",
    "ofloxacin",
    "moxifloxacin",
  ],
  paracetamol: ["paracetamol", "acetaminophen", "crocin", "dolo", "calpol"],
};

export interface ActiveAllergyInput {
  id: string;
  substance: string;
  reaction: string;
  severity: AllergySeverity;
}

export interface SafetyAlert {
  level: "CRITICAL" | "WARNING";
  kind: "ALLERGY_CONFLICT" | "DUPLICATE_MEDICATION" | "VITAL_CRITICAL" | "VITAL_ABNORMAL";
  code: string;
  message: string;
  allergyId?: string;
  allergen?: string;
  reaction?: string;
  medicine?: string;
  severity?: AllergySeverity;
}

export interface MedSafetyResult {
  hasCriticalAllergyConflict: boolean;
  alerts: SafetyAlert[];
  disclaimer: string;
}

/**
 * Normalizes medication / allergen strings defensively against Unicode width variants,
 * combining accents, zero-width invisibles (U+200B/200C/200D/FEFF/00AD), and non-ASCII
 * hyphens so obfuscated strings cannot bypass deterministic allergy screening.
 */
function norm(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, "")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

const INORGANIC_SULFUR_SALT = /\b(?:sulfates?|sulphates?|sulfites?|sulphites?|sulfur|sulphur|thiosulfate)\b/i;

function tokenize(s: string): string[] {
  return s.split(/[^a-z0-9-]+/).filter((t) => t.length >= 2);
}

function hasClassMatch(normalized: string, tokens: readonly string[], classKey: string, members: readonly string[]): boolean {
  if (classKey === "sulfa" && INORGANIC_SULFUR_SALT.test(normalized) && !/\b(?:sulfa|sulpha|sulfonamide|sulphonamide|sulfamethoxazole|sulphamethoxazole|cotrimoxazole|co-trimoxazole|bactrim|septran|sulfasalazine)\b/i.test(normalized)) {
    return false;
  }
  const all = [classKey, ...members];
  return all.some((term) => {
    if (term.includes("-")) return normalized.includes(term);
    return tokens.some((tok) => tok === term || (term.length >= 5 && tok.startsWith(term)));
  });
}

function matchesAllergySubstance(allergySubstance: string, medicineName: string): boolean {
  const a = norm(allergySubstance);
  const m = norm(medicineName);
  if (a.length < 2 || m.length < 2) return false;
  if (a === m) return true;

  const aTokens = tokenize(a);
  const mTokens = tokenize(m);
  if (aTokens.some((tok) => tok.length >= 3 && mTokens.includes(tok))) return true;
  if (a.length >= 4 && m.includes(a) && !(a === "sulfa" && INORGANIC_SULFUR_SALT.test(m))) return true;

  for (const [classKey, members] of Object.entries(DRUG_CLASS_SYNONYMS)) {
    if (
      hasClassMatch(a, aTokens, classKey, members) &&
      hasClassMatch(m, mTokens, classKey, members)
    ) {
      return true;
    }
  }
  return false;
}

export function evaluateAllergyAndMedSafety(
  activeAllergies: readonly ActiveAllergyInput[],
  newPrescriptions: ReadonlyArray<{ medicineName: string }>,
  priorActiveMeds: readonly string[] = []
): MedSafetyResult {
  const alerts: SafetyAlert[] = [];
  let hasCriticalAllergyConflict = false;

  const seenPrior = new Set(priorActiveMeds.map(norm).filter(Boolean));
  const seenNew = new Set<string>();

  for (const rx of newPrescriptions) {
    const medName = rx.medicineName.trim();
    const medKey = norm(medName);
    if (!medKey) continue;

    for (const allergy of activeAllergies) {
      if (matchesAllergySubstance(allergy.substance, medName)) {
        const isCritical =
          allergy.severity === "SEVERE" || allergy.severity === "LIFE_THREATENING";
        if (isCritical) hasCriticalAllergyConflict = true;
        alerts.push({
          level: isCritical ? "CRITICAL" : "WARNING",
          kind: "ALLERGY_CONFLICT",
          code: isCritical ? "ALLERGY_CRITICAL_MATCH" : "ALLERGY_MODERATE_MATCH",
          message: `Possible ${allergy.severity.replace(/_/g, " ").toLowerCase()} allergy conflict: "${medName}" vs recorded "${allergy.substance}" (${allergy.reaction}).`,
          allergyId: allergy.id,
          allergen: allergy.substance,
          reaction: allergy.reaction,
          medicine: medName,
          severity: allergy.severity,
        });
        // Even moderate/mild recorded allergy conflicts must not be silently skipped on signing
        hasCriticalAllergyConflict = true;
      }
    }

    if (seenNew.has(medKey)) {
      alerts.push({
        level: "WARNING",
        kind: "DUPLICATE_MEDICATION",
        code: "DUPLICATE_RX_IN_ORDER",
        message: `Duplicate medication entry in this prescription: "${medName}".`,
        medicine: medName,
      });
    } else if (seenPrior.has(medKey)) {
      alerts.push({
        level: "WARNING",
        kind: "DUPLICATE_MEDICATION",
        code: "RECENT_ACTIVE_MEDICATION",
        message: `Patient was recently prescribed "${medName}" (verify reconciliation / duration).`,
        medicine: medName,
      });
    }
    seenNew.add(medKey);
  }

  return {
    hasCriticalAllergyConflict,
    alerts,
    disclaimer: CLINICAL_DISCLAIMER,
  };
}

function stableCompare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Computes a deterministic SHA-256 digest binding an allergy-conflict clinician
 * acknowledgement strictly to the exact prescription set (drug, dosage, frequency,
 * duration, instructions), optional appointmentId, AND the exact set of matched
 * active allergies (ID, allergen, reaction, severity, code).
 * Uses locale-independent code-unit sorting.
 */
export function computeAllergyConflictDigest(
  prescriptions: ReadonlyArray<{
    medicineName: string;
    dosage?: string;
    frequency?: string;
    duration?: string;
    instructions?: string | null;
  }>,
  allergyConflictAlerts: readonly SafetyAlert[],
  appointmentId?: string
): string {
  const canonicalRx = prescriptions
    .map((p) => ({
      medicineName: norm(p.medicineName),
      dosage: norm(p.dosage ?? ""),
      frequency: norm(p.frequency ?? ""),
      duration: norm(p.duration ?? ""),
      instructions: norm(p.instructions ?? ""),
    }))
    .sort((a, b) => stableCompare(JSON.stringify(a), JSON.stringify(b)));

  const canonicalConflicts = allergyConflictAlerts
    .filter((a) => a.kind === "ALLERGY_CONFLICT")
    .map((a) => ({
      allergyId: a.allergyId ?? "",
      allergen: norm(a.allergen ?? ""),
      reaction: norm(a.reaction ?? ""),
      medicine: norm(a.medicine ?? ""),
      code: a.code,
      severity: a.severity ?? "",
    }))
    .sort((a, b) => stableCompare(JSON.stringify(a), JSON.stringify(b)));

  return createHash("sha256")
    .update(
      JSON.stringify({
        ...(appointmentId ? { appointmentId } : {}),
        prescriptions: canonicalRx,
        conflicts: canonicalConflicts,
      })
    )
    .digest("hex");
}

export interface VitalsInput {
  systolicMmHg?: number | null;
  diastolicMmHg?: number | null;
  heartRateBpm?: number | null;
  tempCelsiusTenths?: number | null;
  spo2Pct?: number | null;
  respRatePerMin?: number | null;
  weightGrams?: number | null;
  heightCmTenths?: number | null;
}

export function evaluateVitalsSafety(vitals: VitalsInput): {
  criticalFlag: VitalFlag;
  alerts: SafetyAlert[];
  unitMap: typeof UCUM_VITALS_UNITS;
} {
  const alerts: SafetyAlert[] = [];
  let critical = false;
  let abnormal = false;

  const pushCritical = (code: string, message: string) => {
    critical = true;
    alerts.push({ level: "CRITICAL", kind: "VITAL_CRITICAL", code, message });
  };
  const pushWarn = (code: string, message: string) => {
    abnormal = true;
    alerts.push({ level: "WARNING", kind: "VITAL_ABNORMAL", code, message });
  };

  if (vitals.spo2Pct != null) {
    if (vitals.spo2Pct < 90) {
      pushCritical("SPO2_LOW_CRITICAL", `Critical hypoxemia screening alert: SpO2 ${vitals.spo2Pct}% (< 90%). Escalate immediately.`);
    } else if (vitals.spo2Pct < 95) {
      pushWarn("SPO2_LOW", `Low SpO2: ${vitals.spo2Pct}% (90–94%).`);
    }
  }
  if (vitals.systolicMmHg != null) {
    if (vitals.systolicMmHg < 90) {
      pushCritical("SBP_HYPOTENSION", `Critical hypotension alert: SBP ${vitals.systolicMmHg} mm[Hg] (< 90).`);
    } else if (vitals.systolicMmHg >= 180) {
      pushCritical("SBP_HYPERTENSIVE_CRISIS", `Critical hypertension alert: SBP ${vitals.systolicMmHg} mm[Hg] (>= 180).`);
    } else if (vitals.systolicMmHg >= 140) {
      pushWarn("SBP_ELEVATED", `Elevated SBP: ${vitals.systolicMmHg} mm[Hg] (140–179).`);
    }
  }
  if (vitals.diastolicMmHg != null) {
    if (vitals.diastolicMmHg < 50) {
      pushCritical("DBP_HYPOTENSION", `Critical diastolic hypotension alert: DBP ${vitals.diastolicMmHg} mm[Hg] (< 50).`);
    } else if (vitals.diastolicMmHg >= 120) {
      pushCritical("DBP_HYPERTENSIVE_CRISIS", `Critical diastolic alert: DBP ${vitals.diastolicMmHg} mm[Hg] (>= 120).`);
    } else if (vitals.diastolicMmHg >= 90) {
      pushWarn("DBP_ELEVATED", `Elevated DBP: ${vitals.diastolicMmHg} mm[Hg] (>= 90).`);
    }
  }
  if (vitals.heartRateBpm != null) {
    if (vitals.heartRateBpm < 45 || vitals.heartRateBpm > 130) {
      pushCritical("HR_CRITICAL", `Critical heart rate alert: ${vitals.heartRateBpm} /min.`);
    } else if (vitals.heartRateBpm < 60 || vitals.heartRateBpm > 100) {
      pushWarn("HR_ABNORMAL", `Abnormal heart rate: ${vitals.heartRateBpm} /min.`);
    }
  }
  if (vitals.tempCelsiusTenths != null) {
    const c = (vitals.tempCelsiusTenths / 10).toFixed(1);
    if (vitals.tempCelsiusTenths >= 395 || vitals.tempCelsiusTenths < 350) {
      pushCritical("TEMP_CRITICAL", `Critical temperature alert: ${c} Cel.`);
    } else if (vitals.tempCelsiusTenths < 360) {
      pushWarn("TEMP_HYPOTHERMIA_MILD", `Mild hypothermia screening alert: ${c} Cel (35.0–35.9).`);
    } else if (vitals.tempCelsiusTenths >= 380) {
      pushWarn("TEMP_FEVER", `Fever detected: ${c} Cel.`);
    }
  }
  if (vitals.respRatePerMin != null) {
    if (vitals.respRatePerMin < 10 || vitals.respRatePerMin > 28) {
      pushCritical("RR_CRITICAL", `Critical respiratory rate alert: ${vitals.respRatePerMin} /min.`);
    } else if (vitals.respRatePerMin < 12 || vitals.respRatePerMin > 20) {
      pushWarn("RR_ABNORMAL", `Abnormal respiratory rate: ${vitals.respRatePerMin} /min.`);
    }
  }

  return {
    criticalFlag: critical ? "CRITICAL" : abnormal ? "ABNORMAL" : "NORMAL",
    alerts,
    unitMap: UCUM_VITALS_UNITS,
  };
}
