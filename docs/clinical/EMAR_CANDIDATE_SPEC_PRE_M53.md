# Candidate Specification: Closed-Loop Digital Nursing & eMAR (Pre-Migration `#53+`)

> **STATUS: `PROPOSED / GATED — NOT AUTHORIZED FOR IMPLEMENTATION`**  
> **Decision Basis:** M1 + Option D Feature Freeze (`main` @ `5110c77`, `2026-12-26 IST`). Migration `#52` is reserved for the separate **non-clinical** TASK 002 Platform Owner Control Plane (`20270124000000_task002_platform_owner_governance`, Draft PR `#18`). **Do NOT create Migration `#53+` (eMAR), Prisma models, or UI routes** until **M2** (Gate 6 clinician walkthroughs on `CH-01`–`CH-17` + security/legal review) and **M3** (practicing nurse/doctor/pharmacist sign-off on this specification) are explicitly complete.

---

## 1. Clinical Problem & Design Principle
Right now, `HospitalOS — DEMO` bridges `PrescriptionItem` (doctor order) → `PharmacyDispense` (FEFO dispense), but stops before **bedside administration**. Closing this gap is the single highest-value missing workflow — **and** one of the highest-risk clinical workflows if implemented casually.

**Non-Negotiable Invariant:**
> **A record marked `ADMINISTERED` must NEVER be created merely because a user clicked a button.**

---

## 2. Mandatory 10-Step Closed-Loop Workflow (Required Before Migration `#53+`)

| Step | Required Gate / Control | Data / DB Enforcement Concept | Failure / Block Behavior |
| :---: | :--- | :--- | :--- |
| **1** | **Valid medication order** | Linked to an active, signed `PrescriptionItem` on an active `Admission` (non-merged patient, non-discharged, order not discontinued/expired) | `409 ORDER_NOT_ACTIVE` |
| **2** | **Patient identity verification** | Explicit 2-identifier confirmation (e.g., UHID + full name / DOB / bedside barcode token) bound to `admissionId` and `patientId` server-side | `409 IDENTITY_VERIFICATION_REQUIRED` |
| **3** | **Medication & allergy checks** | Re-runs `evaluateAllergyAndMedSafety` (incl. merged source allergies) + active `ClinicalAlert` check at administration time, not only prescribing time | `409 ALLERGY_CONFLICT_REQUIRES_ACK` (digest-bound) |
| **4** | **Nurse authorization** | Active `NURSE` role (`FacilityMembership` scoped to facility/ward, `withTenantTransaction` + `FORCE RLS`); `PRIVACY_OFFICER`, `BILLING_CLERK`, `RECEPTION`, `LAB_TECH` denied | `403 FORBIDDEN` |
| **5** | **Administration recording** | Explicit Five Rights capture (patient, drug, dose/unit, route, scheduled vs actual UTC time + optional anatomical site / batch lot link to `PharmacyDispense`) | `400 VALIDATION_ERROR` |
| **6** | **Held / refused / omitted reason** | Distinct terminal states (`HELD`, `REFUSED`, `OMITTED`, `DELAYED`, `ADMINISTERED`) requiring mandatory structured reason code + `>= 5`-char clinical note when not `ADMINISTERED` | DB `CHECK` constraint |
| **7** | **High-alert independent dual verification** | Medications flagged `isHighAlert` (e.g., insulin, anticoagulants, concentrated electrolytes, opioids, chemo — list approved by clinicians!) require a **second authenticated nurse/physician** with PostgreSQL `CHECK ("primaryNurseId" <> "verifierNurseId")` | `409 DUAL_WITNESS_REQUIRED` |
| **8** | **Clinician notification when appropriate** | `HELD`, `REFUSED`, `OMITTED`, adverse reaction, or overdue critical dose automatically emits a traceable `ClinicalAlert` (and `IntegrationOutboxEvent`, `DEMO_NOOP` in demo mode) assigned to the attending doctor/charge nurse | Transactional insert; never silently swallowed |
| **9** | **Immutable correction history** | Append-only `MedicationAdminEvent` / trigger-enforced immutability (`prevent_append_only_mutation()`); zero SQL `UPDATE`/`DELETE` on signed administration records; corrections record a new linked amendment event | `42501` / DB trigger block |
| **10** | **Administration reconciliation** | Links back to `MedicationReconciliation` and structured SBAR `NursingShiftHandover` (showing administered, due, overdue, held, refused, and unacknowledged alerts at shift change) | Surface unresolved items before handover acknowledgement |

---

## 3. Companion Nursing Scope to Review in M3 (Not Sized Yet)
Before finalizing Migration `#53+`, clinicians must decide whether to ship **strictly closed-loop eMAR first** (recommended) or include:
1. **SBAR `NursingShiftHandover`** (outgoing → incoming nurse acknowledgement, linked unresolved `ClinicalAlert`s and overdue meds).
2. **`NursingAssessment`** (Braden pressure-injury score, Morse fall-risk score, wound/dressing progression, fluid intake/output balance — deterministic thresholds **only** with clinician-approved citation and explicit `UNVALIDATED` status until signed off).

> **Deliberate Restraint:** Do NOT bundle AI dosing, automated drug titration, barcode hardware driver dependencies, or offline `ADMINISTERED` writes into Migration `#53+`. Offline bedside medication administration carries severe duplicate-dose hazards and stays strictly prohibited under `ADR-033`.

---

## 4. Candidate Clinical Hazards to Register & Validate Before Coding (`CH-18`–`CH-22`)

| Candidate ID | Hazard | Severity | Proposed Mitigation | Status |
| :--- | :--- | :--- | :--- | :--- |
| **`CH-18`** | **Duplicate dose administration** (concurrent taps or shift overlap) | Critical | Server idempotency key + `FOR UPDATE` lock on scheduled dose slot + cooldown/window warning | **`PROPOSED / UNVALIDATED`** |
| **`CH-19`** | **Wrong-patient or wrong-route bedside administration** | Critical | Server-verified 2-identifier match + `route` enum confirmation + persistent patient/allergy banner | **`PROPOSED / UNVALIDATED`** |
| **`CH-20`** | **Single-nurse bypass on high-alert medication** | Critical | Separate verifier authentication challenge (no spoofed dropdown ID!) + PostgreSQL `primaryNurseId <> verifierNurseId` `CHECK` | **`PROPOSED / UNVALIDATED`** |
| **`CH-21`** | **Silent omission or unescalated refusal/hold** | High | Mandatory reason `CHECK` + automatic `ClinicalAlert` creation + shift handover overdue roll-up | **`PROPOSED / UNVALIDATED`** |
| **`CH-22`** | **Alteration of administered dose record post-incident** | Critical | Append-only event ledger + trigger immutability + `AuditLog` hash chain | **`PROPOSED / UNVALIDATED`** |

---

## 5. M3 Exit Criteria (All Must Pass Before Opening Migration `#53+`)
- [ ] Gate 6 walkthroughs completed or formally dispositioned for `CH-01`–`CH-17` (M2).
- [ ] Practicing **nurse**, **physician**, and **pharmacist** review and approve Steps 1–10 above (plus exact high-alert medication list & overdue escalation SLA minutes).
- [ ] Confirmation of whether Step 7 dual-witness uses second-user PIN/password/TOTP re-authentication (never a plain user-picker!).
- [ ] Confirmation of exact `NursingAssessment` instruments and licensing (e.g., Braden/Morse licensing & local protocols).
- [ ] Formal authorization to add Migration `#53+` with full rollback SQL, `FORCE RLS`, `authz-matrix` × `8` roles, and concurrent double-dose real PostgreSQL 18 tests.
