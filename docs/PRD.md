# Product Requirements Document (PRD) — Hospital Information Management System (HIMS)

> **Historical MVP Baseline Banner (`2026-12-26`):** This document preserves the **original December 2026 MVP scope** (which deferred `NURSE`, `LAB`, and `PHARMACY` roles and external integrations). It does **not** describe the current repository state. For the authoritative snapshot (**`main` @ `5110c77` / `v0.6.0-tier2-prototype`** — `98` models, `51` migrations, `96` `FORCE RLS` tables, `40` services, `183` `route.ts` / `259` handlers × `8` roles, `REALITY FIRST v1.0.11`, Option D feature freeze active), read [README.md](../README.md), [KNOWN_LIMITATIONS.md](../KNOWN_LIMITATIONS.md), [RELEASE_READINESS.md](../RELEASE_READINESS.md), [HIMSS_3_AUDIT.md](HIMSS_3_AUDIT.md), and [CLINICAL_WORKFLOW_COVERAGE_MATRIX.md](clinical/CLINICAL_WORKFLOW_COVERAGE_MATRIX.md).

## 1. Project Overview
- **Product Name:** HIMSS Portal (Hospital Information & Management System)
- **Author:** Harsh Kumar Gupta ([HARSH-LAB](https://harsh-lab-one.vercel.app/) | [GitHub](https://github.com/HarshkumarG007/HIMSS))
- **Project Type:** Production-Grade Full-Stack Clinical Operations Platform
- **Release Date:** 15 December 2026
- **Disclaimer:** This deployed showcase uses **synthetic demo data only** and **must not** be used for real patient records or clinical decisions.

## 2. Problem Statement
Hospitals depend on tightly connected operational workflows spanning registration, OPD scheduling, clinical consultations, inpatient admissions, bed allocation, billing, and discharge. Disconnected systems cause duplicate registrations, doctor double-bookings, conflicting bed assignments, billing calculation errors, and premature discharges with unsettled dues. HIMSS Portal centralizes these operations into a single database-backed platform with enforced backend business rules.

## 3. Project Objectives
1. Deliver a complete, connected, persistent end-to-end patient journey across OPD and IPD operations.
2. Enforce role-based access control (RBAC) and clinical data redaction on both frontend navigation and backend APIs.
3. Guarantee data integrity for UHID generation, slot conflict prevention, bed allocation, financial calculations, and discharge gating.
4. Deploy a publicly reachable application backed by serverless PostgreSQL with reproducible migrations and synthetic demo accounts.

## 4. User Roles
| Role | Status in MVP | Primary Responsibilities |
| :--- | :--- | :--- |
| **Admin** | Mandatory (Active) | Manage users & account statuses, manage doctors/wards/beds, view all records & reports, perform audited discharge dues overrides, inspect audit logs. |
| **Reception** | Mandatory (Active) | Register/update patients, book/manage appointments, admit patients & allocate available beds, create itemized bills, record payments, execute standard zero-dues discharges. |
| **Doctor** | Included in MVP (Active) | View assigned appointments, open consultations, record symptoms, diagnosis, clinical notes, advice, and prescription items, mark consultations completed, view inpatients. |
| **Nurse / Billing / Lab** | Deferred (Post-MVP unless time remains) | Specialized ward nursing, dedicated billing desk, and lab test ordering/reporting; core billing and admission flows are handled by Reception/Admin in the MVP. |

## 5. Core End-to-End Patient Journey (MVP Acceptance Path)
1. **Patient Registration:** Reception/Admin creates a patient -> unique UHID (`HIMS-YYYY-NNNNN`) is auto-generated -> patient is searchable and profile opens.
2. **Appointment Booking:** Reception/Admin books an appointment with a Doctor, Department, Date/Time slot, and Reason -> conflict guard prevents double-booking the same Doctor and active slot.
3. **Consultation:** Doctor opens the assigned appointment -> records symptoms, diagnosis, notes, advice, and prescription items -> saves consultation -> appointment transitions to `COMPLETED`.
4. **IPD Admission:** Reception/Admin admits the patient with attending doctor, department, admission timestamp, and reason -> active admission created (`ADMITTED`).
5. **Bed Allocation:** Reception/Admin allocates an `AVAILABLE` bed -> DB transaction locks bed -> bed status becomes `OCCUPIED` and cannot be allocated to another admission.
6. **Billing & Payments:** Reception/Admin creates an itemized bill (room/bed + consultation/procedure/lab/pharmacy/other) -> subtotal, discount, tax, grand total, paid, and balance update accurately in paise -> partial or full payments recorded.
7. **Discharge Validation:** Attempt to discharge while `balancePaise > 0` is blocked by backend (`409 Conflict`), unless an authorized **Admin** explicitly invokes an audited override with a mandatory reason.
8. **Discharge Completion & Bed Release:** Once balance is settled (`0`) or Admin override is audited, backend transaction records `Discharge`, sets `Admission.status = DISCHARGED`, and sets `Bed.status = AVAILABLE`. All history remains visible on the Patient Profile.

## 6. Functional Requirements
- **FR-1 Authentication & Users:** Secure login/logout (`HttpOnly` cookie session), `bcryptjs` password hashing, protected routes/APIs, user creation, role assignment, active/inactive toggle.
- **FR-2 Patients:** Create, view, search (by UHID, name, phone), update; auto-generated unique UHID; duplicate detection; unified Patient Profile showing appointments, consultations, admissions, bills, payments, and discharges.
- **FR-3 Appointments & OPD:** Create, list, filter by status/date/doctor, status updates (`BOOKED`, `CONFIRMED`, `CHECKED_IN`, `COMPLETED`, `CANCELLED`), duplicate active slot prevention, valid date checks.
- **FR-4 Doctors & Consultations:** Create/manage doctor profiles (department, speciality, contact, availability, consultation fee, active flag); view doctor's assigned appointments; save consultation + prescription items; auto-complete appointment.
- **FR-5 IPD Admissions & Beds:** Ward/room/bed CRUD and status management (`AVAILABLE`, `OCCUPIED`, `CLEANING`, `MAINTENANCE`); transaction-safe admission + bed assignment; active inpatients list & admission history.
- **FR-6 Billing & Payments:** Itemized bill creation linked to patient/admission; add/edit/remove bill items; configurable discount & tax rate; record payments (`CASH`, `CARD`, `UPI`, `BANK_TRANSFER`, `INSURANCE`); track `UNPAID`, `PARTIALLY_PAID`, `PAID`.
- **FR-7 Discharge:** Capture discharge date/time, final diagnosis, summary, advice, follow-up; show final bill & balance; block unpaid discharge (or audited Admin override); atomic admission close + bed release.
- **FR-8 Dashboard & Reports:** Real-time DB summary cards (Total Patients, Today's Appointments, Occupied Beds, Available Beds, Active Admissions, Pending Dues) + searchable/status-filterable operational reports.

## 7. Non-Functional Requirements
- **Security:** Server-side RBAC on every endpoint; Zod input validation on client & server; no leaked stack traces, hashes, or secrets; `.env.example` without real secrets.
- **Data Integrity:** PostgreSQL foreign keys, partial unique indexes, atomic transactions, integer paise monetary calculations.
- **Usability & Responsiveness:** Clean clinical UI usable on desktop (`>=1280px`), tablet (`768px–1024px`), and mobile (`375px+`); loading, empty, validation, and confirmation states.
- **Reliability & Maintainability:** Modular service layer, automated tests (unit, integration, RBAC, E2E workflow), and reproducible DB migrations + seed script.

## 8. MVP Scope Boundaries & Assumptions
- **In Scope:** Mandatory modules A–H, Admin/Reception/Doctor roles, synthetic demo data, cloud deployment, API docs, walkthrough.
- **Out of Scope (Deferred):** Real payment gateways, insurance claims EDI, HL7/FHIR integration, pharmacy stock inventory, lab analyzer integration, SMS/email notifications.
- **Assumptions:** Single-facility hospital architecture; currency is INR (`₹`) stored in integer paise (`100 paise = ₹1`); default healthcare tax rate is `5%` (`DEFAULT_TAX_RATE_BPS=500`, configurable per bill); admission auto-creates its primary bill cleanly.
