# HospitalOS 3.0 Product Roadmap (`HOSPITALOS_3_0_PRODUCT_ROADMAP.md`)

> **Controlling Roadmap Status:** `DRAFT — ACTIVE OPTION D FEATURE FREEZE`  
> **Baseline Snapshot:** `main` @ **`5110c778753ebadbe982eab94787a12aa214a53b`** (`v0.6.0-tier2-prototype`)  
> **Budget Policy:** **₹0 incremental cloud spend** until a real hospital signs a pilot & funds production infrastructure.  
> **Release Verdict:** **`FAIL / HARD RELEASE HOLD`** (`CH-01`–`CH-17` `UNVALIDATED`; `RB-01`–`RB-10` open; Neon `production` frozen at `16` migrations; `release/production` frozen at `06c03ca`).  
> **Authoritative Companion Docs:** [CURRENT_STATE_AUDIT.md](CURRENT_STATE_AUDIT.md) · [CLINICAL_WORKFLOW_COVERAGE_MATRIX.md](clinical/CLINICAL_WORKFLOW_COVERAGE_MATRIX.md) · [EMAR_CANDIDATE_SPEC_PRE_M53.md](clinical/EMAR_CANDIDATE_SPEC_PRE_M53.md) · [KNOWN_LIMITATIONS.md](../KNOWN_LIMITATIONS.md) · [RELEASE_READINESS.md](../RELEASE_READINESS.md)

---

## 1. Existing Capabilities (Do NOT Duplicate)

Already built and `5/5` CI-verified at `main` @ `5110c77` (`98` Prisma models, `51` migrations, `96/99` `FORCE RLS` tables, `40` services, `57` pages, `183` API `route.ts` / `259` handlers × `8` roles, `77/77` Vitest / `336` tests, `34/34` PG 18 suites / `140` tests):

- **Core Hospital Spine:** UHID (`next_uhid_seq`), NFKC dedup, non-destructive merge/unmerge, OPD scheduling/capacity, hybrid queue/kiosk, `5`-lang public patient access (`EN`/`HI`/`MR`/`BN`/`TA` drafts), consultations + append-only amendments, IPD admissions/beds (`FOR UPDATE NOWAIT`, turnaround times), integer-paise billing/payments/refunds (`Idempotency-Key`), dues-gated discharge.
- **Clinical & Ancillary Modules (All `UNVALIDATED`):** Allergies, integer-unit vitals (`<18y` banner), 7-rule starter DDI, NEWS2-inspired EWS, `ClinicalAlert` + `ClinicalAlertEvent`, `MedicationReconciliation`, `PatientReportedOutcome`, FEFO pharmacy + generic MRP finder, immutable v1→v2 lab results + `ISO/IEC 16388 Code 39` SVG barcode, ICU flowsheets, immunizations, IDSP drafts, append-only `ClinicalIncident`.
- **HIC & Sensitive Records:** `PractitionerCredential`, nutrition/wellness/group sessions, `CareConsent`, restrictive `MentalHealthNote` RLS + dual-approval `BreakGlassRequest` (`requester <> approver`).
- **Connected & Financial Workflows:** `AmbulanceUnit`/`Dispatch`, `EmergencyTransfer` (around 108/112), `BloodUnit`, HMAC `VoluntaryBloodDonor`, THOTA `OrganReferralLog`, `RuralClinicReferral`, `TreatmentCostEstimate`, `AssistanceApplication`, informational PM-JAY screener, `TariffItem`, `InsuranceClaim`, `CashDrawerShift`, `TeleconsultSession` (external HTTPS launcher), `SharedHealthRecordGrant` + narrow `resolve_shared_record_grant_by_hash` RPC (`/shared-record`), FHIR R4 Bundle (`DEMO/HTEST`), `AbdmConsentRecord`, air-gapped `/ai-studio` (Ollama only), SQL-free NL ops router, Proactive Action Board.
- **Security, Transparency & Edge:** TOTP MFA (`F-01`–`F-10` versioned AES-256-GCM/HKDF keyring), password reset, `PRIVACY_OFFICER` zero-clinical-read RLS, `DataPrincipalRequest`, SHA-256 hash-chained `AuditLog` + `Ed25519` export + `X-Content-SHA256` headers, ciphertext-only IndexedDB field draft vault (`INTAKE_NOTE`/`VITALS_DRAFT`), OpenAPI 3.1 (`182` routes / `254` ops + `docs/openapi.yaml` parity), `REALITY FIRST v1.0.11`, non-root Docker image, Tauri 2 thin client (`cargo test --locked`).

