# RELEASE READINESS & BLOCKERS (UNREVIEWED DRAFT)

> **Status:** **`FAIL / HARD RELEASE HOLD`** · Last reviewed: `2026-12-26` · Canonical UI: `/transparency` · Registry: `REALITY FIRST v1.0.8`

Passing automated CI establishes **engineering verification only**—never clinical safety, legal compliance, or production approval.

| ID | Category | Requirement | Status |
|---|---|---|---|
| `RB-01` | Clinical Safety | Practicing-clinician validation & sign-off for CH-01–CH-17 | `PENDING_EXTERNAL` |
| `RB-02` | Security | Independent signed VAPT report & Critical/High remediation | `PENDING_EXTERNAL` |
| `RB-03` | Regulatory | CDSCO MDSW (July 2026) intended-use classification review | `PENDING_COUNSEL` |
| `RB-04` | Privacy | DPDP Rules 2025 (May 2027) & MHCA 2017 counsel review + MSA/DPA/EULA | `PENDING_COUNSEL` |
| `RB-05` | Contact | **Replace `configure-before-public-launch@example.invalid`** with monitored mailbox | **`BLOCKED`** |
| `RB-06` | Infrastructure | Buyer-funded India `ap-south-1` PG 18, snapshot DR drill & 180-day SIEM | `PENDING_EXTERNAL` |
| `RB-07` | Integrations | TRAI-DLT SMS, Meta WhatsApp, email, payments, GSTIN/HSN, video, ABDM cert | `PENDING_EXTERNAL` |
| `RB-08` | Branding | Final product name trademark clearance (remove legacy `HIMSS` refs) | `PENDING_COUNSEL` |
| `RB-09` | Distribution | Windows Authenticode & Apple notarization signing | `PENDING_EXTERNAL` |
| `RB-10` | Database & Ops | Production migration transition (`#17`–`#50` after gates), operator SOP training & IR playbook (`himss2-dev` verified at `50`; `production` untouched at `16`) | `PENDING_ENGINEERING` |
