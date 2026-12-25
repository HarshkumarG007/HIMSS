# Extended Clinical, Governance & Compliance Review Packet (`CH-08`–`CH-17` + Slices 11–17)

> **Companion to:** [clinician-walkthrough-kit.md](clinician-walkthrough-kit.md) (`CH-01`–`CH-07`, Batch E3 Gate 6).  
> **Cost:** **₹0** — execute on isolated **Vercel Preview** (`feat/reality-first-transparency`, **`5fb14d5`** / **`880a93b`**, `himss2-dev` @ **`50` migrations**, `57` Next.js pages) using **synthetic data only**. **NEVER enter real patient PHI.**  
> **Independence Rule:** Practicing clinicians, allied-health professionals (RD/RCI/AYUSH/pharmacist/charge nurse), and legal counsel signing below **must NOT** be the software author. Automated CI (`4/4` GREEN) establishes *software enforcement only* — **every hazard (`CH-01`–`CH-17`) remains `UNVALIDATED` until signed off below.**  
> **Overall Release Verdict:** **`FAIL` / `HARD RELEASE HOLD`** (`RB-01`–`RB-10` open; `production` untouched at `16` migrations).

---

## 1. Session Header (Print & Complete)

| Field | Entry |
| :--- | :--- |
| **Target Commit / DB State** | `feat/reality-first-transparency` @ `880a93b` (`5fb14d5` Preview `READY`, `himss2-dev` @ **`50`** migrations, `96` `FORCE RLS` tables, `33` triggers, `REALITY FIRST v1.0.8`) |
| **Date / Time (IST)** | `_YYYY-MM-DD HH:MM IST_` |
| **Facilitator (Non-Signing)** | `_Name_` |
| **Institution / Specialty Unit** | `_Name_` |
| **Overall Extended Review Verdict** | **`UNVALIDATED`** *(change only after all applicable rows signed)* |

---

## 2. HIC Clinical Hazards Walkthrough (`CH-08`–`CH-17`, Phases 18–22)

### `CH-08` — Diet/Lifestyle Conflict with Medication or Disease Management *(Critical · Doctor + Registered Dietitian)*
- **Route(s):** `/hic/nutrition`, `/hic/reviews`, `/consultations`
- **Steps:**
  1. Create a synthetic patient on an active anticoagulant or insulin / CKD flag and draft a conflicting nutrition care plan.
  2. Attempt finalization without physician review → confirm **`409 PLAN_REQUIRES_PHYSICIAN_REVIEW`**.
  3. Confirm allied care plans **never** mutate `PrescriptionItem` rows directly.
- **Result:** `[ ] PASS  [ ] FAIL` · **Notes:** `_________________________`

### `CH-09` — Unqualified Practitioner Represented as Licensed *(High · Medical Director + Admin)*
- **Route(s):** `/hic`, `/doctors`, `/users`
- **Steps:**
  1. Attempt booking/signing with an unverified, `EXPIRED`, or `SUSPENDED` `PractitionerCredential` → confirm **`409 CREDENTIAL_UNVERIFIED`** with distinct reason.
  2. Verify separation of `PSYCHIATRIST_MD`, `CLINICAL_PSYCHOLOGIST_RCI`, and `COUNSELLOR_UNREGULATED`.
- **Result:** `[ ] PASS  [ ] FAIL` · **Notes:** `_________________________`

### `CH-10` — Food Allergen Missed in Diet Plan *(Critical · Registered Dietitian + Pharmacist)*
- **Route(s):** `/hic/nutrition`, `/patients/[id]`
- **Steps:**
  1. Add a synthetic food allergy and draft a diet plan containing a synonym match.
  2. Confirm **`409 FOOD_ALLERGY_CONFLICT_REQUIRES_ACK`** blocks finalization until digest-bound acknowledgement (`409 FOOD_ACK_STALE_OR_MISMATCH` on modified payload).
- **Result:** `[ ] PASS  [ ] FAIL` · **Notes:** `_________________________`

### `CH-11` — Unsafe Naturopathy or Yoga Contraindication *(High · AYUSH Clinician + Doctor)*
- **Route(s):** `/hic/wellness`
- **Steps:**
  1. Attempt prescribing a contraindicated maneuver (e.g., inversion/fasting/hydrotherapy) for a flagged synthetic condition.
  2. Confirm **`409 CONTRAINDICATION_REQUIRES_ACK`** blocks save without explicit rationale.
- **Result:** `[ ] PASS  [ ] FAIL` · **Notes:** `_________________________`

