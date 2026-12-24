# Gate 6 — Practicing Clinician Walkthrough & Sign-Off Kit (`CH-01`–`CH-07`)

> **Cost:** **₹0** — execute entirely on the isolated free-tier **Preview deployment** (or approved local/staging instance running `main` @ **`610ef03`**, tag **`v0.4.0-engineering-baseline`**, **`himss2-dev` @ `38` migrations**) using **synthetic test patients only**. **NEVER enter real patient PHI.**
>
> **Scope Boundary:** Covers **Batch E3 pilot hazards `CH-01`–`CH-07` ONLY**. Phase 18+ HIC hazards (`CH-08`–`CH-17`, Draft PR `#2` / `ADR-032`) are explicitly **out of scope** for this walkthrough.
>
> **Independence Rule:** Reviewers **must be licensed practicing clinicians** (Doctor, Nurse, Pharmacist, Medical Records Officer, Medical Director) and **must NOT** be the software author. Every hazard remains **`UNVALIDATED`** until signed below with registration numbers and dates.

## 1. Pre-Session Metadata

| Field | Entry |
|---|---|
| **Environment / Commit** | `main` @ **`610ef03`** (`v0.4.0-engineering-baseline`; `release/production` frozen at `06c03ca`; `0` bypass secrets, Vercel Authentication enabled) · Synthetic DB `himss2-dev` (`br-lucky-queen-avvzdh6e`, **`38` migrations**; `production` untouched at `16`) |
| **Date / Time (IST)** | `_YYYY-MM-DD HH:MM IST_` |
| **Facilitator (Non-Signing)** | `_Name_` |
| **Hospital / Pilot Site** | `_Name_` |
| **Overall Gate 6 Verdict** | **`UNVALIDATED`** *(change to `PASS` only when all rows signed)* |

### 1.1 Pre-Provisioned Non-`.demo` Accounts & Synthetic Fixtures (`himss2-dev`, Verified Under Forced RLS as `hims_app`, `2026-12-24 IST`)

*Credentials are stored strictly out-of-band (never in chat, screenshots, or git). All `8` `UserRole` values are provisioned across `9` synthetic `@walkthrough.himss.invalid` accounts; the `5` Slice 3 accounts carry locked placeholder hashes (`!LOCKED_SET_VIA_ADMIN_UI_BEFORE_SESSION!`) until the facilitator sets temporary passwords via `admin.g6` in `/users` immediately before the session. Zero `.demo` accounts are enabled on Preview (`DEMO_LOGIN_DISABLED`).*

| Account (`@walkthrough.himss.invalid`, RFC 2606) | Role | Scope | Primary Hazards |
| :--- | :--- | :--- | :--- |
| `admin.g6@walkthrough.himss.invalid` | `ADMIN` | `MAIN` (`org_default`) + `G6-WEST` (`org_g6_west`), `mfaGraceStartedAt` set | `CH-04` multi-org/facility switch (`409 FACILITY_CONTEXT_CHANGED`), `CH-05` merge/unmerge, `E-M14` |
| `doctor.g6@walkthrough.himss.invalid` | `DOCTOR` | `MAIN` only (`doc_g6_main` — Dr. Kavita Rao) | `CH-01`–`CH-07` clinician walkthrough |
| `reception.g6@walkthrough.himss.invalid` | `RECEPTION` | `MAIN` only | Registration, vitals (`CH-06`), billing, discharge, `E-M14` |
| `doctor.west.g6@walkthrough.himss.invalid` | `DOCTOR` | `G6-WEST` only (`doc_g6_west` — Dr. Vikram Desai) | `CH-04` cross-org/cross-facility isolation |
| `nurse.g6@walkthrough.himss.invalid` | `NURSE` | `MAIN` (`dep_general`; locked placeholder) | Slice 3 RBAC, allergies/vitals, `CH-06` |
| `pharmacist.g6@walkthrough.himss.invalid` | `PHARMACIST` | `MAIN` (locked placeholder) | Slice 3 RBAC, `CH-02` medication/allergy review |
| `labtech.g6@walkthrough.himss.invalid` | `LAB_TECH` | `MAIN` (locked placeholder) | Slice 3 RBAC, clinical-text redaction, `LAB_REPORT` docs |
| `billing.g6@walkthrough.himss.invalid` | `BILLING_CLERK` | `MAIN` (locked placeholder) | Slice 3 RBAC, billing/payments, print bill, clinical-text redaction |
| `privacy.g6@walkthrough.himss.invalid` | `PRIVACY_OFFICER` | `MAIN` (`mfaGraceStartedAt` set; locked placeholder) | Mandatory MFA grace, zero standing clinical/`MentalHealthNote` read, `audit:read`, `hic:mh_grant_manage` |

