# PRIVACY NOTICE (UNREVIEWED DRAFT)

> **Status:** `UNREVIEWED DRAFT — REQUIRES QUALIFIED INDIAN LEGAL COUNSEL` · Last reviewed: `2026-12-24`
> **DPDP Phased Commencement Note:** DPDP Rules, 2025 (`G.S.R. 846(E)`, notified 13 Nov 2025; Gazette 14 Nov 2025) are phased: Rules 1, 2, 17–21 immediate; Rule 4 after 1 yr (Nov 2026); Rules 3, 5–16, 22, 23 after 18 months (May 2027).

## Purpose & Synthetic-Only Boundary
HospitalOS — DEMO is strictly for demonstration with **fictional synthetic data**. Calling a host "DEMO" does **not** exempt real personal data under Indian law. Do **not** submit real personal or health data.

## What Technical Data May Be Processed
- Even in demo mode, standard web hosting and security layers may process **IP addresses, session cookies (`HttpOnly`), browser user-agents, audit logs, and account credentials** submitted by testers. Such records can constitute personal data.
- The `DemoAcknowledgement` checkbox stores **zero** persistent cookies or personal data (freshly unchecked per page load).
- Staff language toggle stores `"EN"` or `"HI"` in browser `localStorage` only (`himss-staff-lang`).
- Kiosk device pairing token is stored in `sessionStorage` only.
- Service worker (`public/sw.js`) caches UI shell assets only — zero `/api/` or clinical PHI caching.

## Processors & Hosting
Evaluation deployments use Vercel and Neon Free-tier infrastructure (see `THIRD_PARTY_SERVICES.md`). **India `ap-south-1` residency is NOT guaranteed** on evaluation instances.

## Retention & Grievance Contact (Launch Blocker RB-05)
- No formal production retention/erasure SLA is established yet.
- Grievance contact placeholder: `configure-before-public-launch@example.invalid` (must be replaced with a monitored contact prior to public launch).
