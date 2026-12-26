# RELEASE READINESS & BLOCKERS (UNREVIEWED DRAFT)

> **Status:** **`FAIL / HARD RELEASE HOLD`** · Last reviewed: `2026-12-26` · Authoritative snapshot: `main` @ **`5110c77`** (`v0.6.0-tier2-prototype`; `release/production` frozen @ `06c03ca`) · Canonical UI: `/transparency` · Registry: `REALITY FIRST v1.0.11`

Passing automated CI (`5/5` jobs: `verify`, `pg-verify`, `browser-verify`, `onprem-docker-verify`, `tauri-rust-verify` · `77/77` Vitest / `336/336` tests · `34/34` real PG 18 suites / `140/140` tests) establishes **engineering verification only** — never clinical safety, legal compliance, or production approval.

**Current Milestone Posture:** **M1** (Documentation truth synchronization + [Clinical Workflow Coverage Matrix](docs/clinical/CLINICAL_WORKFLOW_COVERAGE_MATRIX.md)) + **Option D Feature Freeze** active. Migration `#52` is reserved for non-clinical TASK 002 platform governance (`20270124000000_task002_platform_owner_governance`, Draft PR `#18`, unapplied to live DBs). Clinical **Migration `#53+`** ([eMAR Candidate Spec](docs/clinical/EMAR_CANDIDATE_SPEC_PRE_M53.md)) is **gated and NOT authorized** until **M2** (Gate 6 + security/legal evidence) and **M3** (clinician-approved specification).

| ID | Category | Requirement | Status |
|---|---|---|---|
| `RB-01` | Clinical Safety | Practicing-clinician validation & sign-off for `CH-01`–`CH-17` (all `UNVALIDATED`) | `PENDING_EXTERNAL` |
| `RB-02` | Security | Independent signed VAPT report & Critical/High remediation | `PENDING_EXTERNAL` |
| `RB-03` | Regulatory | CDSCO MDSW (July 2026) intended-use classification review | `PENDING_COUNSEL` |
| `RB-04` | Privacy | DPDP Rules 2025 (May 2027), MHCA 2017 & THOTA 1994 counsel review + MSA/DPA/EULA | `PENDING_COUNSEL` |
| `RB-05` | Contact | **Replace `configure-before-public-launch@example.invalid`** with monitored mailbox | **`BLOCKED`** |
| `RB-06` | Infrastructure | Buyer-funded India `ap-south-1` PG 18, snapshot DR drill & 180-day SIEM | `PENDING_EXTERNAL` |
| `RB-07` | Integrations | TRAI-DLT SMS, Meta WhatsApp, email, payments, GSTIN/HSN, video, PM-JAY & ABDM cert | `PENDING_EXTERNAL` |
| `RB-08` | Branding | Final product name trademark clearance (remove legacy internal `himss` refs) | `PENDING_COUNSEL` |
| `RB-09` | Distribution | Windows Authenticode & Apple notarization signing | `PENDING_EXTERNAL` |
| `RB-10` | Database & Ops | Production migration transition (`#17`–`#51` after gates), operator SOP training & IR playbook (`himss2-dev` verified at **`51`**; `production` untouched at **`16`**) | `PENDING_ENGINEERING` |