---

## 2. Genuine Missing Capabilities (Real Code Gaps)

| Gap ID | Capability | Current Baseline @ `5110c77` | Priority |
| :--- | :--- | :--- | :---: |
| `GAP-01` | Closed-loop **Digital Nursing & eMAR** (10-step verified administration, high-alert dual-witness auth, SBAR shift handover, Braden/Morse/wound/fluid I&O) | Only `NURSE` role + `IcuFlowsheetEntry` | **P0 (Candidate `#53+`, gated on M2/M3)** |
| `GAP-02` | **LIS Sample Rejection/Recollection, Critical-Result SLA Escalation Queue & Lab Trend Charts** | `LabOrder` + v1→v2 `LabResult` + critical ack + Code 39 print barcode | P1 |
| `GAP-03` | **Pharmacy Inter-Facility `StockTransfer`, Schedule H1/X Dual-Sign Register & Barcode Scan Dispense** | FEFO dispense + PO/GRN + recalls | P1 |
| `GAP-04` | **Emergency ESI Color-Coded Triage Queue & Mass-Casualty / Disaster Mode** | `EmergencyTransfer` + ambulance dispatch | P2 |
| `GAP-05` | **NCD Chronic-Disease Registries (Diabetes / Hypertension Recall Boards)** | `PatientCondition` + `FollowUpReminder` + PROs | P2 |
| `GAP-06` | **Hospital-to-Hospital Zero-PHI Resource Exchange** (live bed/blood-group/specialist availability) | Point-to-point `EmergencyTransfer` only | P2 |
| `GAP-07` | **Institutional Clinical Knowledge / Protocol Library** (versioned, source-cited, review-dated) | Starter ICD/LOINC/INN lookup only | P2 |
| `GAP-08` | **Full Patient Login Portal, Grievance UI & Local Hindi/EN Voice Navigation** | Public 5-lang booking/queue + `/portal` preview + token-redeem `/shared-record` | P2 |

---

## 3. External Integration Dependencies (Inactive / `DEMO_NOOP` Until Funded & Certified)

- **Health Ecosystem:** NHA ABDM M1–M3 certification, full licensed SNOMED CT / LOINC / DDI database, analyzer ASTM/HL7 bridge, NHA PM-JAY / SHA / TPA EDI clearinghouse.
- **Comms & Video:** TRAI-DLT SMS gateway, Meta WhatsApp Business API, transactional email (Resend/SES), hosted encrypted TURN/SFU telemedicine video + RMP identity verification.
- **Finance & Tax:** Live payment gateway (UPI/cards/NEFT), GSTIN / e-invoicing / credit-note compliance.
- **Infrastructure & Distribution:** Buyer-funded India `ap-south-1` PostgreSQL 18 (Neon has **no India region**), private S3/MinIO object storage, 180-day CERT-In WORM/SIEM, KMS-backed `Ed25519` signing keys, Windows Authenticode & Apple notarization certificates.

---

## 4. Clinical & Regulatory Blockers (`FAIL / HARD RELEASE HOLD`)

- **Clinical (`RB-01`):** All **`17` hazards (`CH-01`–`CH-17`)** remain **`UNVALIDATED`** by practicing clinicians. Candidate `CH-18`–`CH-22` proposed for eMAR.
- **Security (`RB-02`, `RB-05`):** Independent signed VAPT report pending; replace placeholder mailbox `configure-before-public-launch@example.invalid`.
- **Regulatory & Legal (`RB-03`, `RB-04`, `RB-08`):** CDSCO MDSW (July 2026) classification review, DPDP Act 2023 / Rules 2025 (May 2027), MHCA 2017, THOTA 1994, Telemedicine Practice Guidelines 2020, IT Act eSign (vs canvas hash), MSA/DPA/EULA, trademark clearance of legacy internal `himss` identifiers.
- **Infrastructure, Integrations, Distribution & Ops (`RB-06`, `RB-07`, `RB-09`, `RB-10`):** India-region PG 18, multi-snapshot DR SLA & measured RTO/RPO, live vendor integrations, signed desktop/tablet releases, operator SOP training, and `#17`–`#51` production transition rehearsal.

