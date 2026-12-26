import { createHash } from "node:crypto";

/**
 * Pure deterministic pitch-sandbox engines for GAP-01 (eMAR), GAP-02 (LIS), and GAP-03 (Pharmacy).
 * ZERO database access, ZERO real PHI, ZERO clinical authorization.
 */

export interface EmarSimulationInput {
  orderActive: boolean;
  patientIdVerified: boolean;
  uhidOrDobVerified: boolean;
  medicationName: string;
  documentedAllergies: readonly string[];
  routeMatchesOrder: boolean;
  doseMatchesOrder: boolean;
  timeWindowValid: boolean;
  highAlertDrug: boolean;
  primaryNurseId: string;
  verifierNurseId?: string;
  outcome: "ADMINISTERED" | "HELD" | "REFUSED" | "OMITTED";
  exceptionReason?: string;
  offlineAttempt?: boolean;
}

export interface EmarSimulationResult {
  allowed: boolean;
  recordedOutcome: string | null;
  failedSteps: string[];
  passedSteps: string[];
  escalationAlert: string | null;
  appendOnlyEventHash: string | null;
  sbarHandoverNote: string;
  disclaimer: string;
}

export function simulateEmarAdministration(input: EmarSimulationInput): EmarSimulationResult {
  const passedSteps: string[] = [];
  const failedSteps: string[] = [];

  if (input.offlineAttempt) {
    failedSteps.push("STEP-OFFLINE: Offline ADMINISTERED writes are strictly prohibited (live PG 18 required).");
  } else {
    passedSteps.push("STEP-01: Live authoritative connection asserted.");
  }

  if (input.orderActive) passedSteps.push("STEP-02: Active valid medication order confirmed.");
  else failedSteps.push("STEP-02: Inactive/cancelled medication order blocked.");

  if (input.patientIdVerified && input.uhidOrDobVerified) {
    passedSteps.push("STEP-03: 2-identifier bedside patient match confirmed.");
  } else {
    failedSteps.push("STEP-03: Failed 2-identifier patient match (CH-19 wrong-patient safeguard).");
  }

  const medNorm = input.medicationName.trim().toLowerCase();
  const allergyHit = input.documentedAllergies.find((a) => {
    const alg = a.trim().toLowerCase();
    return alg.length >= 3 && (medNorm.includes(alg) || alg.includes(medNorm));
  });
  if (allergyHit) {
    failedSteps.push(`STEP-04: Allergy conflict detected (${allergyHit}) — administration blocked pending doctor override.`);
  } else {
    passedSteps.push("STEP-04: Allergy cross-check clear against synthetic patient profile.");
  }

  if (!input.primaryNurseId.trim()) failedSteps.push("STEP-05: Authorized nurse identity required.");
  else passedSteps.push(`STEP-05: Nurse identity recorded (${input.primaryNurseId.trim()}).`);

  if (input.outcome === "ADMINISTERED") {
    if (input.routeMatchesOrder && input.doseMatchesOrder && input.timeWindowValid) {
      passedSteps.push("STEP-06: Five Rights check (drug, dose, route, time, patient) passed.");
    } else {
      failedSteps.push("STEP-06: Five Rights mismatch (dose, route, or time window outside policy).");
    }
    if (input.highAlertDrug) {
      const vId = input.verifierNurseId?.trim() ?? "";
      if (!vId || vId === input.primaryNurseId.trim()) {
        failedSteps.push("STEP-07: High-alert medication requires distinct second nurse witness (CH-20).");
      } else {
        passedSteps.push(`STEP-07: Dual-witness verified (${input.primaryNurseId.trim()} <> ${vId}).`);
      }
    } else {
      passedSteps.push("STEP-07: Standard-risk medication (dual witness not mandated).");
    }
  } else {
    const reason = input.exceptionReason?.trim() ?? "";
    if (reason.length < 5) {
      failedSteps.push(`STEP-06: Outcome ${input.outcome} requires structured clinical reason (>=5 chars, CH-21).`);
    } else {
      passedSteps.push(`STEP-06: Structured exception reason documented (${input.outcome}).`);
    }
  }

  const allowed = failedSteps.length === 0;
  const escalationAlert =
    !allowed
      ? `BLOCKED_SAFETY_EVENT: ${failedSteps[0]}`
      : input.outcome !== "ADMINISTERED"
        ? `CLINICIAN_REVIEW_QUEUED: Dose ${input.outcome} — notify attending physician (CH-21).`
        : null;

  const appendOnlyEventHash = allowed
    ? createHash("sha256")
        .update(
          JSON.stringify({
            med: input.medicationName.trim(),
            outcome: input.outcome,
            primary: input.primaryNurseId.trim(),
            verifier: input.verifierNurseId?.trim() || null,
            sandbox: "EMAR-PITCH-ONLY",
          })
        )
        .digest("hex")
        .slice(0, 24)
    : null;

  const sbarHandoverNote = allowed
    ? `S: Synthetic dose ${input.outcome} (${input.medicationName}). B: Active inpatient order verified. A: ${escalationAlert ? "Exception flagged for review" : "No safety exceptions"}. R: Reconcile on next shift handover.`
    : `S: Attempt blocked before recording. R: Resolve ${failedSteps.length} safeguard failure(s) before retry.`;

  return {
    allowed,
    recordedOutcome: allowed ? input.outcome : null,
    failedSteps,
    passedSteps,
    escalationAlert,
    appendOnlyEventHash,
    sbarHandoverNote,
    disclaimer: "PITCH SANDBOX ONLY — Migration #53+ is UNAUTHORIZED; CH-18..CH-22 remain UNVALIDATED.",
  };
}

