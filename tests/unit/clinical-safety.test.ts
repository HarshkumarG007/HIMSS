import { describe, expect, it } from "vitest";
import {
  CLINICAL_DISCLAIMER,
  UCUM_VITALS_UNITS,
  computeAllergyConflictDigest,
  evaluateAllergyAndMedSafety,
  evaluateVitalsSafety,
} from "@/lib/clinical-safety";
import {
  acceptWaitlistSchema,
  createAllergySchema,
  createConsultationAmendmentSchema,
  createVitalsSchema,
  createWaitlistEntrySchema,
  mergePatientsSchema,
  offerWaitlistSchema,
  unmergePatientSchema,
  updateAllergyStatusSchema,
} from "@/validators/clinical-safety";
import { createConsultationSchema } from "@/validators/consultation";
import { computeWaitlistBackoffMs } from "@/services/waitlist-service";

describe("Slice E — deterministic clinical safety engine (ADR-031)", () => {
  it("flags cross-class penicillin allergy conflict (Amoxicillin vs Penicillin) with non-erasable alert metadata", () => {
    const res = evaluateAllergyAndMedSafety(
      [
        {
          id: "alg_1",
          substance: "Penicillin",
          reaction: "Anaphylaxis",
          severity: "LIFE_THREATENING",
        },
      ],
      [{ medicineName: "Amoxicillin 500mg" }]
    );

    expect(res.hasCriticalAllergyConflict).toBe(true);
    expect(res.disclaimer).toBe(CLINICAL_DISCLAIMER);
    expect(res.alerts).toHaveLength(1);
    expect(res.alerts[0]).toMatchObject({
      level: "CRITICAL",
      kind: "ALLERGY_CONFLICT",
      code: "ALLERGY_CRITICAL_MATCH",
      allergen: "Penicillin",
      medicine: "Amoxicillin 500mg",
      severity: "LIFE_THREATENING",
    });
  });

  it("matches sulfa, NSAID, cephalosporin, fluoroquinolone, and paracetamol synonyms plus direct substring matches", () => {
    expect(
      evaluateAllergyAndMedSafety(
        [{ id: "a1", substance: "Sulfa", reaction: "Rash", severity: "MODERATE" }],
        [{ medicineName: "Cotrimoxazole DS" }]
      ).hasCriticalAllergyConflict
    ).toBe(true);

    expect(
      evaluateAllergyAndMedSafety(
        [{ id: "a2", substance: "Ibuprofen", reaction: "Bronchospasm", severity: "SEVERE" }],
        [{ medicineName: "Diclofenac 50mg" }]
      ).hasCriticalAllergyConflict
    ).toBe(true);

    expect(
      evaluateAllergyAndMedSafety(
        [{ id: "a3", substance: "Cefuroxime", reaction: "Hives", severity: "MILD" }],
        [{ medicineName: "Cefixime 200mg" }]
      ).hasCriticalAllergyConflict
    ).toBe(true);

    expect(
      evaluateAllergyAndMedSafety(
        [{ id: "a4", substance: "Ciprofloxacin", reaction: "Tendon pain", severity: "MODERATE" }],
        [{ medicineName: "Levofloxacin 500mg" }]
      ).alerts[0]?.level
    ).toBe("WARNING");

    expect(
      evaluateAllergyAndMedSafety(
        [{ id: "a5", substance: "Acetaminophen", reaction: "Itching", severity: "MILD" }],
        [{ medicineName: "Dolo 650" }]
      ).hasCriticalAllergyConflict
    ).toBe(true);
  });

  it("detects duplicate medications within the same order and against recent active medications without false allergy conflict", () => {
    const res = evaluateAllergyAndMedSafety(
      [{ id: "a1", substance: "Penicillin", reaction: "Rash", severity: "SEVERE" }],
      [
        { medicineName: "Paracetamol 500mg" },
        { medicineName: "  paracetamol 500mg " },
        { medicineName: "Pantoprazole 40mg" },
      ],
      ["pantoprazole 40mg"]
    );

    expect(res.hasCriticalAllergyConflict).toBe(false);
    expect(res.alerts.map((a) => a.code)).toEqual([
      "DUPLICATE_RX_IN_ORDER",
      "RECENT_ACTIVE_MEDICATION",
    ]);
  });

  it("classifies UCUM vitals into NORMAL, ABNORMAL, and CRITICAL alerts", () => {
    const normal = evaluateVitalsSafety({
      systolicMmHg: 118,
      diastolicMmHg: 76,
      heartRateBpm: 72,
      tempCelsiusTenths: 368,
      spo2Pct: 98,
      respRatePerMin: 16,
    });
    expect(normal.criticalFlag).toBe("NORMAL");
    expect(normal.alerts).toEqual([]);
    expect(normal.unitMap).toEqual(UCUM_VITALS_UNITS);

    const abnormal = evaluateVitalsSafety({
      systolicMmHg: 152,
      diastolicMmHg: 94,
      tempCelsiusTenths: 384,
      spo2Pct: 93,
      heartRateBpm: 108,
      respRatePerMin: 22,
    });
    expect(abnormal.criticalFlag).toBe("ABNORMAL");
    expect(abnormal.alerts).toHaveLength(6);
    expect(abnormal.alerts.every((a) => a.level === "WARNING")).toBe(true);

    const critical = evaluateVitalsSafety({
      systolicMmHg: 84,
      diastolicMmHg: 50,
      spo2Pct: 87,
      heartRateBpm: 142,
      tempCelsiusTenths: 398,
      respRatePerMin: 30,
    });
    expect(critical.criticalFlag).toBe("CRITICAL");
    expect(critical.alerts.map((a) => a.code)).toEqual([
      "SPO2_LOW_CRITICAL",
      "SBP_HYPOTENSION",
      "HR_CRITICAL",
      "TEMP_CRITICAL",
      "RR_CRITICAL",
    ]);
  });

  it("validates strict Zod schemas for allergies, vitals, amendments, merge, and waitlist", () => {
    expect(() =>
      createAllergySchema.parse({
        substance: "Penicillin",
        reaction: "Hives",
        severity: "SEVERE",
        extra: "nope",
      })
    ).toThrow();

    expect(() =>
      updateAllergyStatusSchema.parse({ status: "RESOLVED" })
    ).toThrow();
    expect(
      updateAllergyStatusSchema.parse({
        status: "RESOLVED",
        resolvedReason: "Confirmed tolerant on challenge test",
      }).status
    ).toBe("RESOLVED");

    expect(() => createVitalsSchema.parse({})).toThrow();
    expect(() =>
      createVitalsSchema.parse({ systolicMmHg: 80, diastolicMmHg: 90 })
    ).toThrow();
    expect(createVitalsSchema.parse({ spo2Pct: 99 }).spo2Pct).toBe(99);

    expect(() =>
      createConsultationAmendmentSchema.parse({
        amendmentText: "ok",
        reason: "typo",
      })
    ).toThrow();

    expect(
      mergePatientsSchema.parse({
        sourcePatientId: "p1",
        targetPatientId: "p2",
        reason: "Confirmed duplicate phone and DOB",
      }).sourcePatientId
    ).toBe("p1");

    expect(() =>
      createWaitlistEntrySchema.parse({
        departmentId: "d1",
        patientId: "p1",
        preferredDateLocal: "22-12-2026",
      })
    ).toThrow();

    expect(offerWaitlistSchema.parse({ slotId: "s1" }).ttlMinutes).toBe(30);
    expect(() => acceptWaitlistSchema.parse({ unknown: true })).toThrow();

    expect(
      unmergePatientSchema.parse({
        sourcePatientId: "p1",
        reason: "Mistaken duplicate merge confirmed",
      }).reviewConfirmed
    ).toBe(false);
    expect(() =>
      unmergePatientSchema.parse({
        sourcePatientId: "p1",
        reason: "Mistaken duplicate merge",
        reviewConfirmed: true,
        reviewNotes: "short",
      })
    ).toThrow();
  });

  it("computes replay-proof SHA-256 allergy conflict digests and enforces digest presence on consultation ack", () => {
    const allergies = [
      { id: "alg_1", substance: "Penicillin", reaction: "Anaphylaxis", severity: "LIFE_THREATENING" as const },
    ];
    const rxA = [{ medicineName: "Amoxicillin 500mg", dosage: "1 tab", frequency: "TDS", duration: "5 days" }];
    const rxADiffDose = [{ medicineName: "Amoxicillin 500mg", dosage: "2 tab", frequency: "TDS", duration: "5 days" }];
    const rxAPlusExtra = [
      ...rxA,
      { medicineName: "Ibuprofen 400mg", dosage: "1 tab", frequency: "BD", duration: "3 days" },
    ];

    const resA = evaluateAllergyAndMedSafety(allergies, rxA);
    const digestA = computeAllergyConflictDigest(rxA, resA.alerts);
    const digestARepeat = computeAllergyConflictDigest(rxA, resA.alerts);
    const digestDiffDose = computeAllergyConflictDigest(rxADiffDose, resA.alerts);
    const digestExtraMed = computeAllergyConflictDigest(rxAPlusExtra, resA.alerts);

    expect(digestA).toMatch(/^[a-f0-9]{64}$/);
    expect(digestARepeat).toBe(digestA);
    expect(digestDiffDose).not.toBe(digestA);
    expect(digestExtraMed).not.toBe(digestA);

    // Consultation validator rejects ack without conflictDigest or with acknowledged: false
    expect(() =>
      createConsultationSchema.parse({
        appointmentId: "appt_1",
        symptoms: "Fever",
        diagnosis: "URI",
        notes: "Examined",
        advice: "Rest",
        prescriptions: rxA,
        allergyConflictAck: { acknowledged: true, reason: "Prior tolerance verified" },
      })
    ).toThrow();
    expect(() =>
      createConsultationSchema.parse({
        appointmentId: "appt_1",
        symptoms: "Fever",
        diagnosis: "URI",
        notes: "Examined",
        advice: "Rest",
        prescriptions: rxA,
        allergyConflictAck: { acknowledged: false, reason: "Prior tolerance verified", conflictDigest: digestA },
      })
    ).toThrow();
    expect(
      createConsultationSchema.parse({
        appointmentId: "appt_1",
        symptoms: "Fever",
        diagnosis: "URI",
        notes: "Examined",
        advice: "Rest",
        prescriptions: rxA,
        allergyConflictAck: { acknowledged: true, reason: "Prior tolerance verified", conflictDigest: digestA },
      }).allergyConflictAck?.conflictDigest
    ).toBe(digestA);

    // Exponential backoff bounds for waitlist expiry retry
    expect(computeWaitlistBackoffMs(1)).toBe(30_000);
    expect(computeWaitlistBackoffMs(2)).toBe(60_000);
    expect(computeWaitlistBackoffMs(3)).toBe(120_000);
    expect(computeWaitlistBackoffMs(10)).toBe(15 * 60_000);
  });

  it("defends against Unicode/zero-width/hyphen bypasses, Indian spelling variants, sulfate false positives, instructions/appointmentId replay, and DBP/hypothermia", () => {
    const pen = [{ id: "a1", substance: "Penicillin", reaction: "Anaphylaxis", severity: "LIFE_THREATENING" as const }];
    expect(evaluateAllergyAndMedSafety(pen, [{ medicineName: "amoxi\u200Bcillin 500mg" }]).hasCriticalAllergyConflict).toBe(true);
    expect(evaluateAllergyAndMedSafety(pen, [{ medicineName: "co\u2011amoxiclav 625" }]).hasCriticalAllergyConflict).toBe(true);
    expect(evaluateAllergyAndMedSafety(pen, [{ medicineName: "Amoxyclav 625" }]).hasCriticalAllergyConflict).toBe(true);

    const sulfa = [{ id: "a2", substance: "Sulfa", reaction: "Rash", severity: "MODERATE" as const }];
    expect(evaluateAllergyAndMedSafety(sulfa, [{ medicineName: "Sulphamethoxazole DS" }]).hasCriticalAllergyConflict).toBe(true);
    expect(evaluateAllergyAndMedSafety(sulfa, [{ medicineName: "Ferrous sulfate 200mg" }]).hasCriticalAllergyConflict).toBe(false);
    expect(evaluateAllergyAndMedSafety(sulfa, [{ medicineName: "Magnesium sulphate" }]).hasCriticalAllergyConflict).toBe(false);

    const rxBase = [{ medicineName: "Amoxicillin 500mg", dosage: "1 tab", frequency: "TDS", duration: "5 days", instructions: "After food" }];
    const rxChangedInst = [{ ...rxBase[0], instructions: "Take double dose" }];
    const alerts = evaluateAllergyAndMedSafety(pen, rxBase).alerts;
    const d1 = computeAllergyConflictDigest(rxBase, alerts, "appt_1");
    expect(computeAllergyConflictDigest(rxChangedInst, alerts, "appt_1")).not.toBe(d1);
    expect(computeAllergyConflictDigest(rxBase, alerts, "appt_2")).not.toBe(d1);

    expect(
      createConsultationSchema.parse({
        appointmentId: "appt_1",
        symptoms: "Cough",
        diagnosis: "COVID-19",
        icd10Code: "u07.1",
        notes: "Examined",
        advice: "Isolate",
        prescriptions: [],
      }).icd10Code
    ).toBe("U07.1");

    expect(evaluateVitalsSafety({ diastolicMmHg: 44 }).criticalFlag).toBe("CRITICAL");
    expect(evaluateVitalsSafety({ tempCelsiusTenths: 354 }).criticalFlag).toBe("ABNORMAL");
  });
});
