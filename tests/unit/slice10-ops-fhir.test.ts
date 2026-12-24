import { describe, expect, it } from "vitest";
import { isRbcBloodCompatible } from "@/services/hospital-ops-service";
import { buildFhirR4PatientBundle } from "@/lib/fhir-mapper";

describe("Slice 10 — Blood Bank ABO/Rh Compatibility & Extended FHIR R4 Bundle", () => {
  it("enforces RBC ABO+Rh donor->recipient compatibility strictly", () => {
    expect(isRbcBloodCompatible("O_NEG", "A_POS")).toBe(true);
    expect(isRbcBloodCompatible("O_NEG", "AB_POS")).toBe(true);
    expect(isRbcBloodCompatible("A_POS", "AB_POS")).toBe(true);
    expect(isRbcBloodCompatible("O_POS", "O_NEG")).toBe(false);
    expect(isRbcBloodCompatible("A_POS", "B_POS")).toBe(false);
    expect(isRbcBloodCompatible("AB_POS", "A_POS")).toBe(false);
    expect(isRbcBloodCompatible("B_NEG", "A_NEG")).toBe(false);
  });

  it("emits Encounter, MedicationRequest, DiagnosticReport, and DocumentReference without MentalHealthNote", () => {
    const bundle = buildFhirR4PatientBundle({
      facilityCode: "MAIN",
      patient: {
        id: "pat_1",
        uhid: "HIMS-2026-00001",
        fullName: "Synthetic Patient",
        gender: "FEMALE",
        dateOfBirth: null,
        phone: "9999999999",
      },
      allergies: [],
      vitals: [],
      encounters: [{ id: "e1", startedAt: new Date("2026-12-24T09:00:00Z"), status: "COMPLETED", department: "OPD" }],
      medications: [{ id: "m1", name: "Metformin", dosage: "500mg BD", status: "ACTIVE" }],
      diagnosticReports: [{ id: "l1", code: "HGB", name: "Hemoglobin", loincCode: "718-7", status: "VERIFIED", issuedAt: new Date("2026-12-24T10:00:00Z") }],
      documents: [{ id: "d1", title: "Lab PDF", category: "LAB_REPORT", mimeType: "application/pdf", sha256Hex: "a".repeat(64) }],
    });
    const types = bundle.entry.map((e) => e.resource.resourceType);
    expect(types).toContain("Encounter");
    expect(types).toContain("MedicationRequest");
    expect(types).toContain("DiagnosticReport");
    expect(types).toContain("DocumentReference");
    expect(JSON.stringify(bundle)).not.toContain("MentalHealthNote");
  });
});
