/**
 * Zero-PHI Statistical Operational Forecasting & Allow-Listed Natural-Language Ops Query Parser.
 *
 * SECURITY & HONESTY INVARIANTS:
 *  - ZERO raw SQL generation or execution from natural language.
 *  - Uses transparent EWMA / run-rate arithmetic with explicit sample size and uncertainty bands.
 */

export interface EwmaForecastResult {
  method: "EWMA_LOCAL_ALPHA_0.35";
  sampleSize: number;
  expected: number | null;
  low: number | null;
  high: number | null;
  note: string;
}

export function computeEwmaForecast(series: readonly number[], alpha = 0.35): EwmaForecastResult {
  const clean = series.filter((v) => Number.isFinite(v) && v >= 0);
  if (clean.length === 0) {
    return {
      method: "EWMA_LOCAL_ALPHA_0.35",
      sampleSize: 0,
      expected: null,
      low: null,
      high: null,
      note: "Insufficient historical observations.",
    };
  }
  let level = clean[0];
  let sqErrSum = 0;
  for (let i = 1; i < clean.length; i++) {
    const err = clean[i] - level;
    sqErrSum += err * err;
    level = alpha * clean[i] + (1 - alpha) * level;
  }
  const std = clean.length > 1 ? Math.sqrt(sqErrSum / (clean.length - 1)) : level * 0.2;
  const expected = Math.round(level * 10) / 10;
  return {
    method: "EWMA_LOCAL_ALPHA_0.35",
    sampleSize: clean.length,
    expected,
    low: Math.max(0, Math.round((level - std) * 10) / 10),
    high: Math.round((level + std) * 10) / 10,
    note:
      clean.length < 7
        ? "Low sample size (<7 periods); treat uncertainty band as wide."
        : "Exponentially weighted smoothing estimate from tenant aggregates only.",
  };
}

export interface StockoutForecastItem {
  medicationId: string;
  genericName: string;
  onHandQty: number;
  avgDailyDispensed: number;
  estimatedDaysOfCover: number | null;
  riskTier: "CRITICAL" | "WARNING" | "ADEQUATE" | "NO_RECENT_USAGE";
}

export function forecastPharmacyStockout(input: {
  medicationId: string;
  genericName: string;
  onHandQty: number;
  dispensedLast30Days: number;
}): StockoutForecastItem {
  const avgDaily = Math.round((Math.max(0, input.dispensedLast30Days) / 30) * 100) / 100;
  if (input.onHandQty <= 0) {
    return {
      medicationId: input.medicationId,
      genericName: input.genericName,
      onHandQty: input.onHandQty,
      avgDailyDispensed: avgDaily,
      estimatedDaysOfCover: 0,
      riskTier: "CRITICAL",
    };
  }
  if (avgDaily <= 0) {
    return {
      medicationId: input.medicationId,
      genericName: input.genericName,
      onHandQty: input.onHandQty,
      avgDailyDispensed: 0,
      estimatedDaysOfCover: null,
      riskTier: "NO_RECENT_USAGE",
    };
  }
  const days = Math.round((input.onHandQty / avgDaily) * 10) / 10;
  return {
    medicationId: input.medicationId,
    genericName: input.genericName,
    onHandQty: input.onHandQty,
    avgDailyDispensed: avgDaily,
    estimatedDaysOfCover: days,
    riskTier: days <= 7 ? "CRITICAL" : days <= 21 ? "WARNING" : "ADEQUATE",
  };
}