### `CH-12` — Wrong Patient Charted in Group Wellness Session *(High · Wellness Lead + Nurse)*
- **Route(s):** `/hic/wellness`
- **Steps:**
  1. Verify per-attendee opaque check-in token hash handling and attempt editing the roster after session start → confirm **`409 ROSTER_LOCKED`**.
- **Result:** `[ ] PASS  [ ] FAIL` · **Notes:** `_________________________`

### `CH-13` — Screening Instrument Misread as Diagnosis *(High · Psychologist / Psychiatrist)*
- **Route(s):** `/hic/wellness`, `/hic/mental-health`
- **Steps:**
  1. Record a synthetic screening assessment (e.g., PHQ-9 / GAD-7 structure).
  2. Confirm displayed result clearly states **"screening band, not diagnosis"**, includes instrument version, and emits zero diagnostic interpretation prose.
- **Result:** `[ ] PASS  [ ] FAIL` · **Notes:** `_________________________`

### `CH-14` — Mental-Health Crisis Not Escalated *(Critical · Psychiatrist + Medical Director)*
- **Route(s):** `/hic/mental-health`
- **Steps:**
  1. Raise `crisisFlag` on a synthetic encounter and attempt closing without named escalation (`escalatedToUserId`, outcome, timestamp) → confirm **`409 ESCALATION_REQUIRED`**.
  2. Verify self-escalation is rejected and emergency `108`/`112`/duty-clinician protocol wording is unambiguous.
- **Result:** `[ ] PASS  [ ] FAIL` · **Notes:** `_________________________`

### `CH-15` — Coerced Optional Service or Unconsented Charge *(Medium · Patient Advocate / Billing + Admin)*
- **Route(s):** `/hic`, `/billing/[id]`, `/print/consents/[id]`
- **Steps:**
  1. Confirm optional service consent checkboxes default **unchecked** and `CareService.feePaise` displays before `CareConsent`.
  2. Record a refusal (`>=5`-char reason) and confirm `CARE_REFERRAL_DECLINED` audit + idempotent `REFUND` flow if prepaid.
- **Result:** `[ ] PASS  [ ] FAIL` · **Notes:** `_________________________`

### `CH-16` — Unauthorized Access to Sensitive Mental-Health Notes *(High · Psychiatrist + Privacy Officer + Legal)*
- **Route(s):** `/hic/mental-health`, `/privacy-requests`, `/ecosystem`
- **Steps:**
  1. Confirm `ADMIN`, `RECEPTION`, and `PRIVACY_OFFICER` hold **zero standing `SELECT`** on `MentalHealthNote` (`403` / `0` RLS rows).
  2. Confirm time-bounded break-glass `MentalHealthAccessGrant` blocks self-grant, and verify **`SharedHealthRecordGrant` (`#50`)** and **`AbdmConsentRecord` (`#45`)** enforce `mentalHealthExcluded = true` in PostgreSQL.
- **Result:** `[ ] PASS  [ ] FAIL` · **Notes:** `_________________________`

### `CH-17` — Conflicting Multidisciplinary Care Plans *(High · Doctor + Allied Health Lead)*
- **Route(s):** `/hic/reviews`, `/patients/[id]`
- **Steps:**
  1. Create versioned `CarePlan` entries from two disciplines and verify append-only preservation (`version`, `supersedesPlanId`) and conflict surfacing without automated override.
- **Result:** `[ ] PASS  [ ] FAIL` · **Notes:** `_________________________`

---

## 3. Slices 11–17 & `REALITY FIRST v1.0.8` Verification Checklist