---

## 5. Proposed New Innovations (6-Question Value & Risk Filter)

> **Rule:** Zero innovation enters implementation unless all six questions are reviewed with a real hospital stakeholder.

### 5.1 Closed-Loop Digital Nursing & eMAR (`GAP-01`, Candidate `#53+` — [Full Spec](clinical/EMAR_CANDIDATE_SPEC_PRE_M53.md))
- **Which real hospital problem does it solve?** Unverified bedside medication delivery, wrong-patient/wrong-dose errors, silent omissions, and dropped instructions during shift changes.
- **Who experiences that problem?** Ward nurses, attending doctors, inpatient pharmacists, and hospitalized patients.
- **How is the problem solved today?** Paper MAR sheets, verbal shift handovers, and disconnected WhatsApp/sticky notes — hard to audit and prone to transcription errors.
- **What will HospitalOS improve?** Mandatory 10-step closed-loop workflow connecting `PrescriptionItem` → 2-identifier check → live allergy check → `NURSE` auth → Five Rights recording / mandatory held-refused reason → dual-witness DB check for high-alert drugs → automatic `ClinicalAlert` escalation → append-only history → SBAR handover reconciliation.
- **How will improvement be measured?** Percentage of eligible inpatient doses with complete 10-step traceability; dual-witness compliance rate on high-alert drugs; overdue/unacknowledged omission time (baseline vs pilot).
- **What clinical or privacy risks does it introduce?** Double-dose risk during concurrent taps (`CH-18`), bedside wrong-patient/route error (`CH-19`), single-nurse bypass (`CH-20`), alert fatigue, silent omissions (`CH-21`), and post-incident tampering (`CH-22`). Strictly prohibits offline `ADMINISTERED` writes.

### 5.2 Closed-Loop LIS Rejection, SLA Escalation & Trends (`GAP-02`)
- **Which real hospital problem does it solve?** Lost/hemolyzed tubes silently stalling treatment and unacknowledged critical lab values sitting unread.
- **Who experiences that problem?** Lab technicians, ordering physicians, ED/ICU teams, and patients awaiting diagnoses.
- **How is the problem solved today?** Phone calls from lab techs recorded in paper call-logs with no escalation timer when a doctor doesn't answer.
- **What will HospitalOS improve?** Structured specimen rejection/recollection codes, countdown SLA escalation timer routing unacknowledged critical results to senior duty clinicians, and longitudinal per-analyte trend views.
- **How will improvement be measured?** Median critical-result acknowledgement time; % of critical results acknowledged within approved SLA; sample recollection turnaround time.
- **What clinical or privacy risks does it introduce?** False reassurance from uncalibrated analyzer units/reference ranges, mis-escalations to off-duty staff, or misleading trend scales across incompatible lab methods.

### 5.3 Pharmacy `StockTransfer` & Controlled-Drug Register (`GAP-03`)
- **Which real hospital problem does it solve?** Inter-branch stockouts paired with expiry waste, and unaccounted Schedule H1/X/narcotic shrinkage.
- **Who experiences that problem?** Pharmacists, store managers, hospital finance officers, and regulators.
- **How is the problem solved today?** Spreadsheets, manual dispatch challans, and physical bound narcotic registers prone to handwriting gaps.
- **What will HospitalOS improve?** Atomic `FOR UPDATE` inter-facility batch transfer (preserving expiry/lot provenance + in-transit receipt confirmation) and immutable dual-sign controlled-substance ledger.
- **How will improvement be measured?** Stock-out days per top-100 essential drugs; expiry write-off value (₹) as % of purchases; controlled-drug count variance.
- **What clinical or privacy risks does it introduce?** Dispensing recalled/expired stock if lot lineage breaks; regulatory liability if electronic register lacks statutory paper/signature equivalence (`Drugs & Cosmetics Rules`).

