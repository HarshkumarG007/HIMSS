/**
 * Pure deterministic pitch-sandbox engines for GAP-04 (ED Triage/Surge),
 * GAP-05 (NCD Registries), and GAP-06 (Zero-PHI Resource Exchange).
 * ZERO database access, ZERO real PHI, ZERO clinical authorization.
 */

export interface TriageArrivalInput {
  id: string;
  label: string;
  immediateLifeThreat: boolean;
  spo2Pct: number;
  systolicMmHg: number;
  heartRateBpm: number;
  expectedResources: number;
  clinicianOverrideLevel?: 1 | 2 | 3 | 4 | 5 | null;
}

export function evaluateEdTriageAndSurge(input: {
  surgeMode: boolean;
  surgeExtraBeds: number;
  arrivals: readonly TriageArrivalInput[];
  year?: number;
}) {
  const year = input.year ?? 2026;
  const triaged = input.arrivals.map((a, idx) => {
    let computedLevel: 1 | 2 | 3 | 4 | 5 = 5;
    if (a.immediateLifeThreat || a.spo2Pct < 88 || a.systolicMmHg < 80) computedLevel = 1;
    else if (a.spo2Pct < 92 || a.systolicMmHg < 90 || a.heartRateBpm >= 130) computedLevel = 2;
    else if (a.expectedResources >= 2) computedLevel = 3;
    else if (a.expectedResources === 1) computedLevel = 4;

    const effectiveLevel = a.clinicianOverrideLevel ?? computedLevel;
    return {
      id: a.id,
      label: a.label,
      disasterTempId: input.surgeMode ? `MCI-${year}-${String(idx + 1).padStart(4, "0")}` : null,
      identityStatus: input.surgeMode ? "PENDING_DEFERRED_MERGE" : "SYNTHETIC_DEMO_RECORD",
      computedLevel,
      effectiveLevel,
      overriddenByClinician: a.clinicianOverrideLevel !== null && a.clinicianOverrideLevel !== undefined,
      mandatoryHumanReview: true,
    };
  });

  triaged.sort((a, b) => a.effectiveLevel - b.effectiveLevel || a.label.localeCompare(b.label));

  return {
    surgeMode: input.surgeMode,
    surgeExtraBedsAllocated: input.surgeMode ? Math.max(0, Math.min(input.surgeExtraBeds, 200)) : 0,
    queue: triaged,
    disclaimer: "NOT A VALIDATED TRIAGE TOOL — Candidate #56; licensed nurse/physician assessment mandatory; never replaces 108/112.",
  };
}

export interface NcdCohortMember {
  anonCode: string;
  condition: "DIABETES" | "HYPERTENSION";
  hba1cPct?: number;
  systolicMmHg?: number;
  daysSinceLastVisit: number;
  optedInConsent: boolean;
}

export function evaluateNcdCohortRegistry(input: {
  members: readonly NcdCohortMember[];
  diabetesAlertHba1c?: number;
  hypertensionAlertSbp?: number;
  overdueDays?: number;
}) {
  const hba1cCut = input.diabetesAlertHba1c ?? 8.0;
  const sbpCut = input.hypertensionAlertSbp ?? 140;
  const overdueCut = input.overdueDays ?? 90;

  let enrolled = 0;
  let excludedNoConsent = 0;
  let highRiskCount = 0;
  let recallQueueCount = 0;
  const recallBatch: Array<{ anonCode: string; reason: string; dispatchMode: "DEMO_NOOP" }> = [];

  for (const m of input.members) {
    if (!m.optedInConsent) {
      excludedNoConsent += 1;
      continue;
    }
    enrolled += 1;
    const highRisk =
      (m.condition === "DIABETES" && (m.hba1cPct ?? 0) >= hba1cCut) ||
      (m.condition === "HYPERTENSION" && (m.systolicMmHg ?? 0) >= sbpCut);
    if (highRisk) highRiskCount += 1;
    if (m.daysSinceLastVisit >= overdueCut) {
      recallQueueCount += 1;
      recallBatch.push({
        anonCode: m.anonCode,
        reason: `${m.condition} overdue >= ${overdueCut}d`,
        dispatchMode: "DEMO_NOOP",
      });
    }
  }

  return {
    zeroPhi: true,
    enrolled,
    excludedNoConsent,
    highRiskCount,
    controlRatePct: enrolled > 0 ? Math.round(((enrolled - highRiskCount) / enrolled) * 1000) / 10 : null,
    recallQueueCount,
    recallBatch,
    disclaimer: "PITCH SANDBOX ONLY — Candidate #57; opt-in consent enforced; live SMS/WhatsApp reminders disabled (DEMO_NOOP).",
  };
}

export interface PartnerHospitalFeed {
  facilityCode: string;
  city: string;
  signedOptIn: boolean;
  minutesSinceUpdate: number;
  icuBedsFree: number;
  ventilatorsFree: number;
  bloodUnits: Record<string, number>;
}

export function matchHospitalResourceExchange(input: {
  feeds: readonly PartnerHospitalFeed[];
  requiredBloodGroup?: string;
  minIcuBeds?: number;
  maxStaleMinutes?: number;
}) {
  const maxStale = Math.max(5, Math.min(input.maxStaleMinutes ?? 30, 240));
  const minIcu = Math.max(0, input.minIcuBeds ?? 0);
  const bg = input.requiredBloodGroup?.trim().toUpperCase() || null;

  const matches = input.feeds
    .filter((f) => f.signedOptIn)
    .map((f) => {
      const stale = f.minutesSinceUpdate > maxStale;
      const bloodCount = bg ? (f.bloodUnits[bg] ?? 0) : null;
      const meetsCapacity =
        f.icuBedsFree >= minIcu && (bg === null || (bloodCount !== null && bloodCount > 0));
      return {
        facilityCode: f.facilityCode,
        city: f.city,
        icuBedsFree: f.icuBedsFree,
        ventilatorsFree: f.ventilatorsFree,
        matchingBloodUnits: bloodCount,
        minutesSinceUpdate: f.minutesSinceUpdate,
        feedStatus: stale ? "STALE_VERIFY_BY_PHONE" : "FRESH",
        meetsCapacity,
        phoneConfirmationRequired: true,
        containsPhi: false,
      };
    })
    .sort((a, b) => {
      if (a.feedStatus !== b.feedStatus) return a.feedStatus === "FRESH" ? -1 : 1;
      if (a.meetsCapacity !== b.meetsCapacity) return a.meetsCapacity ? -1 : 1;
      return b.icuBedsFree - a.icuBedsFree;
    });

  return {
    zeroPhi: true,
    maxStaleMinutes: maxStale,
    excludedUnsignedCount: input.feeds.filter((f) => !f.signedOptIn).length,
    matches,
    disclaimer: "PITCH SANDBOX ONLY — Candidate #58; partner MOUs pending; ALWAYS confirm availability by phone before ambulance dispatch.",
  };
}