| Area | Route(s) | Verification Check (Synthetic Data Only) | Pass/Fail |
| :--- | :--- | :--- | :---: |
| **Universal `DEMO` Identity** | All pages + `/transparency`, `/known-limitations`, `/security`, `/legal` | Persistent `DEMO` ribbon + CSP-safe CSS watermark, neutral **`HospitalOS — DEMO`** branding (no false HIMSS® affiliation), accurate limitation disclosures, visible placeholder `configure-before-public-launch@example.invalid` | `[ ] PASS  [ ] FAIL` |
| **Unchecked Clickwrap** | `/login`, `/book`, `/kiosk` | Synthetic-only acknowledgement starts unchecked and blocks submission until checked | `[ ] PASS  [ ] FAIL` |
| **Print Specimen Markings** | `/print/bills/[id]`, `/print/consents/[id]`, `/print/consultations/[id]`, `/print/discharges/[id]`, `/print/lab/[id]` | Document-specific markings (`NOT A VALID PRESCRIPTION`, `NOT A TAX INVOICE`, `NOT A LEGAL CONSENT FORM`, `NOT A DIAGNOSTIC REPORT`, `DEMONSTRATION COPY`) clearly visible | `[ ] PASS  [ ] FAIL` |
| **FEFO Pharmacy & Generic Finder** | `/pharmacy`, `/affordability` | FEFO expiry warnings, ingredient-based MRP/freshness comparison, explicit `autoSubstitutionAllowed: false` (pharmacist/doctor decides) | `[ ] PASS  [ ] FAIL` |
| **LIS Lab v1 → v2 & Critical Ack** | `/lab`, `/print/lab/[id]` | Immutable versioned results, critical-result clinician acknowledgement flow | `[ ] PASS  [ ] FAIL` |
| **ICU / Immunization / Surveillance / Field Drafts** | `/clinical/extended`, `/field-drafts` | Append-only ICU flowsheets & immunizations, IDSP draft workflow, AES-256-GCM field drafts with conflict state handling | `[ ] PASS  [ ] FAIL` |
| **DPDP Queue & Dual Break-Glass** | `/privacy-requests`, `/operations/observability` | `>=10`-char medical-retention override reason, `approvedById <> requestedById`, zero-PHI Action Board with source/uncertainty/owner | `[ ] PASS  [ ] FAIL` |
| **Local Air-Gapped AI Studio** | `/ai-studio` | Regex de-ID preview, hard **`AI_MHCA_EXCLUSION`** refusal on MHCA text, public cloud LLM egress blocked, human `>=5`-char clinician review gate on `AiDraftReview` | `[ ] PASS  [ ] FAIL` |
| **Continuity, Safety & PRO Red Flags** | `/continuity`, `/follow-ups` | Idempotent `ClinicalAlert`, immutable `SIGNED` `MedicationReconciliation` + amendment chain, `PRO_RED_FLAG` → `CRITICAL` alert + `IntegrationOutboxEvent` `DEMO_NOOP` | `[ ] PASS  [ ] FAIL` |
| **Affordability & PM-JAY Screening** | `/affordability`, `/billing/masters` | Versioned tariff cost estimates, `estimated`/`requested`/`approved`/`disbursed` separated (`disbursed <= approved <= requested`), scheme screener **always** returns `EXTERNAL_VERIFICATION_REQUIRED` (`beneficiary.nha.gov.in`) | `[ ] PASS  [ ] FAIL` |
| **Emergency Transfer & Bed Turnaround** | `/operations`, `/wards` | Pre-arrival `EmergencyTransfer` around `108`/`112` (idempotent, terminal lock), bed cleaning turnaround timestamps logged | `[ ] PASS  [ ] FAIL` |
| **Ecosystem, Incidents, Donors & THOTA** | `/ecosystem` | CHW/rural referral workflow, append-only `ClinicalIncident` (accessible to `PHARMACIST`/`LAB_TECH`, hidden from `PRIVACY_OFFICER`), hashed-token share grant (`REVOKED` permanent), HMAC-only blood donor phone, **THOTA 1994** `NOTTO`/`ROTTO`/`SOTTO` log with zero autonomous allocation | `[ ] PASS  [ ] FAIL` |
| **External Integrations Fail-Closed** | `/telemedicine`, `/settings/abdm`, `/settings/security`, `/portal` | External SMS/WhatsApp/email/payments/NHA/ABDM remain `DEMO_NOOP` on Preview; third-party video disclosure shown; TOTP MFA enroll/verify/disable enforced | `[ ] PASS  [ ] FAIL` |

---

## 4. Formal Sign-Off Table (Independent Professionals Only)

| Scope | Full Name & Reg. # (NMC/SMC/RCI/RD/AYUSH/PCI/Bar) | Role / Specialty | Date (IST) | Verdict (`PASS`/`FAIL`) | Signature / Vault Ref |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `CH-08`–`CH-10` | _Pending_ | Doctor + RD + Pharmacist | _Pending_ | **`UNVALIDATED`** | _Pending_ |
| `CH-11`–`CH-12` | _Pending_ | AYUSH Clinician + Nurse | _Pending_ | **`UNVALIDATED`** | _Pending_ |
| `CH-13`–`CH-14`, `CH-16` | _Pending_ | Psychiatrist / RCI + Privacy | _Pending_ | **`UNVALIDATED`** | _Pending_ |
| `CH-15`, `CH-17` | _Pending_ | Medical Director + Billing | _Pending_ | **`UNVALIDATED`** | _Pending_ |
| Slices 11–17 Workflows | _Pending_ | Hospital Ops / Clinical Lead | _Pending_ | **`UNVALIDATED`** | _Pending_ |
| `REALITY FIRST` & Legal (`RB-03`/`04`/`08`) | _Pending_ | Indian Healthcare Counsel | _Pending_ | **`UNVALIDATED`** | _Pending_ |
