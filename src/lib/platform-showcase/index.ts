import { badRequest } from "@/lib/errors";
import {
  evaluateCriticalLabSla,
  evaluateStockTransferAndControlledLedger,
  parseSyntheticHl7Oru,
  SAMPLE_HL7_ORU_R01,
  SPECIMEN_REJECTION_CODES,
  simulateEmarAdministration,
} from "./emar-lis-pharmacy";
import {
  evaluateEdTriageAndSurge,
  evaluateNcdCohortRegistry,
  matchHospitalResourceExchange,
} from "./triage-ncd-exchange";
import {
  evaluateProtocolLibrary,
  simulateIntegrationContracts,
} from "./protocols-integrations";
import { SHOWCASE_CATALOG, isShowcaseModuleKey, type ShowcaseModuleKey } from "./types";

export { SHOWCASE_CATALOG, isShowcaseModuleKey, type ShowcaseModuleKey };

export function getShowcaseCatalogPayload() {
  return {
    pitchBoundary: {
      ownerOnly: true,
      syntheticFixturesOnly: true,
      clinicalDataAccess: false as const,
      databaseWrites: false as const,
      externalNetworkCalls: false as const,
      migrationsAdded: 0,
      emarMigration53Authorized: false as const,
      releaseVerdict: "FAIL_HARD_HOLD" as const,
    },
    sampleHl7Message: SAMPLE_HL7_ORU_R01,
    specimenRejectionCodes: SPECIMEN_REJECTION_CODES,
    modules: SHOWCASE_CATALOG,
  };
}