### 5.4 ED ESI Triage & Mass-Casualty Mode (`GAP-04`)
- **Which real hospital problem does it solve?** Deteriorating emergency arrivals waiting behind lower-acuity walk-ins and losing patient identity coherence during disasters.
- **Who experiences that problem?** Triage nurses, ED doctors, ambulance handoff teams, and patients in critical distress.
- **How is the problem solved today?** Verbal shouting, colored paper stickers, and manual whiteboard tallies.
- **What will HospitalOS improve?** Structured ESI-inspired triage queue linked to `PatientVital`/EWS screening, disaster temporary IDs linked to later non-destructive merge, and real-time ED capacity counts.
- **How will improvement be measured?** Door-to-triage time, high-acuity door-to-doctor time, and post-event temporary-ID reconciliation rate.
- **What clinical or privacy risks does it introduce?** Under-triaging atypical presentations, software downtime forcing rapid fallback to paper, and `CH-05` merge errors during chaotic mass-casualty surges.

### 5.5 Zero-PHI Hospital-to-Hospital Resource Exchange (`GAP-06`)
- **Which real hospital problem does it solve?** Ambulances and families wasting the golden hour phoning hospitals one by one to find an ICU bed, ventilator, or blood unit.
- **Who experiences that problem?** Emergency patients, families, ambulance crews (`108`/`112`), and receiving ED coordinators.
- **How is the problem solved today?** Ad-hoc phone calls, personal WhatsApp groups, and stale web portals.
- **What will HospitalOS improve?** Opt-in, facility-authenticated feed publishing **only aggregated, timestamped counts** (ICU/general beds, blood-group units, specialist on-call status) with staleness indicators (`lastUpdatedAt`).
- **How will improvement be measured?** Mean referral acceptance time; % of transfers redirected due to stale bed status; zero PHI records exposed on exchange endpoints.
- **What clinical or privacy risks does it introduce?** Outdated availability misleading an ambulance (mitigated by explicit TTL expiry & mandatory phone confirmation before departure); competitive resistance from private hospitals.

### 5.6 Institutional Clinical Protocol & Evidence Library (`GAP-07`)
- **Which real hospital problem does it solve?** Junior doctors and rotating nurses searching scattered PDFs or unverified web pages for local antibiotic, sepsis, or discharge SOPs.
- **Who experiences that problem?** Duty doctors, nurses, clinical pharmacists, and medical directors.
- **How is the problem solved today?** Printed binders, shared Google Drives, and outdated PDFs circulating on messaging apps.
- **What will HospitalOS improve?** Versioned, source-cited, review-date-tracked local protocol repository linked directly from `/consultations`, flagging expired review dates clearly.
- **How will improvement be measured?** Protocol lookup time during audits; % of active institutional protocols within review date; staff awareness score during drills.
- **What clinical or privacy risks does it introduce?** Serving superseded/expired guidelines as current care standards (`CDSCO`/malpractice exposure) — requires named clinical owner and hard expiry banner.

### 5.7 NCD Registries & Local Voice Accessibility (`GAP-05`, `GAP-08`)
- **Which real hospital problem does it solve?** Diabetes/hypertension patients dropping out of care between visits and elderly/low-literacy rural patients unable to type forms.
- **Who experiences that problem?** Chronic-care patients, caregivers, CHWs, primary-care doctors, and rural clinics.
- **How is the problem solved today?** Missed follow-up diaries and counter staff manually transcribing verbal histories.
- **What will HospitalOS improve?** De-duplicated chronic-care recall lists tied to `FollowUpReminder`/`PatientReportedOutcome`, plus strictly local/browser-only Hindi & English dictation/navigation drafts requiring human review.
- **How will improvement be measured?** 90-day chronic-care return rate; missed-appointment recovery rate; intake completion time for low-literacy patients.
- **What clinical or privacy risks does it introduce?** Speech-to-text transcription errors causing wrong drug/dose/symptom capture; audio privacy leakage (mitigated by banning cloud STT for PHI without DPDP/DPA contracts).

---

## 6. Business Value & Measurable Hospital Outcomes (Pilot Scorecard — Proposed Targets Only)