export const SAMPLE_HL7_ORU_R01 = [
  "MSH|^~\\&|LAB_SIM|HOSP_DEMO|HOSPITALOS|FAC_MAIN|202612261000||ORU^R01|MSG1001|P|2.5",
  "PID|1||SYNTH-UHID-001||SYNTHETIC^PATIENT||19850101|M",
  "OBR|1|ORD-101|ACC-2026-009|2823-3^Potassium^LN",
  "OBX|1|NM|2823-3^Potassium^LN||6.4|mmol/L|3.5-5.1|HH|||F",
  "OBX|2|NM|718-7^Hemoglobin^LN||13.2|g/dL|12.0-16.0|N|||F",
].join("\r");

export interface ParsedHl7Obx {
  setId: string;
  code: string;
  label: string;
  value: string;
  unit: string;
  referenceRange: string;
  abnormalFlag: string;
  critical: boolean;
}

export function parseSyntheticHl7Oru(rawMessage: string): {
  validHeader: boolean;
  messageType: string | null;
  observations: ParsedHl7Obx[];
  warnings: string[];
  disclaimer: string;
} {
  const lines = rawMessage
    .split(/\r\n|\r|\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const warnings: string[] = [];
  let validHeader = false;
  let messageType: string | null = null;
  const observations: ParsedHl7Obx[] = [];

  for (const line of lines) {
    const fields = line.split("|");
    if (fields[0] === "MSH") {
      messageType = fields[8] ?? null;
      validHeader = messageType === "ORU^R01";
      if (!validHeader) {
        warnings.push(`Unsupported HL7 message type "${messageType ?? "missing"}" (expected ORU^R01).`);
      }
    } else if (fields[0] === "OBX") {
      const codeParts = (fields[3] ?? "").split("^");
      const flag = (fields[8] ?? "").trim().toUpperCase();
      observations.push({
        setId: fields[1] ?? "?",
        code: codeParts[0] ?? "",
        label: codeParts[1] ?? "Unknown analyte",
        value: fields[5] ?? "",
        unit: fields[6] ?? "",
        referenceRange: fields[7] ?? "",
        abnormalFlag: flag || "N",
        critical: flag === "HH" || flag === "LL" || flag === "AA",
      });
    }
  }

  if (!validHeader) warnings.push("Missing valid MSH header for ORU^R01 message.");
  if (observations.length === 0) warnings.push("No OBX result segments found.");

  return {
    validHeader,
    messageType,
    observations,
    warnings,
    disclaimer: "PREVIEW PARSER ONLY — Zero live analyzer ASTM/HL7 bridge connected; never auto-posts clinical results.",
  };
}

export const SPECIMEN_REJECTION_CODES = [
  { code: "HEMOLYZED", label: "Hemolyzed specimen — recollect fresh venous draw" },
  { code: "CLOTTED", label: "Clotted EDTA sample — recollect immediately" },
  { code: "QNS", label: "Quantity Not Sufficient (QNS)" },
  { code: "UNLABELED", label: "Unlabeled / mismatched barcode container (CH-02)" },
] as const;

export function evaluateCriticalLabSla(input: {
  minutesSinceFlagged: number;
  acknowledged: boolean;
  slaTargetMinutes?: number;
  trendReadings?: readonly number[];
}) {
  const target = Math.max(5, Math.min(input.slaTargetMinutes ?? 15, 120));
  const elapsed = Math.max(0, input.minutesSinceFlagged);
  let tier: "ACKNOWLEDGED" | "TIER_1_DUTY_DOCTOR" | "TIER_2_SENIOR_RESIDENT" | "TIER_3_HOD_ESCALATED" =
    "TIER_1_DUTY_DOCTOR";
  if (input.acknowledged) tier = "ACKNOWLEDGED";
  else if (elapsed >= target * 2) tier = "TIER_3_HOD_ESCALATED";
  else if (elapsed >= target) tier = "TIER_2_SENIOR_RESIDENT";

  const readings = (input.trendReadings ?? []).filter((n) => Number.isFinite(n));
  const trendDelta =
    readings.length >= 2 ? Math.round((readings[readings.length - 1] - readings[0]) * 100) / 100 : null;

  return {
    slaTargetMinutes: target,
    elapsedMinutes: elapsed,
    breached: !input.acknowledged && elapsed >= target,
    escalationTier: tier,
    trendDelta,
    trendDirection: trendDelta === null ? "INSUFFICIENT_DATA" : trendDelta > 0 ? "RISING" : trendDelta < 0 ? "FALLING" : "STABLE",
  };
}

export function evaluateStockTransferAndControlledLedger(input: {
  batchRecallLocked: boolean;
  expired: boolean;
  quantitySent: number;
  quantityReceived: number;
  openingBalance: number;
  dispensedControlledQty: number;
  scheduleClass: "GENERAL" | "H1" | "X";
  pharmacistId: string;
  witnessId?: string;
}) {
  const transferErrors: string[] = [];
  if (input.batchRecallLocked) transferErrors.push("Recalled lot is strictly locked from inter-facility transfer.");
  if (input.expired) transferErrors.push("Expired batch cannot be transferred (FEFO safety block).");
  if (!Number.isInteger(input.quantitySent) || input.quantitySent <= 0) {
    transferErrors.push("quantitySent must be a positive integer.");
  }
  if (!Number.isInteger(input.quantityReceived) || input.quantityReceived < 0) {
    transferErrors.push("quantityReceived must be a non-negative integer.");
  }
  const variance = input.quantityReceived - input.quantitySent;
  const controlledErrors: string[] = [];
  const requiresDualSign = input.scheduleClass === "H1" || input.scheduleClass === "X";
  if (requiresDualSign) {
    const p = input.pharmacistId.trim();
    const w = input.witnessId?.trim() ?? "";
    if (!p || !w || p === w) {
      controlledErrors.push(`Schedule ${input.scheduleClass} register requires two distinct signatories (pharmacistId <> witnessId).`);
    }
  }
  if (!Number.isInteger(input.dispensedControlledQty) || input.dispensedControlledQty < 0) {
    controlledErrors.push("dispensedControlledQty must be a non-negative integer.");
  } else if (input.dispensedControlledQty > input.openingBalance) {
    controlledErrors.push("Insufficient controlled-drug stock balance (negative inventory blocked).");
  }

  return {
    transferAllowed: transferErrors.length === 0,
    transferVariance: variance,
    varianceFlagged: transferErrors.length === 0 && variance !== 0,
    transferErrors,
    controlledDispenseAllowed: controlledErrors.length === 0,
    closingBalance: controlledErrors.length === 0 ? input.openingBalance - input.dispensedControlledQty : input.openingBalance,
    requiresDualSign,
    controlledErrors,
    disclaimer: "PITCH SANDBOX ONLY — Candidate #54 not created; Drugs & Cosmetics Rules SOP review pending.",
  };
}
