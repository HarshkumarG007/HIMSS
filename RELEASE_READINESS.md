# RELEASE READINESS & BLOCKERS (UNREVIEWED DRAFT)

> **Status:** **`FAIL / HARD RELEASE HOLD`** · Last reviewed: `2026-12-26` · Authoritative snapshot: `main` @ **`f8a38c1`** (`v0.8.1-owner-cli-and-approval-ui`; `release/production` frozen @ `06c03ca`) · Canonical UI: `/transparency` · Registry: `REALITY FIRST v1.0.11`

Passing automated CI (`5/5` jobs in `CI #108` / `51922002174`: `verify`, `pg-verify`, `browser-verify`, `onprem-docker-verify`, `tauri-rust-verify` · `83/83` Vitest / `361/361` tests · `35/35` real PG 18 suites: `33/33` / `134/134` + `2/2` / `8/8`) establishes **engineering verification only** — never clinical safety, legal compliance, or production approval.

**Current Milestone Posture:** TASK 002.1 non-clinical governance (`PR #18`, Migration `#52`), M3 zero-migration foundations (`PR #19`), owner-only `GAP-01`–`GAP-08` synthetic pitch showcase (`PR #20`), and safe owner provisioning CLI + dual-approval UI forms (`PR #21`) are merged to `main` @ `f8a38c1`. Isolated `himss2-dev` is at Migration `#52` with `hims_platform` (`NOBYPASSRLS`) and `17/17` feature flags `false`. Clinical **Migration `#53+`** ([eMAR Candidate Spec](docs/clinical/EMAR_CANDIDATE_SPEC_PRE_M53.md)) remains **gated and NOT authorized** until **M2** (Gate 6 + security/legal evidence) and **M3** (clinician-approved specification).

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
| `RB-10` | Database & Ops | Production migration transition (`#17`–`#52` after gates + `hims_platform` role), operator SOP training & IR playbook (`himss2-dev` verified at **`52`**; `production` untouched at **`16`**) | `PENDING_ENGINEERING` |
