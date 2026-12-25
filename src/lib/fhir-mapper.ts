import { abdmConsentArtefactSchema } from "@/validators/hic";

/**
 * Pure Deterministic Read-Only ABDM / FHIR R4 Bundle Mapper (Phase 23, ADR-032).
 *
 * CRITICAL BOUNDARIES:
 *  - ZERO outbound / uncertified live ABDM network calls.
 *  - NEVER includes `MentalHealthNote` bodies inside the exported bundle.
 *  - Uses STRICT space-free UCUM units (`10*-1.Cel`, `10*-1.cm`, `mm[Hg]`, `/min`, `%`, `g`)
 *    matching FHIR R4 / HL7 UCUM grammar.
 */

export const FHIR_STRICT_UCUM_UNITS = {
  systolicMmHg: "mm[Hg]",
  diastolicMmHg: "mm[Hg]",
  heartRateBpm: "/min",
  tempCelsiusTenths: "10*-1.Cel",
  spo2Pct: "%",
  respRatePerMin: "/min",
  weightGrams: "g",
  heightCmTenths: "10*-1.cm",
} as const;

export interface FhirPatientInput {
  id: string;
  uhid: string;
  fullName: string;
  gender: "MALE" | "FEMALE" | "OTHER";
  dateOfBirth: Date | null;
  phone: string;
}

export interface FhirAllergyInput {
  id: string;
  substance: string;
  reaction: string;
  severity: "MILD" | "MODERATE" | "SEVERE" | "LIFE_THREATENING";
  status: "ACTIVE" | "RESOLVED" | "ENTERED_IN_ERROR";
}

export interface FhirVitalInput {
  id: string;
  recordedAt: Date;
  systolicMmHg: number | null;
  diastolicMmHg: number | null;
  heartRateBpm: number | null;
  tempCelsiusTenths: number | null;
  spo2Pct: number | null;
  respRatePerMin: number | null;
  weightGrams: number | null;
  heightCmTenths: number | null;
}

export interface FhirBundleEntry {
  fullUrl: string;
  resource: Record<string, unknown>;
}

export interface FhirR4Bundle {
  resourceType: "Bundle";
  id: string;
  identifier: { system: string; value: string };
  type: "document";
  timestamp: string;
  meta: {
    profile: string[];
    tag: Array<{ system: string; code: string; display: string }>;
    security: Array<{ system: string; code: string; display: string }>;
  };
  entry: FhirBundleEntry[];
}

export function validateAbdmConsentArtefact(input: unknown) {
  return abdmConsentArtefactSchema.parse(input);
}

function mapGender(g: FhirPatientInput["gender"]): "male" | "female" | "other" {
  switch (g) {
    case "MALE":
      return "male";
    case "FEMALE":
      return "female";
    default:
      return "other";
  }
}

function mapCriticality(severity: FhirAllergyInput["severity"]): "low" | "high" {
  return severity === "SEVERE" || severity === "LIFE_THREATENING" ? "high" : "low";
}