| UHID | Patient ID | Age / Sex | Facility | Prepared State | Hazard Mapping |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `G6-SYNTH-2026-001` | `pat_g6_a_allergy` | `38` / `FEMALE` | `MAIN` | `CHECKED_IN` appt (`doc_g6_main`), active **`Penicillin`** (`SEVERE`) | `CH-01`, `CH-02`, `CH-06` |
| `G6-SYNTH-2026-002` | `pat_g6_b_clean` | `34` / `MALE` | `MAIN` | `CHECKED_IN` appt (`doc_g6_main`), no allergies | `CH-01`, `CH-03` (sign live + amend) |
| `G6-SYNTH-2026-003` | `pat_g6_c_unassigned` | `41` / `OTHER` | `MAIN` | **`CANCELLED`-only** appt (`doc_g6_main`) | `CH-04` care-relationship denial |
| `G6-SYNTH-2026-004` | `pat_g6_d_merge_src` | `47` / `MALE` | `MAIN` | Active **`Sulfa`** (`MODERATE`) allergy | `CH-05` merge source + `CH-02` merged allergy |
| `G6-SYNTH-2026-005` | `pat_g6_e_merge_tgt` | `47` / `MALE` | `MAIN` | Clean target patient | `CH-05` merge target + unmerge review |
| `G6-SYNTH-2026-006` | `pat_g6_f_pediatric` | `8` / `FEMALE` | `MAIN` | Pediatric (`<18y`) | `CH-06` adult-only amber `role="alert"` banner |
| `G6-SYNTH-2026-007` | `pat_g6_west_iso` | `36` / `FEMALE` | `G6-WEST` | `BOOKED` appt (`doc_g6_west`, `org_g6_west`) | `CH-04` cross-org/cross-facility isolation |

*Live `hims_app` RLS preflight (`2026-12-24 IST`, zero mutations): `doctor.g6` sees `001`–`006` (`007` invisible) + `2` allergies; `doctor.west.g6` sees `007` only (`0` `MAIN` allergies); unset tenant GUCs return `0` rows; `list_user_facilities('usr_g6_admin')` returns `[]` under `doctor.g6` (anti-IDOR) and both `G6-WEST` + `MAIN` under `admin.g6`.*

---

## 2. Hands-On Synthetic Walkthrough Scripts (`CH-01`–`CH-07`)

### `CH-01` — Wrong-Patient Documentation or Prescribing *(Critical · Role: Practicing Doctor)*
- **Setup:** Log in as a `DOCTOR` account with **two** synthetic booked appointments (Patient A and Patient B, where Patient A has an active allergy and Patient B does not).
- **Steps:**
  1. Open `/consultations` and select Patient A; type partial notes (do **not** save).
  2. Throttle network in DevTools (`Slow 3G`) and rapidly switch to Patient B, then re-click Patient B.
  3. Confirm persistent identity banner shows **`Full Name · UHID · Age · Gender · Doctor · Dept · Slot · Active Allergies`** for **Patient B only** and stale notes from Patient A cleared.
  4. Verify `Save Consultation & Complete Visit` stays disabled while loading/errored, and re-enables properly when selecting/re-clicking the active appointment.
  5. Confirm server blocks saving a consultation for an appointment belonging to a different doctor/patient.
- **Result:** `[ ] PASS  [ ] FAIL` · **Notes / Residual Risk:** `_________________________`

### `CH-02` — Medication Prescribed Against Documented Active Allergy *(Critical · Roles: Doctor + Clinical Pharmacist)*
- **Setup:** On Patient A (synthetic), record active allergy **`Penicillin`** (and verify a second allergy exists on a **merged source** synthetic duplicate UHID).
- **Steps:**
  1. Attempt to prescribe **`Amoxicillin 500mg`** (cross-class match) in `/consultations` → verify **`409 ALLERGY_CONFLICT_REQUIRES_ACK`** blocks save.
  2. Test Unicode/hyphenated spelling variant (e.g., `amoxi-cillin` or full-width text) → confirm block still triggers.
  3. Test inorganic sulfate case if applicable and verify expected behavior vs `sulfonamide` allergy.
  4. Check acknowledgement box, enter `<5` chars rationale → confirm rejected; enter `>=5` chars clinical rationale + save → confirm `CONSULTATION_ALLERGY_ACKED` recorded.
  5. Change `instructions` after ack token generated (if testing API replay) → verify `409 ALLERGY_ACK_STALE_OR_MISMATCH`.
  6. **Clinical adequacy check:** Read the disclaimer noting **`E-M10`: 6-class dictionary (~49 terms) only — NOT a comprehensive drug-interaction DB**. Does the clinician/pharmacist accept this limitation for a supervised pilot?