export function forecastLabTatBreachRisk(input: {
  activePendingCount: number;
  avgObservedMinutes: number | null;
  targetMinutes: number;
}): { riskBand: "LOW" | "MODERATE" | "HIGH"; ratioToTarget: number | null; rationale: string } {
  if (input.targetMinutes <= 0 || input.avgObservedMinutes === null) {
    return {
      riskBand: "LOW",
      ratioToTarget: null,
      rationale: "Insufficient completed lab orders to estimate turnaround-time drift.",
    };
  }
  const ratio = Math.round((input.avgObservedMinutes / input.targetMinutes) * 100) / 100;
  if (ratio >= 1.1 || (ratio >= 0.9 && input.activePendingCount >= 10)) {
    return {
      riskBand: "HIGH",
      ratioToTarget: ratio,
      rationale: `Observed average TAT (${input.avgObservedMinutes}m) is near/above target (${input.targetMinutes}m) with ${input.activePendingCount} pending.`,
    };
  }
  if (ratio >= 0.8) {
    return {
      riskBand: "MODERATE",
      ratioToTarget: ratio,
      rationale: `Observed average TAT (${input.avgObservedMinutes}m) is approaching target (${input.targetMinutes}m).`,
    };
  }
  return {
    riskBand: "LOW",
    ratioToTarget: ratio,
    rationale: `Observed average TAT (${input.avgObservedMinutes}m) is comfortably below target (${input.targetMinutes}m).`,
  };
}

export type OpsQueryIntent =
  | "BED_OCCUPANCY"
  | "WAIT_TIME_TREND"
  | "PHARMACY_STOCKOUT_RISK"
  | "LAB_TAT_RISK"
  | "STALLED_REFERRALS"
  | "FOLLOWUPS_DUE"
  | "OPEN_DPDP_REQUESTS"
  | "UNKNOWN";

export interface ParsedOpsQuery {
  intent: OpsQueryIntent;
  windowDays: 7 | 30 | 90;
  matchedKeywords: string[];
  explanation: string;
  sqlGenerated: false;
}

/**
 * Strictly allow-listed intent parser. NEVER builds or executes SQL from user text.
 */
export function parseNaturalLanguageOpsQuery(rawQuery: string): ParsedOpsQuery {
  const q = rawQuery.normalize("NFKC").toLowerCase();
  const windowDays: 7 | 30 | 90 = /\b(?:90|quarter|3\s*month)/.test(q)
    ? 90
    : /\b(?:7|week|today|yesterday)/.test(q)
      ? 7
      : 30;

  const rules: Array<{ intent: OpsQueryIntent; words: string[]; explanation: string }> = [
    { intent: "PHARMACY_STOCKOUT_RISK", words: ["stock", "pharmacy", "medicine", "drug", "expiry", "run out"], explanation: "Mapped to zero-PHI pharmacy days-of-cover forecast." },
    { intent: "LAB_TAT_RISK", words: ["lab", "tat", "turnaround", "diagnostic", "overdue test"], explanation: "Mapped to laboratory turnaround-time risk summary." },
    { intent: "BED_OCCUPANCY", words: ["bed", "ward", "occupancy", "icu", "available bed"], explanation: "Mapped to live bed status aggregate." },
    { intent: "STALLED_REFERRALS", words: ["referral", "stalled", "hic", "pending review"], explanation: "Mapped to >24h stalled care-referral count." },
    { intent: "FOLLOWUPS_DUE", words: ["follow-up", "followup", "follow up", "vaccine due", "recall"], explanation: "Mapped to follow-up reminder queue counts." },
    { intent: "OPEN_DPDP_REQUESTS", words: ["dpdp", "privacy", "erasure", "data request"], explanation: "Mapped to open DPDP request metadata counts." },
    { intent: "WAIT_TIME_TREND", words: ["wait", "queue", "token", "delay", "eta", "no-show", "noshow"], explanation: "Mapped to OPD queue wait-time EWMA summary." },
  ];

  for (const r of rules) {
    const matched = r.words.filter((w) => q.includes(w));
    if (matched.length > 0) {
      return {
        intent: r.intent,
        windowDays,
        matchedKeywords: matched,
        explanation: r.explanation,
        sqlGenerated: false,
      };
    }
  }

  return {
    intent: "UNKNOWN",
    windowDays,
    matchedKeywords: [],
    explanation:
      "Query did not match an allow-listed operational intent. Try asking about bed occupancy, wait time, pharmacy stock, lab TAT, stalled referrals, follow-ups due, or open DPDP requests.",
    sqlGenerated: false,
  };
}