export function buildFhirR4PatientBundle(input: {
  facilityCode: string;
  patient: FhirPatientInput;
  allergies: readonly FhirAllergyInput[];
  vitals: readonly FhirVitalInput[];
  encounters?: ReadonlyArray<{ id: string; startedAt: Date; status: string; department?: string }>;
  medications?: ReadonlyArray<{ id: string; name: string; dosage: string; status: string }>;
  diagnosticReports?: ReadonlyArray<{ id: string; code: string; name: string; loincCode?: string | null; status: string; issuedAt: Date }>;
  documents?: ReadonlyArray<{ id: string; title: string; category: string; mimeType: string; sha256Hex: string }>;
  conditions?: ReadonlyArray<{ id: string; displayName: string; code?: string | null; codeSystem: string; status: string }>;
  immunizations?: ReadonlyArray<{ id: string; vaccineName: string; cvxCode?: string | null; doseNumber: number; lotNumber: string; administeredAt: Date }>;
  carePlans?: ReadonlyArray<{ id: string; title: string; serviceCategory: string; status: string }>;
  generatedAt?: Date;
}): FhirR4Bundle {
  const timestamp = (input.generatedAt ?? new Date()).toISOString();
  const patientRef = `urn:uuid:patient-${input.patient.id}`;

  const patientResource: Record<string, unknown> = {
    resourceType: "Patient",
    id: input.patient.id,
    identifier: [
      {
        system: `urn:himss:facility:${input.facilityCode}:uhid`,
        value: input.patient.uhid,
      },
    ],
    name: [{ text: input.patient.fullName }],
    gender: mapGender(input.patient.gender),
    ...(input.patient.dateOfBirth
      ? { birthDate: input.patient.dateOfBirth.toISOString().slice(0, 10) }
      : {}),
    telecom: [{ system: "phone", value: input.patient.phone }],
  };

  const allergyEntries: FhirBundleEntry[] = input.allergies.map((a) => ({
    fullUrl: `urn:uuid:allergy-${a.id}`,
    resource: {
      resourceType: "AllergyIntolerance",
      id: a.id,
      patient: { reference: patientRef },
      ...(a.status === "ENTERED_IN_ERROR"
        ? {
            verificationStatus: {
              coding: [
                {
                  system: "http://terminology.hl7.org/CodeSystem/allergyintolerance-verification",
                  code: "entered-in-error",
                },
              ],
            },
          }
        : {
            clinicalStatus: {
              coding: [
                {
                  system: "http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical",
                  code: a.status === "ACTIVE" ? "active" : "resolved",
                },
              ],
            },
          }),
      criticality: mapCriticality(a.severity),
      code: { text: a.substance },
      reaction: [{ manifestation: [{ text: a.reaction }] }],
    },
  }));

  const observationEntries: FhirBundleEntry[] = [];
  for (const v of input.vitals) {
    const metrics: Array<{
      key: keyof typeof FHIR_STRICT_UCUM_UNITS;
      loinc: string;
      display: string;
      value: number | null;
    }> = [
      { key: "systolicMmHg", loinc: "8480-6", display: "Systolic blood pressure", value: v.systolicMmHg },
      { key: "diastolicMmHg", loinc: "8462-4", display: "Diastolic blood pressure", value: v.diastolicMmHg },
      { key: "heartRateBpm", loinc: "8867-4", display: "Heart rate", value: v.heartRateBpm },
      { key: "tempCelsiusTenths", loinc: "8310-5", display: "Body temperature", value: v.tempCelsiusTenths },
      { key: "spo2Pct", loinc: "2708-6", display: "Oxygen saturation", value: v.spo2Pct },
      { key: "respRatePerMin", loinc: "9279-1", display: "Respiratory rate", value: v.respRatePerMin },
      { key: "weightGrams", loinc: "29463-7", display: "Body weight", value: v.weightGrams },
      { key: "heightCmTenths", loinc: "8302-2", display: "Body height", value: v.heightCmTenths },
    ];

    for (const metric of metrics) {
      if (metric.value === null || metric.value === undefined) continue;
      observationEntries.push({
        fullUrl: `urn:uuid:obs-${v.id}-${metric.key}`,
        resource: {
          resourceType: "Observation",
          id: `${v.id}-${metric.key}`,
          status: "final",
          category: [
            {
              coding: [
                {
                  system: "http://terminology.hl7.org/CodeSystem/observation-category",
                  code: "vital-signs",
                },
              ],
            },
          ],
          code: {
            coding: [
              {
                system: "http://loinc.org",
                code: metric.loinc,
                display: metric.display,
              },
            ],
          },
          subject: { reference: patientRef },
          effectiveDateTime: v.recordedAt.toISOString(),
          valueQuantity: {
            value: metric.value,
            unit: FHIR_STRICT_UCUM_UNITS[metric.key],
            system: "http://unitsofmeasure.org",
            code: FHIR_STRICT_UCUM_UNITS[metric.key],
          },
        },
      });
    }
  }

  const compositionResource: Record<string, unknown> = {
    resourceType: "Composition",
    id: `comp-${input.patient.id}`,
    status: "final",
    type: {
      coding: [
        {
          system: "http://loinc.org",
          code: "37145-9",
          display: "OP Consultation Summary (Excludes Confidential Mental Health Notes)",
        },
      ],
    },
    subject: { reference: patientRef },
    date: timestamp,
    author: [{ display: "HospitalOS — DEMO Read-Only Prototype Exporter (Not ABDM Certified)" }],
    title: "HospitalOS — DEMO Read-Only FHIR R4 Export Bundle (Synthetic Data Only)",
    text: {
      status: "additional",
      div: '<div xmlns="http://www.w3.org/1999/xhtml"><p><strong>DEMONSTRATION BUNDLE — NOT FOR CLINICAL USE.</strong> Synthetic prototype export generated by HospitalOS — DEMO. Not affiliated with HIMSS or certified by NHA/ABDM. Mental health notes strictly excluded.</p></div>',
    },
    section: [
      {
        title: "Allergies and Intolerances",
        entry: allergyEntries.map((e) => ({ reference: e.fullUrl })),
      },
      {
        title: "Vital Signs",
        entry: observationEntries.map((e) => ({ reference: e.fullUrl })),
      },
    ],
  };

  const bundleId = `himss-fhir-${input.patient.id}-${timestamp.replace(/[^0-9]/g, "")}`;
  return {
    resourceType: "Bundle",
    id: bundleId,
    identifier: {
      system: `urn:himss:facility:${input.facilityCode}:bundle`,
      value: bundleId,
    },
    type: "document",
    timestamp,
    meta: {
      profile: ["http://hl7.org/fhir/StructureDefinition/Bundle"],
      tag: [
        {
          system: "urn:hospitalos:prototype",
          code: "DEMO",
          display: "Demonstration synthetic bundle — not ABDM certified or clinically valid",
        },
      ],
      security: [
        {
          system: "http://terminology.hl7.org/CodeSystem/v3-ObservationValue",
          code: "HTEST",
          display: "test health data",
        },
        {
          system: "http://terminology.hl7.org/CodeSystem/v3-Confidentiality",
          code: "R",
          display: "Mental health notes strictly excluded from standard FHIR bundle",
        },
      ],
    },
    entry: [
      { fullUrl: `urn:uuid:comp-${input.patient.id}`, resource: compositionResource },
      { fullUrl: patientRef, resource: patientResource },
      ...allergyEntries,
      ...observationEntries,
      ...(input.encounters ?? []).map((enc) => ({
        fullUrl: `urn:uuid:enc-${enc.id}`,
        resource: {
          resourceType: "Encounter",
          id: enc.id,
          status: enc.status === "COMPLETED" ? "finished" : "in-progress",
          class: { system: "http://terminology.hl7.org/CodeSystem/v3-ActCode", code: "AMB" },
          subject: { reference: patientRef },
          period: { start: enc.startedAt.toISOString() },
          ...(enc.department ? { serviceType: { text: enc.department } } : {}),
        },
      })),
      ...(input.medications ?? []).map((med) => ({
        fullUrl: `urn:uuid:med-${med.id}`,
        resource: {
          resourceType: "MedicationRequest",
          id: med.id,
          status: med.status === "ACTIVE" ? "active" : "stopped",
          intent: "order",
          medicationCodeableConcept: { text: med.name },
          subject: { reference: patientRef },
          dosageInstruction: [{ text: med.dosage }],
        },
      })),
      ...(input.diagnosticReports ?? []).map((rep) => ({
        fullUrl: `urn:uuid:diag-${rep.id}`,
        resource: {
          resourceType: "DiagnosticReport",
          id: rep.id,
          status: rep.status === "VERIFIED" ? "final" : "preliminary",
          code: {
            coding: [
              ...(rep.loincCode ? [{ system: "http://loinc.org", code: rep.loincCode, display: rep.name }] : []),
              { system: "urn:himss:lab", code: rep.code, display: rep.name },
            ],
          },
          subject: { reference: patientRef },
          issued: rep.issuedAt.toISOString(),
        },
      })),
      ...(input.documents ?? []).map((doc) => ({
        fullUrl: `urn:uuid:doc-${doc.id}`,
        resource: {
          resourceType: "DocumentReference",
          id: doc.id,
          status: "current",
          type: { text: doc.category },
          subject: { reference: patientRef },
          description: doc.title,
          content: [{ attachment: { contentType: doc.mimeType, hash: doc.sha256Hex } }],
        },
      })),
      ...(input.conditions ?? []).map((cond) => ({
        fullUrl: `urn:uuid:cond-${cond.id}`,
        resource: {
          resourceType: "Condition",
          id: cond.id,
          clinicalStatus: {
            coding: [
              {
                system: "http://terminology.hl7.org/CodeSystem/condition-clinical",
                code: cond.status === "ACTIVE" ? "active" : cond.status === "RESOLVED" ? "resolved" : "inactive",
              },
            ],
          },
          code: {
            ...(cond.code ? { coding: [{ system: `urn:himss:codesystem:${cond.codeSystem}`, code: cond.code, display: cond.displayName }] } : {}),
            text: cond.displayName,
          },
          subject: { reference: patientRef },
        },
      })),
      ...(input.immunizations ?? []).map((imm) => ({
        fullUrl: `urn:uuid:imm-${imm.id}`,
        resource: {
          resourceType: "Immunization",
          id: imm.id,
          status: "completed",
          vaccineCode: {
            ...(imm.cvxCode ? { coding: [{ system: "http://hl7.org/fhir/sid/cvx", code: imm.cvxCode, display: imm.vaccineName }] } : {}),
            text: imm.vaccineName,
          },
          patient: { reference: patientRef },
          occurrenceDateTime: imm.administeredAt.toISOString(),
          lotNumber: imm.lotNumber,
          protocolApplied: [{ doseNumberPositiveInt: imm.doseNumber }],
        },
      })),
      ...(input.carePlans ?? []).map((cp) => ({
        fullUrl: `urn:uuid:cp-${cp.id}`,
        resource: {
          resourceType: "CarePlan",
          id: cp.id,
          status: cp.status === "ACTIVE" ? "active" : "completed",
          intent: "plan",
          title: cp.title,
          category: [{ text: cp.serviceCategory }],
          subject: { reference: patientRef },
        },
      })),
    ],
  };
}
