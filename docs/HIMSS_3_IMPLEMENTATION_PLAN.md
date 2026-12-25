# HospitalOS (HIMSS 3.0 Blueprint) — Incremental Implementation Plan

Small, independently testable vertical slices built directly on `feat/reality-first-transparency` (`578b272`). Each slice carries forward + guarded rollback SQL, least-privilege grants, `authz-matrix` parity (`× 8` roles), `REALITY FIRST` registry updates, and unit tests.

## Vertical Slices

| Slice | Migration | Scope | Status |
| :--- | :---: | :--- | :---: |
| **Slices 1–10** | `#1`–`#43` | Core OPD/IPD/Billing/Queue/MFA/HIC/Pharmacy/LIS/Revenue/Telemed/Ops/On-Prem | Implemented (`#43` CI & `himss2-dev` verified) |
| **Slices 11–14** | `#44` | ICU flowsheets, immunizations, IDSP surveillance, AES-256-GCM field drafts, DPDP queue, dual-approval break-glass, S3 SigV4, metrics, OpenAPI | Committed `29cfd9d` (local PASS; awaiting PG 18 CI) |
| **Slice 15** | `#45` | Air-gapped Local AI Studio, Patient Journey timeline, Follow-Up Reminders, local ABDM consent ledger, FHIR R4 upgrades, 5-lang `30/30` nav | Committed `578b272` (local PASS; awaiting PG 18 CI) |
| **Slice 16A** | **`#46`** | **M1 & M2 Vertical Slice:** Persistent `ClinicalAlert` ack/escalation queue, `MedicationReconciliation` sign-off, `PatientReportedOutcome` post-discharge check-in (auto-raises `CRITICAL` alert on red flags), **"Patient Never Gets Lost"** Continuity Scorecard, `/continuity` workspace | **In Progress (this milestone)** |
| **Slice 16B** | `#47` | **M3 & M5 Vertical Slice:** Pre-admission integer-paise cost estimator, informational PM-JAY/scheme screener, `AssistanceApplication` social-worker queue, generic medicine MRP finder (never auto-substitutes), `EmergencyTransfer` pre-arrival handoff (108/112 coordination), bed cleaning turnaround, Proactive Action Board | Planned |
| **Slice 17** | `#48` | **M4 & Family Access:** Rural clinic / CHW assisted referral workflow, `ClinicalIncident` reporting, patient/caregiver consent-scoped sharing ledger, voluntary blood donor registry & THOTA/NOTTO organ-referral log | Planned |
| **External Gates** | — | `RB-01`–`RB-10`: real PG 18 CI verification, `CH-01`–`CH-17` clinician sign-off, VAPT, DPDP/CDSCO/MHCA/THOTA counsel review, `RB-05` contact replacement, India `ap-south-1` infra, live ABDM/DLT/PM-JAY/WhatsApp, EV/Apple code signing | Hard Release Hold |

## Mandatory Per-Slice Acceptance Gate
1. `npx prisma generate` + `npm run typecheck` (`0` errors)
2. `npm run lint` (`0` errors, `0` warnings)
3. `npm test` (incl. `authz-matrix` × `8` roles & dedicated slice tests)
4. `npm run build:webpack`
5. Literal secret scan (`0` real hits)
6. Remote GitHub Actions `4/4` CI green — especially real PostgreSQL 18 `pg-verify` forward/rollback drill & schema drift check before any production transition.