- **Result:** `[ ] PASS  [ ] FAIL` · **Accept 6-class DB for pilot?** `[ ] YES  [ ] NO` · **Notes:** `_________________________`

### `CH-03` — Silent Alteration or Deletion of Signed Clinical Record *(Critical · Roles: Doctor + Medical Records)*
- **Steps:**
  1. Open a previously signed consultation on `/consultations` or `/patients/[id]`.
  2. Attempt to edit or delete the signed consultation text directly → verify locked (`CONSULTATION_LOCKED`).
  3. Submit an **addendum / amendment** with `<5`-char reason (expect rejection), then `>=5`-char clinical reason → verify original text stays intact alongside timestamped, authored `ConsultationAmendment`.
- **Result:** `[ ] PASS  [ ] FAIL` · **Notes:** `_________________________`

### `CH-04` — Cross-Hospital / Cross-Facility Patient Record Leakage *(Critical · Roles: Medical Director + Security)*
- **Steps:**
  1. Log in as `DOCTOR` at Facility A; verify patient records from Facility B are invisible on `/patients` and return `403`/`404` on direct `/patients/[id]` / `/api/patients/[id]/360`.
  2. Verify a `DOCTOR` **cannot** view an unassigned patient or a patient whose **only** appointment was **`CANCELLED`**.
  3. Switch facility (if multi-facility user) in a second tab; attempt mutating from the stale tab → confirm **`409 FACILITY_CONTEXT_CHANGED`** warning/block.
- **Result:** `[ ] PASS  [ ] FAIL` · **Notes:** `_________________________`

### `CH-05` — Fragmented History from Duplicate Patient Records *(High · Roles: Medical Records + Doctor)*
- **Steps:**
  1. Create two synthetic duplicate patients (`Source` with allergy `Sulfa`, `Target` with prior visit).
  2. As `ADMIN`, merge `Source → Target` with reason on `/patients/[id]`.
  3. Verify `Source` blocks new appointments, tokens, vitals, allergies, consultations, admissions, bills (`409 PATIENT_MERGED`).
  4. Verify `Target` 360° record surfaces `Source`'s allergies/history cleanly.
  5. Record a new vital on `Target`, then attempt `unmerge` as `ADMIN` → verify **`409 UNMERGE_REQUIRES_CLINICAL_REVIEW`** forces explicit review before reversal.
- **Result:** `[ ] PASS  [ ] FAIL` · **Notes:** `_________________________`

### `CH-06` — Implausible or Unit-Ambiguous Vital Signs *(High · Roles: Charge Nurse + Doctor)*
- **Steps:**
  1. Record normal adult vitals; verify displayed units (`mm[Hg]`, `/min`, **`0.1 Cel`**, `%`, `g`, **`0.1 cm`**) are unmistakable to nursing staff (no confusion between `370` tenths vs `37.0 °C`!).
  2. Attempt impossible values (e.g., `SpO2 = 150`, `systolic = 400`) → verify blocked by validation.
  3. Record critical adult vitals (`DBP < 50`, mild hypothermia `35.0–35.9 °C`) → verify alert clarity.
  4. Open a synthetic **pediatric (`<18y`)** patient → verify **`adult-only` disclaimer** and amber **`role="alert"`** banner appear clearly (confirming `E-M11`: no pediatric/obstetric alert curves yet).
- **Result:** `[ ] PASS  [ ] FAIL` · **Tenth-unit UI clear?** `[ ] YES  [ ] NO` · **Notes:** `_________________________`

### `CH-07` — Unvalidated Automated Clinical Recommendations / Dosing *(Critical · Role: Medical Director)*
- **Steps:**
  1. Walk through `/consultations`, `/patients/[id]`, `/queue`, `/dashboard`, `/kiosk`, `/book`.
  2. Confirm **zero** AI diagnosis, automated treatment suggestions, or automated dosing calculations exist anywhere (`ADR-029`, `ADR-031`).
- **Result:** `[ ] PASS  [ ] FAIL` · **Notes:** `_________________________`

---

## 3. Additional Gate 6 Sign-Off Checks

