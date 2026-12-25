/**
 * Explainable NEWS2-Inspired Physiological Early Warning Screening Score.
 *
 * BOUNDARIES:
 *  - Screening calculation only — NOT calibrated on a real hospital cohort,
 *    NOT cleared as CDSCO Medical Device Software (MDSW), and NEVER replaces
 *    bedside clinical judgment or local Rapid Response Team SOPs.
 */

export interface EarlyWarningInput {
  respRatePerMin?: number | null;
  spo2Pct?: number | null;
  onSupplementalOxygen?: boolean;
  systolicMmHg?: number | null;
  heartRateBpm?: number | null;
  tempCelsiusTenths?: number | null;
  gcsScore?: number | null;
}

export interface EarlyWarningComponent {
  parameter: string;
  valueLabel: string;
  points: number;
  note: string;
}

export interface EarlyWarningResult {
  aggregateScore: number;
  hasSingleParameterThree: boolean;
  parametersEvaluated: number;
  missingParameters: string[];
  riskBand: "LOW" | "LOW_MEDIUM" | "MEDIUM" | "HIGH";
  recommendedReviewCadence: string;
  components: EarlyWarningComponent[];
  disclaimer: string;
}

export const EARLY_WARNING_DISCLAIMER =
  "NEWS2-inspired deterministic screening calculation ONLY. NOT calibrated, NOT CDSCO MDSW cleared, and NOT a diagnosis or autonomous escalation order. Final clinical triage belongs strictly to qualified clinicians.";

export function computeEarlyWarningScore(input: EarlyWarningInput): EarlyWarningResult {
  const components: EarlyWarningComponent[] = [];
  const missing: string[] = [];

  // Respiration rate (/min)
  if (input.respRatePerMin == null) {
    missing.push("respRatePerMin");
  } else {
    const rr = input.respRatePerMin;
    const pts = rr <= 8 || rr >= 25 ? 3 : rr >= 21 ? 2 : rr <= 11 ? 1 : 0;
    components.push({
      parameter: "Respiratory Rate",
      valueLabel: `${rr} /min`,
      points: pts,
      note: pts === 3 ? "Extreme range (<=8 or >=25)" : pts > 0 ? "Outside 12-20 /min" : "Baseline band",
    });
  }

  // SpO2 Scale 1 (%)
  if (input.spo2Pct == null) {
    missing.push("spo2Pct");
  } else {
    const spo2 = input.spo2Pct;
    const pts = spo2 <= 91 ? 3 : spo2 <= 93 ? 2 : spo2 <= 95 ? 1 : 0;
    components.push({
      parameter: "SpO2 (Scale 1)",
      valueLabel: `${spo2}%`,
      points: pts,
      note: pts === 3 ? "Severe hypoxemia band (<=91%)" : pts > 0 ? "Below 96%" : "Baseline band",
    });
  }

  // Supplemental oxygen
  if (input.onSupplementalOxygen) {
    components.push({
      parameter: "Supplemental Oxygen",
      valueLabel: "Yes",
      points: 2,
      note: "Air vs oxygen modifier",
    });
  }

  // Systolic BP (mmHg)
  if (input.systolicMmHg == null) {
    missing.push("systolicMmHg");
  } else {
    const sbp = input.systolicMmHg;
    const pts = sbp <= 90 || sbp >= 220 ? 3 : sbp <= 100 ? 2 : sbp <= 110 ? 1 : 0;
    components.push({
      parameter: "Systolic BP",
      valueLabel: `${sbp} mm[Hg]`,
      points: pts,
      note: pts === 3 ? "Critical BP band (<=90 or >=220)" : pts > 0 ? "Borderline low SBP" : "Baseline band",
    });
  }

  // Pulse / Heart Rate (/min)
  if (input.heartRateBpm == null) {
    missing.push("heartRateBpm");
  } else {
    const hr = input.heartRateBpm;
    const pts = hr <= 40 || hr >= 131 ? 3 : hr >= 111 ? 2 : hr <= 50 || hr >= 91 ? 1 : 0;
    components.push({
      parameter: "Heart Rate",
      valueLabel: `${hr} /min`,
      points: pts,
      note: pts === 3 ? "Extreme pulse band (<=40 or >=131)" : pts > 0 ? "Outside 51-90 /min" : "Baseline band",
    });
  }

  // Temperature (tenths of Celsius)
  if (input.tempCelsiusTenths == null) {
    missing.push("tempCelsiusTenths");
  } else {
    const c = input.tempCelsiusTenths / 10;
    const pts = c <= 35.0 ? 3 : c >= 39.1 ? 2 : c <= 36.0 || c >= 38.1 ? 1 : 0;
    components.push({
      parameter: "Temperature",
      valueLabel: `${c.toFixed(1)} Cel`,
      points: pts,
      note: pts === 3 ? "Hypothermia band (<=35.0 C)" : pts > 0 ? "Outside 36.1-38.0 C" : "Baseline band",
    });
  }

  // Consciousness proxy (GCS < 15 => altered)
  if (input.gcsScore == null) {
    missing.push("gcsScore");
  } else {
    const pts = input.gcsScore < 15 ? 3 : 0;
    components.push({
      parameter: "Consciousness (GCS)",
      valueLabel: `${input.gcsScore}/15`,
      points: pts,
      note: pts === 3 ? "New confusion / reduced GCS (<15)" : "Alert (15/15)",
    });
  }

  const aggregateScore = components.reduce((acc, c) => acc + c.points, 0);
  const hasSingleParameterThree = components.some((c) => c.points === 3);

  let riskBand: EarlyWarningResult["riskBand"] = "LOW";
  let recommendedReviewCadence = "Routine observations per hospital SOP (verify clinician judgement).";
  if (aggregateScore >= 7) {
    riskBand = "HIGH";
    recommendedReviewCadence = "Urgent bedside senior clinician / emergency review immediately per local protocol.";
  } else if (aggregateScore >= 5) {
    riskBand = "MEDIUM";
    recommendedReviewCadence = "Prompt clinician assessment and closer observation frequency per local protocol.";
  } else if (hasSingleParameterThree) {
    riskBand = "LOW_MEDIUM";
    recommendedReviewCadence = "Single-parameter score of 3 warrants prompt ward clinician review per local protocol.";
  }

  return {
    aggregateScore,
    hasSingleParameterThree,
    parametersEvaluated: 6 - missing.length,
    missingParameters: missing,
    riskBand,
    recommendedReviewCadence,
    components,
    disclaimer: EARLY_WARNING_DISCLAIMER,
  };
}
