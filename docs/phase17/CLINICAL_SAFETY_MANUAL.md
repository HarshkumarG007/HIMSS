# HIMSS 2.0 — Clinical Safety & Vitals Screening Manual

**Engine:** [clinical-safety.ts](../../src/lib/clinical-safety.ts) (pure deterministic rules — zero AI/LLM diagnosis or automated dosing)  
**API Endpoints:** `GET/POST /api/patients/[id]/allergies`, `PATCH /api/patients/[id]/allergies/[allergyId]`, `GET/POST /api/patients/[id]/vitals`, `POST /api/consultations`  
**Decision:** `ADR-031` · **Status:** Development baseline (requires practicing clinician validation before clinical pilot).

---

## 1. Allergy & Medication Screening Flow
- **Permissions:**
  - Read allergies (`GET /api/patients/[id]/allergies`): `consultations:read` (`ADMIN`, `DOCTOR`; **`RECEPTION` denied `403`**). `DOCTOR` access across `/360`, `/allergies`, `/allergies/[allergyId]`, and `/vitals` additionally requires an active care relationship (`Appointment`, `Consultation`, or `Admission` assigned to `actor.doctorId`; otherwise `403` for existing facility patients, `404` when absent).
  - Record or change allergy status (`POST`, `PATCH`): `allergies:write` (`ADMIN`, `DOCTOR`).
- **Lifecycle:** Allergies start `ACTIVE`. They are **never deleted**. Marking `RESOLVED` or `ENTERED_IN_ERROR` requires `resolvedReason` (`>= 5` chars, enforced by Zod **and** SQL `CHECK` constraint `Allergy_resolve_reason`) and emits `PATIENT_ALLERGY_STATUS_UPDATED` in `AuditLog`.
- **Deterministic Class Matching (`DRUG_CLASS_SYNONYMS`):** Substring plus six starter drug-class synonym groups:
  - `penicillin` (amoxicillin, amoxycillin, ampicillin, augmentin, co-amoxiclav, piperacillin, cloxacillin, flucloxacillin)
  - `cephalosporin` (cefixime, cefuroxime, ceftriaxone, cephalexin, cefpodoxime, cefadroxil)
  - `sulfa` (sulfonamide, sulfamethoxazole, cotrimoxazole, co-trimoxazole, bactrim, septran, sulfasalazine)
  - `nsaid` (ibuprofen, diclofenac, naproxen, aspirin, ketorolac, aceclofenac, piroxicam, mefenamic)
  - `fluoroquinolone` (ciprofloxacin, levofloxacin, ofloxacin, moxifloxacin)
  - `paracetamol` (acetaminophen, crocin, dolo, calpol)
- **Non-Erasable Override Contract:**
  - Signing a consultation whose prescription matches an `ACTIVE` allergy without explicit acknowledgement fails closed with **`409 ALLERGY_CONFLICT_REQUIRES_ACK`** and returns the conflict list.
  - To proceed, the clinician submits `allergyConflictAck: { acknowledged: true, reason: ">= 5 chars", conflictDigest: "<64-hex>" }` (where `conflictDigest` is the SHA-256 hash issued by the server binding the acknowledgement strictly to the exact prescription drug/dosage/frequency/duration and active allergy IDs). Replaying an old digest after editing the prescription or adding an allergy fails closed with **`409 ALLERGY_ACK_STALE_OR_MISMATCH`**.
  - Inside `/consultations`, editing any prescription row or switching appointments automatically clears the warning panel, unchecked checkbox, justification, and digest.
  - The server persists `allergyConflictAcked = true`, `allergyConflictReason`, and the **immutable `allergyConflictDetails` JSON snapshot** (exact alerts + disclaimer) and logs `CONSULTATION_ALLERGY_ACKED`.
- **Duplicate / Recent-Med Warnings:** Flags exact case-insensitive duplicates inside the current prescription (`DUPLICATE_RX_IN_ORDER`) and against `30`-day prior prescriptions (`RECENT_ACTIVE_MEDICATION`).

> **Critical Safety Boundary:** The built-in synonym table is **NOT** a licensed comprehensive drug-interaction, renal-dosing, pregnancy, pediatric, or allergy-formulary database. Absence of an alert does **not** prove medication safety.

## 2. UCUM Vital Signs & Critical Escalation
- **Permissions:** Read `patients:read`; write `vitals:write` (`ADMIN`, `RECEPTION`, `DOCTOR`).
- **Immutability:** `PatientVital` is **append-only** for `hims_app` (`SELECT, INSERT` only — PostgreSQL rejects `UPDATE` and `DELETE` with `42501`). Record a new reading to correct an erroneous entry; never overwrite clinical measurements.
- **Stored UCUM Units (`unitMap`):** `mm[Hg]` (systolic/diastolic BP), `/min` (heart rate, respiratory rate), `Cel` (stored as integer tenths `tempCelsiusTenths`), `%` (`spo2Pct`), `g` (`weightGrams`), `cm` (`heightCmTenths`).
- **Database Bounds (SQL `CHECK` constraints):** Reject invalid physiologic bounds (including `systolicMmHg <= diastolicMmHg`) directly at PostgreSQL (`23514`) even if a caller bypasses Zod.
- **Deterministic Screening Thresholds (`evaluateVitalsSafety`):**
  - **`CRITICAL`** (emits `PATIENT_VITAL_CRITICAL_ALERT` in `AuditLog`): `SpO2 < 90%`, `SBP < 90` or `>= 180 mm[Hg]`, `DBP >= 120 mm[Hg]`, `HR < 45` or `> 130 /min`, `Temp < 35.0` or `>= 39.5 Cel`, `RR < 10` or `> 28 /min`.
  - **`ABNORMAL`**: `SpO2 90–94%`, `SBP 140–179`, `DBP >= 90`, `HR 45–59` or `101–130`, `Temp 38.0–39.4 Cel`, `RR 10–11` or `21–28`.

> **Critical Safety Boundary:** Valid UCUM units and passing `CHECK` constraints do **not** guarantee clinical safety, calibrated sensors, age-appropriate pediatric/obstetric reference ranges, or clinician escalation. Thresholds are adult screening baselines pending practicing clinician validation in [CLINICAL_HAZARD_REGISTER.md](../clinical/CLINICAL_HAZARD_REGISTER.md).

## 3. Incident Handling
- **False-negative / missed drug conflict:** Log as clinical hazard, do **not** bypass pharmacy verification, and expand curated rules only through reviewed code + test + clinician sign-off.
- **Critical vital alert recorded:** Alert banner is informational only (no automated pager/SMS dispatch yet). Staff must follow the hospital's immediate physical escalation protocol.
- **Erroneous allergy entry:** Never purge rows; transition status to `ENTERED_IN_ERROR` with a clear `resolvedReason`.