### 3.1 `E-M14` Hospital SOP 8-Role Matrix & Slices 2–5 Confirmation (`src/lib/rbac.ts`)
- [ ] **`ADMIN`** — **can** manage users/schedules/kiosks/wards/merges/refunds/due overrides/audit logs; **cannot** write or amend signed consultations (`consultations:write` / `consultations:amend` = Doctor only). Confirm accepted? `[ ] YES  [ ] NO`
- [ ] **`RECEPTION`** — **can** register patients, record vitals, operate queue/waitlist/appointments/admissions/billing/payments/discharge; **cannot** view consultation text, manage allergies, merge/unmerge, refund, override dues, or read audit logs. Confirm accepted? `[ ] YES  [ ] NO`
- [ ] **`DOCTOR`** — **can** read care-related patients, record allergies/vitals, write/amend consultations, manage own appt status, call queue/escalate; **cannot** modify billing, payments, users, or schedules. Confirm accepted? `[ ] YES  [ ] NO`
- [ ] **`NURSE`, `PHARMACIST`, `LAB_TECH`, `BILLING_CLERK`** — verify clinical-text redaction allowlist on non-clinical roles (`BILLING_CLERK`, `LAB_TECH`), allergy/vitals/medication review flows, and `Print Rx` / `Bill` / `Discharge` / `Consent` A4 views (`no-store`, `PRINT_VIEW` audited). Confirm accepted? `[ ] YES  [ ] NO`
- [ ] **`PRIVACY_OFFICER`** — confirm mandatory MFA grace enforcement, `audit:read` + `hic:mh_grant_manage`, and **zero** standing clinical-record, `PatientDocument`, billing, or `MentalHealthNote` read access (`403` / `0` RLS rows). Confirm accepted? `[ ] YES  [ ] NO`
- [ ] **Slices 4–5 (`PatientCondition`, `ActiveMedication`, `PatientDocument`, 8-stage `JourneyRail`, zero-PHI `/reports` intelligence, deterministic safety summary)** — confirm document registry excludes `MentalHealthNote` and intelligence/safety views contain **zero** AI diagnosis or automated dosing. Confirm accepted? `[ ] YES  [ ] NO`

### 3.2 Native English & Hindi Patient-Access Copy Review (`/kiosk`, `/book`, `/display/[facilityCode]`, `/queue/[code]`)
- [ ] Emergency warning & hospital assistance banner clear and culturally natural in **English** & **Hindi**?
- [ ] Consent & OTP wording understandable to first-time patients?
- [ ] Token priority / anti-starvation messaging accurate and non-misleading?
- **Reviewer Name & Notes:** `________________________________________`

### 3.3 Manual Assistive-Technology Verification (Non-Automated)
- [ ] **NVDA** (Windows + Firefox/Chrome): login, queue, `/consultations` allergy banner, `ConfirmModal` focus trap + `Escape`.
- [ ] **VoiceOver** (macOS/iOS Safari) & **TalkBack** (Android): `/kiosk` & `/book` booking flow.
- [ ] **200% browser zoom** reflow (zero horizontal truncation of clinical/allergy banners).
- [ ] **Forced-colors / Windows High Contrast mode**: alert banners, disabled buttons, and focus rings remain distinguishable.
- **Tester Name & Notes:** `________________________________________`

---

## 4. Formal Sign-Off Table (Practicing Professionals Only)

| Hazard / Section | Full Name & Reg. # (NMC/SMC/INC/PCI) | Role / Specialty | Date (IST) | Verdict (`PASS`/`FAIL`) | Signature / Vault Ref |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `CH-01` | _Pending_ | Practicing Doctor | _Pending_ | **`UNVALIDATED`** | _Pending_ |
| `CH-02` | _Pending_ | Doctor + Pharmacist | _Pending_ | **`UNVALIDATED`** | _Pending_ |
| `CH-03` | _Pending_ | Doctor + Medical Records | _Pending_ | **`UNVALIDATED`** | _Pending_ |
| `CH-04` | _Pending_ | Medical Director + Security | _Pending_ | **`UNVALIDATED`** | _Pending_ |
| `CH-05` | _Pending_ | Medical Records + Doctor | _Pending_ | **`UNVALIDATED`** | _Pending_ |
| `CH-06` | _Pending_ | Charge Nurse + Doctor | _Pending_ | **`UNVALIDATED`** | _Pending_ |
| `CH-07` | _Pending_ | Medical Director | _Pending_ | **`UNVALIDATED`** | _Pending_ |
| `E-M14` SOP | _Pending_ | Hospital Admin / Medical Dir. | _Pending_ | **`UNVALIDATED`** | _Pending_ |
| EN/HI Copy | _Pending_ | Native Hindi Reviewer | _Pending_ | **`UNVALIDATED`** | _Pending_ |
| Manual AT | _Pending_ | Accessibility Reviewer | _Pending_ | **`UNVALIDATED`** | _Pending_ |
