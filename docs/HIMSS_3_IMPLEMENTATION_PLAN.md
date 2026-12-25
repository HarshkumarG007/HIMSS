# HospitalOS (HIMSS 3.0 Blueprint) — Incremental Implementation Plan

Small, independently testable vertical slices built directly on `feat/reality-first-transparency` (`578b272`). Each slice carries forward + guarded rollback SQL, least-privilege grants, `authz-matrix` parity (`× 8` roles), `REALITY FIRST` registry updates, and unit tests.

## Vertical Slices

| Slice | Migration | Scope | Status |
| :--- | :---: | :--- | :---: |
| **Slices 1–10** | `#1`–`#43` | Core OPD/IPD/Billing/Queue/MFA/HIC/Pharmacy/LIS/Revenue/Telemed/Ops/On-Prem | **CI-VERIFIED (`4736023`, run `51605182978`, `4/4` GREEN)** |
| **Slices 11–14** | `#44` | ICU flowsheets, immunizations, IDSP surveillance, AES-256-GCM field drafts, DPDP queue, dual-approval break-glass, S3 SigV4, metrics, OpenAPI | **CI-VERIFIED (`29cfd9d`, verified cumulatively in `51826997878` & `51830238260`, `4/4` GREEN)** |
| **Slice 15** | `#45` | Air-gapped Local AI Studio, Patient Journey timeline, Follow-Up Reminders, local ABDM consent ledger, FHIR R4 upgrades, 5-lang nav | **CI-VERIFIED (`578b272`, verified cumulatively in `51826997878` & `51830238260`, `4/4` GREEN)** |
| **Slice 16A** | **`#46`–`#47`** | **M1 & M2 Vertical Slice (Hardened):** Persistent `ClinicalAlert` ack/escalation queue (`idempotencyKey`, `version` CAS, lifecycle trigger), append-only `ClinicalAlertEvent`, `MedicationReconciliation` (`SIGNED` immutability trigger + amendment chain), `PatientReportedOutcome` (`PRO_RED_FLAG` → `ClinicalAlert` + `IntegrationOutboxEvent` `DEMO_NOOP`), Continuity Scorecard, `/continuity` | **CI-VERIFIED (`5fe841b`, run `51826997878`, `4/4` GREEN)** |
| **Slice 16B** | **`#48`–`#49`** | **M3 & M5 Vertical Slice:** Pre-admission integer-paise cost estimator, informational PM-JAY/scheme screener (`EXTERNAL_VERIFICATION_REQUIRED`), `AssistanceApplication` (separate `estimated`/`requested`/`approved`/`disbursed`), generic medicine MRP/freshness finder, `EmergencyTransfer` pre-arrival handoff (around 108/112), bed cleaning turnaround, Proactive Action Board | **CI-VERIFIED (`e94e2da`, run `51828936829`, `4/4` GREEN)** |
| **Slice 17** | **`#50`** | **M4 & Family Access:** Rural clinic / CHW assisted referral workflow, append-only `ClinicalIncident` reporting, patient/caregiver consent-scoped sharing ledger (hashed token, MH excluded), privacy-protected voluntary blood donor registry (HMAC only), and THOTA/NOTTO organ-referral log (zero auto-allocation) | **MERGED (`v0.5.0-tier1-prototype`, `5/5` CI GREEN)** |
| **Tier 1 Hardening** | **`#51`** | **Quality, Branding, Barcode & Redeem RPC:** `RB-10` sync, neutral `HospitalOS — DEMO` Tauri branding + `tauri-rust-verify` CI, `verify_slices6_17_ui.py` E2E (`375/768/1280px` + 5 `/print/*`), zero-dependency `ISO/IEC 16388 Code 39` SVG lab barcode, hardened `resolve_shared_record_grant_by_hash` RPC + `POST /api/public/shared-records/redeem` + `/shared-record` | **MERGED (`v0.5.0-tier1-prototype`, `51852362250` `5/5` GREEN; `himss2-dev` at `51`)** |
| **Tier 2 Hardening** | — | **Integrity, Complete OpenAPI 3.1, Ciphertext Vault & 5-Lang Public Access:** `REALITY FIRST v1.0.10–11`, SHA-256 export integrity headers, OpenAPI 3.1 (`182` routes / `254` ops) + static `docs/openapi.yaml` parity test, persistent AES-256-GCM IndexedDB field draft vault, 5-lang `/book`/`/kiosk`/`/queue`/`/display` (`EN`/`HI`/`MR`/`BN`/`TA`), `README.md` sync | **MERGED (`v0.6.0-tier2-prototype` @ `675acdc`, PR `#15` `51854109609` `5/5` GREEN)** |
| **External Gates** | — | `RB-01`–`RB-10`: `CH-01`–`CH-17` clinician sign-off, VAPT, DPDP/CDSCO/MHCA/THOTA counsel review, `RB-05` contact replacement, India `ap-south-1` infra, live ABDM/DLT/PM-JAY/WhatsApp, EV/Apple code signing | Hard Release Hold |

## Mandatory Per-Slice Acceptance Gate
1. `npx prisma generate` + `npm run typecheck` (`0` errors)
2. `npm run lint` (`0` errors, `0` warnings)
3. `npm test` (incl. `authz-matrix` × `8` roles & dedicated slice tests)
4. `npm run build:webpack`
5. Literal secret scan (`0` real hits)
6. Remote GitHub Actions `4/4` CI green — especially real PostgreSQL 18 `pg-verify` forward/rollback drill & schema drift check before any production transition.
