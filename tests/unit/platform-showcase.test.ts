import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  SHOWCASE_CATALOG,
  getShowcaseCatalogPayload,
  runShowcaseSimulation,
} from "@/lib/platform-showcase";
import {
  SAMPLE_HL7_ORU_R01,
  evaluateCriticalLabSla,
  evaluateStockTransferAndControlledLedger,
  parseSyntheticHl7Oru,
  simulateEmarAdministration,
} from "@/lib/platform-showcase/emar-lis-pharmacy";
import {
  evaluateEdTriageAndSurge,
  evaluateNcdCohortRegistry,
  matchHospitalResourceExchange,
} from "@/lib/platform-showcase/triage-ncd-exchange";
import {
  evaluateProtocolLibrary,
  simulateIntegrationContracts,
  verifyDemoPaymentWebhook,
} from "@/lib/platform-showcase/protocols-integrations";

describe("Owner-only Stakeholder Pitch Showcase (GAP-01..GAP-08)", () => {
  it("keeps strict zero-DB, zero-PHI, and unauthorized-M53 boundaries in catalog", () => {
    const payload = getShowcaseCatalogPayload();
    expect(SHOWCASE_CATALOG).toHaveLength(8);
    expect(payload.pitchBoundary.ownerOnly).toBe(true);
    expect(payload.pitchBoundary.clinicalDataAccess).toBe(false);
    expect(payload.pitchBoundary.databaseWrites).toBe(false);
    expect(payload.pitchBoundary.externalNetworkCalls).toBe(false);
    expect(payload.pitchBoundary.migrationsAdded).toBe(0);
    expect(payload.pitchBoundary.emarMigration53Authorized).toBe(false);
    expect(payload.pitchBoundary.releaseVerdict).toBe("FAIL_HARD_HOLD");
    expect(() => runShowcaseSimulation("unknown_key", {})).toThrow(/Unknown showcase module/);
  });

  it("GAP-01 eMAR enforces 2-ID, allergy, dual-witness, offline block & exception reason", () => {
    const base = {
      orderActive: true,
      patientIdVerified: true,
      uhidOrDobVerified: true,
      medicationName: "Human Regular Insulin 10 IU",
      documentedAllergies: ["Penicillin"],
      routeMatchesOrder: true,
      doseMatchesOrder: true,
      timeWindowValid: true,
      highAlertDrug: true,
      primaryNurseId: "nurse_a",
      verifierNurseId: "nurse_b",
      outcome: "ADMINISTERED" as const,
    };

    const ok = simulateEmarAdministration(base);
    expect(ok.allowed).toBe(true);
    expect(ok.appendOnlyEventHash).toHaveLength(24);

    expect(simulateEmarAdministration({ ...base, offlineAttempt: true }).allowed).toBe(false);
    expect(simulateEmarAdministration({ ...base, patientIdVerified: false }).allowed).toBe(false);
    expect(
      simulateEmarAdministration({ ...base, medicationName: "Penicillin G" }).allowed
    ).toBe(false);
    expect(simulateEmarAdministration({ ...base, verifierNurseId: "nurse_a" }).allowed).toBe(false);
    expect(
      simulateEmarAdministration({ ...base, outcome: "OMITTED", exceptionReason: "no" }).allowed
    ).toBe(false);

    const held = simulateEmarAdministration({
      ...base,
      outcome: "HELD",
      exceptionReason: "BP 84/50 held pending MD review",
    });
    expect(held.allowed).toBe(true);
    expect(held.escalationAlert).toContain("CLINICIAN_REVIEW_QUEUED");
  });

  it("GAP-02 LIS parses HL7 ORU^R01 and escalates unacknowledged critical results past SLA", () => {
    const parsed = parseSyntheticHl7Oru(SAMPLE_HL7_ORU_R01);
    expect(parsed.validHeader).toBe(true);
    expect(parsed.observations).toHaveLength(2);
    expect(parsed.observations[0].critical).toBe(true);
    expect(parsed.observations[1].critical).toBe(false);

    const bad = parseSyntheticHl7Oru("MSH|^~\\&|A|B|C|D|2026||ADT^A01|1|P|2.5");
    expect(bad.validHeader).toBe(false);
    expect(bad.warnings.length).toBeGreaterThan(0);

    expect(
      evaluateCriticalLabSla({ minutesSinceFlagged: 5, acknowledged: false, slaTargetMinutes: 15 })
        .escalationTier
    ).toBe("TIER_1_DUTY_DOCTOR");
    expect(
      evaluateCriticalLabSla({ minutesSinceFlagged: 18, acknowledged: false, slaTargetMinutes: 15 })
        .escalationTier
    ).toBe("TIER_2_SENIOR_RESIDENT");
    expect(
      evaluateCriticalLabSla({
        minutesSinceFlagged: 32,
        acknowledged: false,
        slaTargetMinutes: 15,
        trendReadings: [4.2, 6.4],
      }).escalationTier
    ).toBe("TIER_3_HOD_ESCALATED");
  });

  it("GAP-03 Pharmacy blocks recalled/expired transfers, flags variance & requires dual-sign Schedule X", () => {
    const good = evaluateStockTransferAndControlledLedger({
      batchRecallLocked: false,
      expired: false,
      quantitySent: 10,
      quantityReceived: 8,
      openingBalance: 10,
      dispensedControlledQty: 2,
      scheduleClass: "X",
      pharmacistId: "p1",
      witnessId: "p2",
    });
    expect(good.transferAllowed).toBe(true);
    expect(good.transferVariance).toBe(-2);
    expect(good.varianceFlagged).toBe(true);
    expect(good.controlledDispenseAllowed).toBe(true);
    expect(good.closingBalance).toBe(8);

    const blocked = evaluateStockTransferAndControlledLedger({
      batchRecallLocked: true,
      expired: true,
      quantitySent: 10,
      quantityReceived: 10,
      openingBalance: 1,
      dispensedControlledQty: 5,
      scheduleClass: "X",
      pharmacistId: "p1",
      witnessId: "p1",
    });
    expect(blocked.transferAllowed).toBe(false);
    expect(blocked.controlledDispenseAllowed).toBe(false);
    expect(blocked.closingBalance).toBe(1);
  });

  it("GAP-04..GAP-07 cover ED surge, NCD opt-in, stale resource feeds, and expired SOP banners", () => {
    const triage = evaluateEdTriageAndSurge({
      surgeMode: true,
      surgeExtraBeds: 20,
      arrivals: [
        { id: "1", label: "A", immediateLifeThreat: false, spo2Pct: 98, systolicMmHg: 120, heartRateBpm: 80, expectedResources: 1 },
        { id: "2", label: "B", immediateLifeThreat: false, spo2Pct: 86, systolicMmHg: 84, heartRateBpm: 135, expectedResources: 3 },
      ],
    });
    expect(triage.surgeExtraBedsAllocated).toBe(20);
    expect(triage.queue[0].id).toBe("2");
    expect(triage.queue[0].disasterTempId).toMatch(/^MCI-2026-\d{4}$/);

    const ncd = evaluateNcdCohortRegistry({
      members: [
        { anonCode: "N1", condition: "DIABETES", hba1cPct: 8.5, daysSinceLastVisit: 100, optedInConsent: true },
        { anonCode: "N2", condition: "HYPERTENSION", systolicMmHg: 120, daysSinceLastVisit: 120, optedInConsent: false },
      ],
    });
    expect(ncd.enrolled).toBe(1);
    expect(ncd.excludedNoConsent).toBe(1);
    expect(ncd.recallQueueCount).toBe(1);

    const exch = matchHospitalResourceExchange({
      requiredBloodGroup: "O-",
      minIcuBeds: 1,
      maxStaleMinutes: 30,
      feeds: [
        { facilityCode: "F1", city: "City", signedOptIn: true, minutesSinceUpdate: 10, icuBedsFree: 2, ventilatorsFree: 1, bloodUnits: { "O-": 2 } },
        { facilityCode: "F2", city: "City", signedOptIn: true, minutesSinceUpdate: 45, icuBedsFree: 4, ventilatorsFree: 2, bloodUnits: { "O-": 1 } },
        { facilityCode: "F3", city: "City", signedOptIn: false, minutesSinceUpdate: 2, icuBedsFree: 9, ventilatorsFree: 9, bloodUnits: { "O-": 9 } },
      ],
    });
    expect(exch.excludedUnsignedCount).toBe(1);
    expect(exch.matches[0].facilityCode).toBe("F1");
    expect(exch.matches[1].feedStatus).toBe("STALE_VERIFY_BY_PHONE");

    const prot = evaluateProtocolLibrary({ query: "sepsis", includeSuperseded: true });
    expect(prot.protocols).toHaveLength(2);
    expect(prot.protocols.find((p) => p.version === 2)?.warningBanner).toContain("REVIEW EXPIRED");
  });

  it("GAP-08 verifies HMAC webhook tamper/replay protection & zero live external calls", () => {
    const secret = "test-secret-only";
    const body = '{"event":"payment.captured"}';
    const sig = createHmac("sha256", secret).update(body).digest("hex");

    expect(
      verifyDemoPaymentWebhook({ payloadJson: body, signatureHex: sig, signingSecret: secret, idempotencyKey: "k1", seenKeys: [] }).accepted
    ).toBe(true);
    expect(
      verifyDemoPaymentWebhook({ payloadJson: body, signatureHex: sig, signingSecret: secret, idempotencyKey: "k1", seenKeys: ["k1"] }).status
    ).toBe("IDEMPOTENT_REPLAY_IGNORED");
    expect(
      verifyDemoPaymentWebhook({ payloadJson: body, signatureHex: "0".repeat(64), signingSecret: secret, idempotencyKey: "k2", seenKeys: [] }).status
    ).toBe("REJECTED_BAD_SIGNATURE");

    const sim = simulateIntegrationContracts({ abdmStep: "CONSENT_REVOKED", webhookTamperTest: true, grievanceDaysOpen: 10, caregiverProxyExpired: true });
    expect(sim.liveExternalCallsMade).toBe(0);
    expect(sim.paymentWebhookContract.accepted).toBe(false);
    expect(sim.dpdpGrievanceAndProxy.slaBreached).toBe(true);
    expect(sim.dpdpGrievanceAndProxy.caregiverProxyAccess).toBe("EXPIRED_DENIED");
  });
});
