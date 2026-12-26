# HospitalOS — DEMO · Stakeholder & Investor Pitch Kit

> **Evidence Snapshot:** `main` @ `98285f9` (after `v0.8.1-owner-cli-and-approval-ui` @ `f8a38c1`) · `5/5` GitHub Actions verify jobs GREEN ([Run `51933611837`](https://github.com/HarshkumarG007/HIMSS/actions/runs/51933611837))  
> **Honesty Boundary (`REALITY FIRST v1.0.11`):** Every metric below is source-verified against Git and CI. **Clinical validation:** `UNVALIDATED` (`CH-01`–`CH-22` open). **Production verdict:** **`FAIL / HARD RELEASE HOLD`** (`RB-01`–`RB-10` open). **Total cloud spend to date:** **₹0** (strict free-tier prototype policy).  
> **Neutral Branding Note:** `HospitalOS — DEMO` is an independent prototype — **not affiliated with, endorsed by, or certified by HIMSS®** or any accreditation body.

---

## 1. One-Page Executive Summary

### The Problem
Hospitals, clinics, and rural health centers lose money, safety, and patient trust across disconnected software screens:
- **Preventable errors:** Wrong-patient/wrong-dose incidents, missed allergy checks, silent omissions, and unacknowledged critical lab results.
- **Revenue & operational leakage:** Duplicate patient records, double-booked slots, colliding inpatient bed allocations, float-rounding billing drift, and unbilled discharges.
- **Zero trust in "demo-grade" HMS vendors:** Most prototypes hide missing integrations, fake AI accuracy, or weaken security to look finished.

### What HospitalOS Actually Built (At ₹0 Spend)
An **audit-grade, multi-tenant Hospital Operating System prototype** centered on **database-enforced correctness**, **zero-trust role isolation**, and **radical honesty (`REALITY FIRST`)**:
- **`106` Prisma models · `91` enums · `52` migrations** (`himss2-dev`; `production` safely untouched at `16`).
- **`102` `ENABLE+FORCE RLS` tables · `173` `CHECK` constraints · `51` pinned DB functions · `32` triggers.**
- **`200` API route files (`271` HTTP handlers) · `41` domain services · `59` pages** spanning OPD, IPD, Billing (integer paise + idempotency), Discharge Gate, Pharmacy, Lab (Code 39 barcode), HIC/Mental Health (`MHCA`-segregated), FHIR R4, Local AI Studio (air-gapped Ollama only), 5-language public booking (`EN`/`HI`/`MR`/`BN`/`TA`), and offline ciphertext-only field draft vault.
- **Three-Layer Security Architecture:** Isolated **`PLATFORM_OWNER` control plane** (`hims_platform` DB role, **zero patient-chart access**, `17/17` feature flags deny-by-default) · **Hospital `ADMIN`** (`hims_app`, org/facility RLS) · **Least-Privilege Staff (`8` roles**, `PRIVACY_OFFICER` blocked from clinical charts).
- **Automated Proof:** **`83/83` Vitest (`361/361` tests)** · **`35` real PostgreSQL 18 suites** · **Playwright E2E + responsive (`375`/`768`/`1280`) + WCAG** · **Non-root Docker smoke** · **Tauri thin-client Rust tests (`cargo test --locked`)**.

### What Funding Unlocks (Not More Speculative Code)
We **stopped expanding clinical risk surface** at `main` @ `98285f9`. Every pending/blocked module (`GAP-01`–`GAP-08`) is demonstrated cleanly inside a **strictly `PLATFORM_OWNER`-only synthetic sandbox (`/platform-admin/showcase`)** with zero DB writes and zero PHI. Seed/pilot funding moves HospitalOS from **Engineering-Verified** to **Hospital-Deployable**:
1. **Practicing-clinician validation (`RB-01`):** Doctors, nurses & pharmacists signing off `CH-01`–`CH-17` and the 10-step eMAR spec (`Migration #53+`).
2. **Independent VAPT & India legal counsel (`RB-02`–`RB-05`, `RB-08`):** External pen-test, CDSCO MDSW classification, DPDP/MHCA/THOTA review, trademark clearance & monitored contact mailbox.
3. **India-region production infra & certified integrations (`RB-06`, `RB-07`, `RB-09`, `RB-10`):** Standard PG 18 in `ap-south-1` (Mumbai), 180-day WORM/SIEM, DR drill, TRAI-DLT SMS / WhatsApp, Razorpay/GSTIN, TURN/SFU telemedicine, NHA ABDM / PM-JAY certification, and signed installers.

---

## 2. 10-Slide Pitch Deck Outline

| Slide | Title | Key Points (Evidence-Backed Only) | Visual / Live Proof |
| :---: | --- | --- | --- |
| **1** | **HospitalOS — DEMO** | Zero-trust, transaction-safe Hospital Operating System built at ₹0 incremental spend; *Radical Transparency (`REALITY FIRST`)* | Title + `HospitalOS — DEMO` ribbon |
| **2** | **Why Hospital Software Fails** | Duplicate UHIDs, double-booked beds, float billing drift, unacknowledged critical labs, opaque vendor claims | 3-column failure diagram |
| **3** | **Database-First Core Spine** | Registration → OPD → Queue → Consult → IPD (`NOWAIT` bed lock) → Integer-paise Billing (`Idempotency-Key`) → Dues-gated Discharge | Live `/patients/[id]` + `/admissions` |
| **4** | **Zero-Trust Security Moat** | `102` `FORCE RLS` tables, `hims_app` vs `hims_platform` vs `hims_audit_reader`, SHA-256 hash-chained `AuditLog` + `Ed25519` export, `MHCA` note isolation | Live `/api/patients` → **`401`** proof |
| **5** | **Radical Transparency (`REALITY FIRST`)** | Every warning, unvalidated hazard (`CH-01`–`CH-22`), external stub (`DEMO_NOOP`), and release blocker (`RB-01`–`RB-10`) is published inside the app | Live `/transparency` + `/known-limitations` |
| **6** | **India-Ready Foundation** | `IST`, `INR` integer paise, 5-language public booking/kiosk (`EN`/`HI`/`MR`/`BN`/`TA`), offline ciphertext-only IndexedDB vault, Tauri thin client | `/book` + `/field-drafts` |
| **7** | **Owner-Only Future Sandbox (`GAP-01`–`08`)** | Interactive deterministic engines for eMAR, LIS HL7 parser, Pharmacy H1/X, ED Surge, NCD Registries, Zero-PHI Resource Exchange, SOP Library & `DEMO_NOOP` contracts | Live `/platform-admin/showcase` |
| **8** | **Engineering Proof (Reproducible)** | `5/5` CI green (`83/83` Vitest / `361` tests, `35` PG 18 suites, Playwright, Docker, Rust), OpenAPI 3.1 (`199` paths), `276` role-matrix pairs | GitHub Actions Run `51933611837` |
| **9** | **Milestone Path to Pilot (`M4`–`M6`)** | `M4` Clinician validation (`CH-01`–`CH-22`) → `M5` VAPT + India counsel + certs → `M6` Mumbai `ap-south-1` pilot w/ 1 partner hospital | Clean 3-stage timeline |
| **10** | **The Ask & Pilot Outcomes** | Fund **1st clinical pilot + external assurance** (measured baselines: duplicate rate, eMAR 10-step traceability, critical lab SLA, expiry waste, OPD wait time) | Contact *(replace placeholder before public launch)* |

---

## 3. 5-Minute Live Demo Script (Pre-Tested on Preview)

**Pre-demo setup (2 min before meeting):**
- Open `https://himss-portal-git-main-harsh-kumar-g.vercel.app/platform-admin` and sign in with your `PLATFORM_OWNER` email, password, and 6-digit TOTP code.
- *(Optional: pre-open `/transparency` in a second tab.)*

| Time | Screen / Action | Exact Talking Point |
| :---: | --- | --- |
| **0:00–0:45** | `/platform-admin` | *"This is our isolated owner control plane — separate DB role (`hims_platform`), separate cookie, `17/17` innovation flags locked OFF by default. Notice it says `Clinical Data Access: DENIED BY ARCHITECTURE`."* |
| **0:45–1:15** | Open `/api/patients` in a new tab | *"Even as the platform founder, I get `401 Unauthorized`. Platform governance and patient clinical charts are strictly separated at both code and PostgreSQL role layers."* |
| **1:15–2:30** | Click **Pitch Showcase (GAP-01..08)** → **`GAP-01: emar`** | Click **Valid Dual-Witness** (`allowed: true`) → **Wrong Patient (CH-19)** (`false`) → **Same Nurse Witness (CH-20)** (`false`) → **Offline Write** (`false`). *"Zero fake database writes — every safeguard is executable today, while Migration `#53+` stays locked until clinicians sign off."* |
| **2:30–3:30** | **`GAP-02: lis`** & **`GAP-03: pharmacy`** | Click **SLA: 35m (Tier 3 HoD)** and **Block: Single Schedule X Sign**. *"Real HL7 v2 ORU^R01 parsing, tiered escalation, recall-locked batch transfers, and dual-sign narcotic register rules."* |
| **3:30–4:20** | **`GAP-06: resource-exchange`** & **`GAP-08: integrations`** | Click **Test Stale Feed Guard (45m)** and **Reject Tampered Signature** (`REJECTED_BAD_SIGNATURE`). *"Partner bed feeds flag stale data instead of risking golden-hour redirects; payment webhooks validate real HMAC-SHA256 signatures — with zero live vendor spend."* |
| **4:20–5:00** | `/transparency` (`REALITY FIRST`) | *"No competitor shows you their release blockers inside the product. Every open clinical, VAPT, legal, and India-hosting gate is tracked openly — so funding buys real validation and hospital deployment, not hype."* |

---

## 4. Tough Stakeholder & Investor FAQ

1. **"Is this clinically validated or certified for live patients?"**  
   **No.** All automated checks (`5/5` CI, `361` tests, `35` PG 18 suites) prove engineering integrity only. `CH-01`–`CH-22` remain `UNVALIDATED` and production verdict is `FAIL / HARD RELEASE HOLD` until practicing clinicians, VAPT, and legal counsel sign off.
2. **"Are ABDM, PM-JAY, SMS/WhatsApp, or payment gateways live?"**  
   **No.** They are intentionally `DEMO_NOOP` behind executable adapter contracts (`GAP-08`) with zero fake certifications or outbound calls. They turn on once KYC, TRAI-DLT, and NHA sandbox/prod credentials are funded.
3. **"Can the founder or a platform admin read hospital patient records?"**  
   **No — by architecture.** `PLATFORM_OWNER` authenticates through `hims_platform` (6 non-clinical `Platform*` tables, `42501 permission denied` on `"Patient"`), and even hospital `PRIVACY_OFFICER` holds zero standing clinical-chart access.
4. **"Where is the database hosted? What about DPDP data residency?"**  
   The free demo runs on Neon `aws-us-east-1` with **synthetic data only** (Neon has no India region). Real Indian PHI deployment requires buyer-funded PostgreSQL 18 in India (`ap-south-1` / Mumbai) or hospital on-prem (`deploy/onprem/Dockerfile.onprem`).
5. **"How much did infrastructure cost to build this?"**  
   **₹0 incremental cloud spend** — demonstrating strict capital discipline while still reaching `106` models, `102` `FORCE RLS` tables, `5/5` CI, and a non-root on-prem Docker image.
6. **"Are the `GAP-01`–`08` modules in production?"**  
   **No.** They run strictly as pure, in-memory synthetic sandboxes inside `/platform-admin/showcase` (`PLATFORM_OWNER` only; `401` for hospital staff/public, `403` for `PLATFORM_SECURITY_APPROVER`). Clinical migrations (`#53+`) require explicit clinician sign-off first.