> **Honesty Boundary:** Every target below is a **proposed pilot hypothesis**, NOT an achieved result or marketing claim. Each requires a measured pre-pilot baseline.

| Outcome Metric | Measurement Method | Proposed Pilot Target |
| :--- | :--- | :--- |
| Duplicate patient registrations | Monthly `PatientMergeLog` / total registrations ratio | Reduce vs measured baseline |
| Inpatient medication traceability | Doses completing all 10 eMAR steps / total eligible doses | `100%` (after M3 + eMAR) |
| Critical lab acknowledgement SLA | Timestamp delta: `LabResult` critical flag → verified clinician ack | `100%` within hospital-approved SLA |
| Unreconciled billing discrepancies | Daily `CashDrawerShift` variance + `verify:invariants` | `0` unresolved beyond agreed SLA |
| Pharmacy expiry waste | Expired `PharmacyBatch` value / total received GRN value | Track & reduce quarter-over-quarter |
| OPD waiting time | `QueueToken` check-in → `CALLED` timestamp delta | Track & reduce vs baseline |
| Disaster recovery readiness | Live timed snapshot restore + offline audit verify | Pass buyer-approved RTO/RPO |

---

## 7. Dependencies & Sequencing (`M1 → M2 → M3 → M4`)

| Milestone | Scope | Gate to Advance |
| :--- | :--- | :--- |
| **M1 (Current — PR `#17`)** | Documentation truth sync (`5110c77`), `CURRENT_STATE_AUDIT.md`, Coverage Matrix, gated eMAR spec, this roadmap | `5/5` CI GREEN on latest PR `#17` head + owner review + merge commit (`2` branches) |
| **M2 — Clinical Validation** | Practicing doctors, nurses & pharmacists evaluate the `16` workflows and `CH-01`–`CH-17` on synthetic Preview (`himss2-dev` @ `51`) | Signed walkthrough dispositions (accept / remediate / hold) — zero fake sign-offs |
| **M3 — Independent Assurance** | External VAPT scoping/execution, DPDP/CDSCO/MHCA/THOTA counsel review, `RB-05` contact replacement, buyer-funded India infra decision | Written counsel & VAPT findings + prioritized remediation plan |
| **M4 — HospitalOS 3.0 Engineering Decisions** | Decide whether Migration `#53+` (eMAR split into small PRs `A1`–`A6`) or `GAP-02`–`GAP-07` is justified by validated hospital demand *(Migration `#52` is reserved for non-clinical TASK 002 governance, Draft PR `#18`)* | Explicit stakeholder authorization per migration (never bulk-built!) |

---

## 8. Explicit Migration Authorization Gate (Migration `#52` = TASK 002 · `#53+` = Clinical eMAR Gated)

Migrations `#1`–`#51` form the existing HospitalOS baseline (`himss2-dev`). **Migration `#52`** (`20270124000000_task002_platform_owner_governance`) is strictly non-clinical platform governance (Draft PR `#18`, unapplied to live DBs). No agent or engineer may create **Migration `#53+`** (eMAR or any subsequent clinical schema change) until **all** conditions below are explicitly recorded:
1. **Validated User & Problem:** Named hospital/clinician confirms the gap (e.g., eMAR 10-step spec signed off in M3).
2. **Hazard Analysis Updated:** Candidate clinical hazards (e.g., `CH-18`–`CH-22`) registered in `CLINICAL_HAZARD_REGISTER.md` with severity and proposed DB/app mitigations.
3. **Small PR Plan:** Split into independently reviewable increments (e.g., `A1` schema → `A2` constraints/RLS → `A3` service → `A4` UI → `A5` workflow → `A6` PG 18 concurrency/security tests).
4. **Non-Negotiable Safety Artifacts:** `ENABLE + FORCE ROW LEVEL SECURITY`, append-only triggers where required, `rollback-*.sql` drill in CI, `authz-matrix` × `8` roles, OpenAPI 3.1 parity test, `REALITY FIRST` disclosure update, and real PostgreSQL 18 concurrency tests.
5. **Production Isolation:** Zero Neon `production` migrations until ALL external gates (`RB-01`–`RB-10`) and buyer-funded India `ap-south-1` infrastructure are approved.
