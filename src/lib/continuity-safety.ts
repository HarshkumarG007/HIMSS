/**
 * Pure deterministic helpers for Slice 16A:
 *  - Post-Discharge Patient-Reported Outcome (PRO) red-flag screening
 *  - "Patient Never Gets Lost" continuity scorecard stage builder
 *
 * SAFETY BOUNDARY:
 *  - Deterministic screening ONLY — NOT autonomous diagnosis or emergency triage.
 *  - Never suppresses or hides clinical concerns; patients experiencing severe symptoms
 *    in India must be instructed to dial 112 / 108 or visit Emergency immediately.
 */

export interface ProCheckInInput {
  painScore: number;
  feverReported: boolean;
  breathingDifficulty: boolean;
  woundConcern: boolean;
  medAdherence: "AS_PRESCRIBED" | "MISSED_DOSES" | "STOPPED";
}

export interface ProRedFlagResult {
  escalationTriggered: boolean;
  severity: "CRITICAL" | "WARNING" | null;
  code: string | null;
  reasons: string[];
  disclaimer: string;
}

export const PRO_DISCLAIMER =
  "Deterministic symptom screening only — NOT an emergency dispatch or clinical diagnosis. For severe symptoms in India dial 112 / 108 immediately.";

export function evaluateProRedFlags(input: ProCheckInInput): ProRedFlagResult {
  const reasons: string[] = [];
  let critical = false;
  let warning = false;

  if (input.breathingDifficulty) {
    critical = true;
    reasons.push("Patient reported breathing difficulty (urgent clinical review required).");
  }
  if (input.painScore >= 8) {
    critical = true;
    reasons.push(`Severe pain score reported (${input.painScore}/10 >= 8).`);
  } else if (input.painScore >= 6) {
    warning = true;
    reasons.push(`Elevated pain score reported (${input.painScore}/10).`);
  }
  if (input.feverReported && input.woundConcern) {
    critical = true;
    reasons.push("Fever combined with wound concern (possible infection screening flag).");
  } else if (input.woundConcern) {
    warning = true;
    reasons.push("Wound concern reported.");
  } else if (input.feverReported) {
    warning = true;
    reasons.push("Post-discharge fever reported.");
  }
  if (input.medAdherence === "STOPPED") {
    warning = true;
    reasons.push("Patient reported stopping prescribed medication.");
  }

  return {
    escalationTriggered: critical || warning,
    severity: critical ? "CRITICAL" : warning ? "WARNING" : null,
    code: critical ? "PRO_RED_FLAG_CRITICAL" : warning ? "PRO_CHECKIN_WARNING" : null,
    reasons,
    disclaimer: PRO_DISCLAIMER,
  };
}

export type ContinuityStageKey =
  | "REGISTRATION"
  | "CONSULTATION"
  | "DIAGNOSTICS"
  | "TREATMENT_PLAN"
  | "FOLLOW_UP"
  | "RECOVERY_CHECKIN";

export type ContinuityStageStatus = "COMPLETED" | "PENDING" | "DUE" | "OVERDUE" | "NOT_ORDERED";

export interface ContinuityPatientSummaryInput {
  patientId: string;
  uhid: string;
  fullName: string;
  hasSignedConsultation: boolean;
  totalLabOrders: number;
  verifiedLabOrders: number;
  hasActiveCarePlanOrRx: boolean;
  followUpStatuses: Array<{ status: string; dueDate: Date }>;
  outcomeCount: number;
  openCriticalAlertCount: number;
  now?: Date;
}

export interface ContinuityPatientRow {
  patientId: string;
  uhid: string;
  fullName: string;
  openCriticalAlertCount: number;
  needsAttention: boolean;
  completionPct: number;
  stages: Record<ContinuityStageKey, ContinuityStageStatus>;
}

export function computeContinuityRow(input: ContinuityPatientSummaryInput): ContinuityPatientRow {
  const now = input.now ?? new Date();
  const hasOverdueFollowUp = input.followUpStatuses.some(
    (f) => (f.status === "DUE" || f.status === "REMINDED_DEMO_NOOP") && f.dueDate.getTime() < now.getTime()
  );
  const hasOpenFollowUp = input.followUpStatuses.some(
    (f) => f.status === "DUE" || f.status === "REMINDED_DEMO_NOOP" || f.status === "BOOKED"
  );
  const hasCompletedFollowUp = input.followUpStatuses.some((f) => f.status === "COMPLETED");

  const stages: Record<ContinuityStageKey, ContinuityStageStatus> = {
    REGISTRATION: "COMPLETED",
    CONSULTATION: input.hasSignedConsultation ? "COMPLETED" : "PENDING",
    DIAGNOSTICS:
      input.totalLabOrders === 0
        ? "NOT_ORDERED"
        : input.verifiedLabOrders >= input.totalLabOrders
          ? "COMPLETED"
          : "PENDING",
    TREATMENT_PLAN: input.hasActiveCarePlanOrRx ? "COMPLETED" : "PENDING",
    FOLLOW_UP: hasOverdueFollowUp
      ? "OVERDUE"
      : hasCompletedFollowUp
        ? "COMPLETED"
        : hasOpenFollowUp
          ? "DUE"
          : "PENDING",
    RECOVERY_CHECKIN: input.outcomeCount > 0 ? "COMPLETED" : "PENDING",
  };

  const tracked = Object.values(stages).filter((s) => s !== "NOT_ORDERED");
  const completed = tracked.filter((s) => s === "COMPLETED").length;
  const completionPct = tracked.length > 0 ? Math.round((completed / tracked.length) * 100) : 0;

  return {
    patientId: input.patientId,
    uhid: input.uhid,
    fullName: input.fullName,
    openCriticalAlertCount: input.openCriticalAlertCount,
    needsAttention:
      input.openCriticalAlertCount > 0 ||
      stages.FOLLOW_UP === "OVERDUE" ||
      (input.totalLabOrders > 0 && input.verifiedLabOrders < input.totalLabOrders),
    completionPct,
    stages,
  };
}