function asObj(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asBool(v: unknown, fallback: boolean): boolean {
  return typeof v === "boolean" ? v : fallback;
}

function asStr(v: unknown, fallback: string, maxLen = 4000): string {
  return typeof v === "string" ? v.slice(0, maxLen) : fallback;
}

function asNum(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

export function runShowcaseSimulation(moduleKey: string, rawBody: unknown) {
  if (!isShowcaseModuleKey(moduleKey)) {
    throw badRequest(`Unknown showcase module "${moduleKey}".`);
  }
  const body = asObj(rawBody);

  switch (moduleKey) {
    case "emar": {
      const outcomeRaw = asStr(body.outcome, "ADMINISTERED", 20);
      const outcome =
        outcomeRaw === "HELD" || outcomeRaw === "REFUSED" || outcomeRaw === "OMITTED"
          ? outcomeRaw
          : "ADMINISTERED";
      return simulateEmarAdministration({
        orderActive: asBool(body.orderActive, true),
        patientIdVerified: asBool(body.patientIdVerified, true),
        uhidOrDobVerified: asBool(body.uhidOrDobVerified, true),
        medicationName: asStr(body.medicationName, "Human Regular Insulin 10 IU", 120),
        documentedAllergies: Array.isArray(body.documentedAllergies)
          ? body.documentedAllergies.filter((x): x is string => typeof x === "string").slice(0, 10)
          : ["Penicillin"],
        routeMatchesOrder: asBool(body.routeMatchesOrder, true),
        doseMatchesOrder: asBool(body.doseMatchesOrder, true),
        timeWindowValid: asBool(body.timeWindowValid, true),
        highAlertDrug: asBool(body.highAlertDrug, true),
        primaryNurseId: asStr(body.primaryNurseId, "nurse_a_synth", 64),
        verifierNurseId: asStr(body.verifierNurseId, "nurse_b_synth", 64),
        outcome,
        exceptionReason: asStr(body.exceptionReason, "", 240),
        offlineAttempt: asBool(body.offlineAttempt, false),
      });
    }
    case "lis":
      return {
        parsedHl7: parseSyntheticHl7Oru(asStr(body.hl7Message, SAMPLE_HL7_ORU_R01, 4000)),
        slaEscalation: evaluateCriticalLabSla({
          minutesSinceFlagged: asNum(body.minutesSinceFlagged, 18),
          acknowledged: asBool(body.acknowledged, false),
          slaTargetMinutes: asNum(body.slaTargetMinutes, 15),
          trendReadings: Array.isArray(body.trendReadings)
            ? body.trendReadings.filter((x): x is number => typeof x === "number").slice(0, 20)
            : [4.2, 4.9, 5.7, 6.4],
        }),
        rejectionCodes: SPECIMEN_REJECTION_CODES,
      };
    case "pharmacy": {
      const clsRaw = asStr(body.scheduleClass, "X", 10);
      const scheduleClass = clsRaw === "GENERAL" || clsRaw === "H1" ? clsRaw : "X";
      return evaluateStockTransferAndControlledLedger({
        batchRecallLocked: asBool(body.batchRecallLocked, false),
        expired: asBool(body.expired, false),
        quantitySent: asNum(body.quantitySent, 20),
        quantityReceived: asNum(body.quantityReceived, 20),
        openingBalance: asNum(body.openingBalance, 10),
        dispensedControlledQty: asNum(body.dispensedControlledQty, 2),
        scheduleClass,
        pharmacistId: asStr(body.pharmacistId, "pharm_1_synth", 64),
        witnessId: asStr(body.witnessId, "pharm_2_synth", 64),
      });
    }
    case "ed-triage":
      return evaluateEdTriageAndSurge({
        surgeMode: asBool(body.surgeMode, false),
        surgeExtraBeds: asNum(body.surgeExtraBeds, 25),
        arrivals: [
          { id: "arr_1", label: "Arrival A (Synthetic)", immediateLifeThreat: asBool(body.caseALifeThreat, false), spo2Pct: asNum(body.caseASpo2, 86), systolicMmHg: 84, heartRateBpm: 136, expectedResources: 3 },
          { id: "arr_2", label: "Arrival B (Synthetic)", immediateLifeThreat: false, spo2Pct: 98, systolicMmHg: 122, heartRateBpm: 88, expectedResources: 1 },
          { id: "arr_3", label: "Arrival C (Synthetic)", immediateLifeThreat: false, spo2Pct: 94, systolicMmHg: 108, heartRateBpm: 104, expectedResources: 2, clinicianOverrideLevel: body.overrideLevelC === 2 ? 2 : null },
        ],
      });
    case "ncd":
      return evaluateNcdCohortRegistry({
        diabetesAlertHba1c: asNum(body.hba1cThreshold, 8.0),
        hypertensionAlertSbp: asNum(body.sbpThreshold, 140),
        overdueDays: asNum(body.overdueDays, 90),
        members: [
          { anonCode: "NCD-001", condition: "DIABETES", hba1cPct: 8.6, daysSinceLastVisit: 102, optedInConsent: true },
          { anonCode: "NCD-002", condition: "DIABETES", hba1cPct: 6.7, daysSinceLastVisit: 40, optedInConsent: true },
          { anonCode: "NCD-003", condition: "HYPERTENSION", systolicMmHg: 152, daysSinceLastVisit: 95, optedInConsent: true },
          { anonCode: "NCD-004", condition: "HYPERTENSION", systolicMmHg: 126, daysSinceLastVisit: 120, optedInConsent: false },
        ],
      });
    case "resource-exchange":
      return matchHospitalResourceExchange({
        requiredBloodGroup: asStr(body.requiredBloodGroup, "O-", 6),
        minIcuBeds: asNum(body.minIcuBeds, 1),
        maxStaleMinutes: asNum(body.maxStaleMinutes, 30),
        feeds: [
          { facilityCode: "PARTNER-A", city: "Jaipur (Synth)", signedOptIn: true, minutesSinceUpdate: asNum(body.partnerAAgeMin, 12), icuBedsFree: 3, ventilatorsFree: 2, bloodUnits: { "O-": 2, "A+": 6 } },
          { facilityCode: "PARTNER-B", city: "Jaipur (Synth)", signedOptIn: true, minutesSinceUpdate: 48, icuBedsFree: 5, ventilatorsFree: 4, bloodUnits: { "O-": 1, "B+": 4 } },
          { facilityCode: "UNSIGNED-C", city: "Jaipur (Synth)", signedOptIn: false, minutesSinceUpdate: 5, icuBedsFree: 10, ventilatorsFree: 6, bloodUnits: { "O-": 8 } },
        ],
      });
    case "protocols":
      return evaluateProtocolLibrary({
        query: asStr(body.query, "", 80),
        includeSuperseded: asBool(body.includeSuperseded, false),
      });
    case "integrations": {
      const stepRaw = asStr(body.abdmStep, "CONSENT_GRANTED", 32);
      const abdmStep =
        stepRaw === "CONSENT_REQUESTED" || stepRaw === "DATA_PULLED" || stepRaw === "CONSENT_REVOKED"
          ? stepRaw
          : "CONSENT_GRANTED";
      return simulateIntegrationContracts({
        abdmStep,
        webhookTamperTest: asBool(body.webhookTamperTest, false),
        dltTemplateRegistered: asBool(body.dltTemplateRegistered, false),
        turnConfigured: asBool(body.turnConfigured, false),
        rmpVerified: asBool(body.rmpVerified, false),
        grievanceDaysOpen: asNum(body.grievanceDaysOpen, 2),
        caregiverProxyExpired: asBool(body.caregiverProxyExpired, false),
      });
    }
  }
}
