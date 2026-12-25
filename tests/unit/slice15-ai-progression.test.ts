import { describe, expect, it } from "vitest";
import { deidentifyForAi } from "@/lib/ai/deidentify";
import { validateLocalAiEndpoint } from "@/lib/ai/provider";
import { computeEarlyWarningScore } from "@/lib/ai/early-warning";
import { checkStarterDrugInteractions } from "@/lib/ai/drug-interaction-starter";
import {
  buildClinicalSafetyBrief,
  buildMultilingualPatientHandout,
  buildSoapDraftFromNote,
  rankClinicalCodeSuggestions,
} from "@/lib/ai/local-engines";
import {
  computeEwmaForecast,
  forecastLabTatBreachRisk,
  forecastPharmacyStockout,
  parseNaturalLanguageOpsQuery,
} from "@/lib/ai/ops-forecast";
import { buildFhirR4PatientBundle } from "@/lib/fhir-mapper";
import { STAFF_LANG_ORDER, STAFF_NAV_LABELS } from "@/lib/i18n/staff";
import { hasPermission } from "@/lib/rbac";
import { createAbdmConsentSchema } from "@/validators/slice15-ai-progression";

describe("Slice 15 — Local Air-Gapped AI Engines & Future Progressions", () => {
  it("redacts direct identifiers and hard-refuses mental-health notes", () => {
    const res = deidentifyForAi(
      "Ramesh Kumar phone +91-9876543210 email ramesh@example.invalid UHID HMS-2026-00123 ABHA 12-3456-7890-1234 PAN ABCDE1234F DOB: 1990-01-02 PIN: 110001",
      { patientName: "Ramesh Kumar" }
    );
    expect(res.sanitizedText).not.toContain("9876543210");
    expect(res.sanitizedText).not.toContain("ramesh@example.invalid");
    expect(res.sanitizedText).not.toContain("HMS-2026-00123");
    expect(res.sanitizedText).not.toContain("12-3456-7890-1234");
    expect(res.sanitizedText).not.toContain("ABCDE1234F");
    expect(res.sanitizedText).not.toContain("Ramesh Kumar");
    expect(res.redactionCount).toBeGreaterThanOrEqual(6);

    expect(() =>
      deidentifyForAi("Confidential psychotherapy session details", { sourceCategory: "MENTAL_HEALTH" })
    ).toThrow(/MHCA 2017/i);
    expect(() => deidentifyForAi("Review mental health note from yesterday")).toThrow(/blocked/i);
  });

  it("blocks public cloud LLM endpoints and permits loopback/LAN only", () => {
    expect(validateLocalAiEndpoint("https://api.openai.com/v1").allowed).toBe(false);
    expect(validateLocalAiEndpoint("https://generativelanguage.googleapis.com").allowed).toBe(false);
    expect(validateLocalAiEndpoint("http://user:pass@localhost:11434").allowed).toBe(false);
    expect(validateLocalAiEndpoint("http://127.0.0.1:11434").allowed).toBe(true);
    expect(validateLocalAiEndpoint("http://localhost:11434").allowed).toBe(true);
    expect(validateLocalAiEndpoint("http://192.168.1.50:11434").allowed).toBe(true);
  });

  it("structures SOAP drafts, extracts vitals, ranks starter codes, and creates 5-language handout drafts", () => {
    const soap = buildSoapDraftFromNote(
      "Fever for 3 days. BP 140/90, SpO2 93%, Temp 101.2 F, HR 110. Suspect viral illness. Advise hydration."
    );
    expect(soap.extractedVitals.bloodPressure).toBe("140/90");
    expect(soap.extractedVitals.spo2).toBe("93%");
    expect(soap.assessmentDraft.length).toBe(1);
    expect(soap.planDraft.length).toBe(1);
    expect(soap.missingSafetyChecks.some((c) => c.toLowerCase().includes("allergy"))).toBe(true);
    expect(soap.needsClinicianReview).toBe(true);

    const ranked = rankClinicalCodeSuggestions("sugar fever", undefined, 5);
    expect(ranked.suggestions.length).toBeGreaterThan(0);

    for (const lang of STAFF_LANG_ORDER) {
      const handout = buildMultilingualPatientHandout({
        language: lang,
        careInstructions: "Rest and hydrate. Contact +91-9876543210 if needed.",
        followUpDays: 5,
      });
      expect(handout.bodyText).not.toContain("9876543210");
      expect(handout.needsClinicianReview).toBe(true);
      expect(handout.bodyText).toContain(handout.stamp);
    }
  });

  it("computes NEWS2-inspired EWS scores, starter DDI findings, and cited safety briefs", () => {
    const high = computeEarlyWarningScore({
      respRatePerMin: 28,
      spo2Pct: 89,
      onSupplementalOxygen: true,
      systolicMmHg: 86,
      heartRateBpm: 135,
      tempCelsiusTenths: 396,
      gcsScore: 14,
    });
    expect(high.riskBand).toBe("HIGH");
    expect(high.aggregateScore).toBeGreaterThanOrEqual(7);

    const ddi = checkStarterDrugInteractions(["Warfarin 5mg", "Ibuprofen 400mg", "Diclofenac 50mg"]);
    expect(ddi.findings.some((f) => f.ruleId === "DDI_WARFARIN_NSAID" && f.severity === "CRITICAL")).toBe(true);
    expect(ddi.findings.some((f) => f.ruleId === "DDI_DUAL_NSAID")).toBe(true);

    const brief = buildClinicalSafetyBrief({
      patientId: "pat_1",
      allergies: [{ id: "a1", substance: "Penicillin", severity: "SEVERE" }],
      activeMedications: [{ id: "m1", medicationName: "Warfarin" }, { id: "m2", medicationName: "Ibuprofen" }],
      spo2Series: [
        { recordedAt: "2026-12-25T10:00:00Z", spo2Pct: 91 },
        { recordedAt: "2026-12-25T08:00:00Z", spo2Pct: 97 },
      ],
    });
    expect(brief.mentalHealthNotesIncluded).toBe(false);
    expect(brief.trendObservations.some((t) => t.includes("Downward SpO2"))).toBe(true);
    expect(brief.citations.some((c) => c.id === "a1")).toBe(true);
  });

  it("produces EWMA forecasts, stockout days-of-cover, TAT breach risk, and SQL-free NL intents", () => {
    const ewma = computeEwmaForecast([10, 12, 14, 15, 16, 18, 20]);
    expect(ewma.expected).toBeGreaterThan(10);
    expect(ewma.high).toBeGreaterThanOrEqual(ewma.expected!);

    expect(forecastPharmacyStockout({ medicationId: "m1", genericName: "Paracetamol", onHandQty: 30, dispensedLast30Days: 300 }).riskTier).toBe("CRITICAL");
    expect(forecastPharmacyStockout({ medicationId: "m2", genericName: "Amoxicillin", onHandQty: 50, dispensedLast30Days: 0 }).riskTier).toBe("NO_RECENT_USAGE");

    expect(forecastLabTatBreachRisk({ activePendingCount: 12, avgObservedMinutes: 260, targetMinutes: 240 }).riskBand).toBe("HIGH");
    expect(forecastLabTatBreachRisk({ activePendingCount: 1, avgObservedMinutes: null, targetMinutes: 240 }).ratioToTarget).toBeNull();

    const parsed = parseNaturalLanguageOpsQuery("DROP TABLE Patient; show bed occupancy last 7 days");
    expect(parsed.intent).toBe("BED_OCCUPANCY");
    expect(parsed.windowDays).toBe(7);
    expect(parsed.sqlGenerated).toBe(false);
  });

  it("upgrades FHIR R4 bundle with Condition, Immunization, CarePlan while preserving DEMO/HTEST/R tags", () => {
    const bundle = buildFhirR4PatientBundle({
      facilityCode: "MAIN",
      patient: { id: "p1", uhid: "HMS-1", fullName: "Synthetic Demo", gender: "OTHER", dateOfBirth: null, phone: "9000000000" },
      allergies: [],
      vitals: [],
      conditions: [{ id: "c1", displayName: "Hypertension", code: "I10", codeSystem: "ICD_10", status: "ACTIVE" }],
      immunizations: [{ id: "i1", vaccineName: "Influenza", cvxCode: "140", doseNumber: 1, lotNumber: "LOT1", administeredAt: new Date("2026-12-01T00:00:00Z") }],
      carePlans: [{ id: "cp1", title: "Nutrition Plan", serviceCategory: "NUTRITION_DIETETICS", status: "ACTIVE" }],
    });
    const types = bundle.entry.map((e) => e.resource.resourceType);
    expect(types).toContain("Condition");
    expect(types).toContain("Immunization");
    expect(types).toContain("CarePlan");
    expect(bundle.meta.tag.some((t) => t.code === "DEMO")).toBe(true);
    expect(bundle.meta.security.some((s) => s.code === "HTEST")).toBe(true);
  });

  it("maintains full 30-item staff nav translations across all 5 languages and strict RBAC boundaries", () => {
    const enKeys = Object.keys(STAFF_NAV_LABELS.EN).sort();
    expect(enKeys.length).toBeGreaterThanOrEqual(30);
    for (const lang of STAFF_LANG_ORDER) {
      expect(Object.keys(STAFF_NAV_LABELS[lang]).sort()).toEqual(enKeys);
    }

    // Security regression: LAB_TECH must NEVER hold dpdp:requests_manage or outbox:manage
    expect(hasPermission("LAB_TECH", "dpdp:requests_manage")).toBe(false);
    expect(hasPermission("LAB_TECH", "outbox:manage")).toBe(false);
    // Least privilege: PRIVACY_OFFICER and ADMIN do not hold clinical AI assist
    expect(hasPermission("PRIVACY_OFFICER", "ai:clinical_assist")).toBe(false);
    expect(hasPermission("PRIVACY_OFFICER", "ai:ops_assist")).toBe(false);
    expect(hasPermission("ADMIN", "ai:clinical_assist")).toBe(false);
    expect(hasPermission("DOCTOR", "ai:clinical_assist")).toBe(true);
    expect(hasPermission("ADMIN", "ai:ops_assist")).toBe(true);

    // Local ABDM consent schema MUST reject mentalHealthExcluded: false
    expect(
      createAbdmConsentSchema.safeParse({
        patientId: "pat_1",
        artefactRef: "CA-100",
        purposeCode: "CAREMGT",
        hiTypes: ["OPConsultation"],
        mentalHealthExcluded: false,
        validFrom: "2026-12-25T00:00:00.000Z",
        validUntil: "2027-01-25T00:00:00.000Z",
      }).success
    ).toBe(false);
  });
});
