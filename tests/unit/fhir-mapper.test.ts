import { describe, expect, it } from "vitest";
import {
  FHIR_STRICT_UCUM_UNITS,
  buildFhirR4PatientBundle,
  validateAbdmConsentArtefact,
} from "@/lib/fhir-mapper";

describe("Phase 23 — Pure Deterministic Read-Only ABDM / FHIR R4 Bundle Mapper", () => {
  it("uses strictly space-free UCUM units for all Observation quantities", () => {
    for (const [key, unit] of Object.entries(FHIR_STRICT_UCUM_UNITS)) {
      expect(unit, `UCUM unit for ${key} must not contain spaces`).not.toMatch(/\s/);
    }
    expect(FHIR_STRICT_UCUM_UNITS.tempCelsiusTenths).toBe("10*-1.Cel");
    expect(FHIR_STRICT_UCUM_UNITS.heightCmTenths).toBe("10*-1.cm");
  });

  it("builds a FHIR R4 document Bundle excluding MentalHealthNote content", () => {
    const bundle = buildFhirR4PatientBundle({
      facilityCode: "MAIN",
      patient: {
        id: "pat_1",
        uhid: "HIMS-2026-00001",
        fullName: "Synthetic Patient",
        gender: "FEMALE",
        dateOfBirth: new Date("1990-05-10T00:00:00Z"),
        phone: "9876543210",
      },
      allergies: [
        {
          id: "alg_1",
          substance: "Peanut",
          reaction: "Urticaria",
          severity: "SEVERE",
          status: "ACTIVE",
        },
      ],
      vitals: [
        {
          id: "vit_1",
          recordedAt: new Date("2026-12-24T09:00:00Z"),
          systolicMmHg: 120,
          diastolicMmHg: 80,
          heartRateBpm: 72,
          tempCelsiusTenths: 368,
          spo2Pct: 98,
          respRatePerMin: 16,
          weightGrams: 65000,
          heightCmTenths: 1650,
        },
      ],
    });

    expect(bundle.resourceType).toBe("Bundle");
    expect(bundle.type).toBe("document");
    expect(bundle.identifier.value).toBe(bundle.id);
    const serialized = JSON.stringify(bundle);
    expect(serialized).not.toContain("MentalHealthNote");
    const types = bundle.entry.map((e) => e.resource.resourceType);
    expect(types).toContain("Composition");
    const comp = bundle.entry.find((e) => e.resource.resourceType === "Composition")?.resource as {
      author?: unknown[];
    };
    expect(comp.author?.length).toBeGreaterThanOrEqual(1);
    expect(types).toContain("Patient");
    expect(types).toContain("AllergyIntolerance");
    expect(types.filter((t) => t === "Observation")).toHaveLength(8);
  });

  it("maps ENTERED_IN_ERROR allergies to verificationStatus entered-in-error without clinicalStatus", () => {
    const bundle = buildFhirR4PatientBundle({
      facilityCode: "MAIN",
      patient: {
        id: "pat_2",
        uhid: "HIMS-2026-00002",
        fullName: "Synthetic Two",
        gender: "MALE",
        dateOfBirth: null,
        phone: "9876543211",
      },
      allergies: [
        {
          id: "alg_err",
          substance: "Sulfa",
          reaction: "Misattributed",
          severity: "MILD",
          status: "ENTERED_IN_ERROR",
        },
      ],
      vitals: [],
    });
    const allergy = bundle.entry.find((e) => e.resource.resourceType === "AllergyIntolerance")
      ?.resource as Record<string, unknown>;
    expect(allergy.clinicalStatus).toBeUndefined();
    expect(JSON.stringify(allergy.verificationStatus)).toContain("entered-in-error");
  });

  it("validates ABDM consent artefact structures with excludeMentalHealth enforced true", () => {
    const valid = validateAbdmConsentArtefact({
      consentId: "consent-abdm-001",
      patientAbhaAddress: "patient.demo@sbx",
      purposeCode: "CAREMGT",
      hiTypes: ["OPConsultation", "Prescription"],
      dateRangeFrom: "2026-01-01T00:00:00Z",
      dateRangeTo: "2026-12-24T00:00:00Z",
      expiryAt: "2027-01-01T00:00:00Z",
    });
    expect(valid.excludeMentalHealth).toBe(true);

    expect(() =>
      validateAbdmConsentArtefact({
        consentId: "consent-abdm-002",
        patientAbhaAddress: "invalid-address",
        purposeCode: "CAREMGT",
        hiTypes: ["OPConsultation"],
        dateRangeFrom: "2026-01-01T00:00:00Z",
        dateRangeTo: "2026-12-24T00:00:00Z",
        expiryAt: "2027-01-01T00:00:00Z",
        excludeMentalHealth: false,
      })
    ).toThrow();
  });
});
