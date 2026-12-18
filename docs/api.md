# REST API Specification (`api.md`)

Base Path: `/api` | Auth: `hims_session` (`HttpOnly` cookie) | Format: JSON (`{ data }` / `{ error: { code, message, details? } }`)

## 1. Health & Auth
| Method | Endpoint | Access | Request / Notes |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Public | Verifies app + PostgreSQL connectivity (`{ data: { status: "ok", db: "connected" } }`). |
| `POST` | `/api/auth/login` | Public | `{ email, password }` -> sets `hims_session` cookie, returns sanitized user profile. |
| `POST` | `/api/auth/logout` | Authenticated | Clears `hims_session` cookie. |
| `GET` | `/api/auth/me` | Authenticated | Returns current user `{ id, name, email, role, active, doctorId? }`. |

## 2. Users (Admin Only)
| Method | Endpoint | Access | Notes |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/users` | `ADMIN` | List users (no `passwordHash`). |
| `POST` | `/api/users` | `ADMIN` | Create user (`name, email, password, role, active`). |
| `PATCH` | `/api/users/[id]` | `ADMIN` | Update `name`, `role`, `active`, or reset password; logs `AuditLog`. |

## 3. Patients
| Method | Endpoint | Access | Notes |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/patients` | `ADMIN, RECEPTION, DOCTOR` | Query: `q` (UHID/name/phone), `page`, `limit`. |
| `POST` | `/api/patients` | `ADMIN, RECEPTION` | Auto-generates unique `uhid`; rejects duplicate `(fullName, phone)` (`409`). |
| `GET` | `/api/patients/[id]` | `ADMIN, RECEPTION, DOCTOR` | Returns full profile + history; clinical consultation notes/prescriptions are redacted (`{ redacted: true }`) for `RECEPTION`. |
| `PATCH` | `/api/patients/[id]` | `ADMIN, RECEPTION` | Update patient demographic & emergency contact fields. |

## 4. Doctors & Consultations
| Method | Endpoint | Access | Notes |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/doctors` | `ADMIN, RECEPTION, DOCTOR` | Query: `department`, `active`. |
| `POST` | `/api/doctors` | `ADMIN` | Create doctor profile (optionally linked to `userId`). |
| `PATCH` | `/api/doctors/[id]` | `ADMIN` | Update profile, fee, availability, `active`. |
| `GET` | `/api/consultations` | `ADMIN, DOCTOR` | List consultations (Doctor scoped to own unless Admin). |
| `POST` | `/api/consultations` | `ADMIN, DOCTOR` | `{ appointmentId, symptoms, diagnosis, notes, advice, prescriptions[] }`. Doctor must match `appointment.doctorId`. Atomically marks appointment `COMPLETED` and locks consultation against further edits (`409 CONSULTATION_LOCKED`). |

## 5. Appointments
| Method | Endpoint | Access | Notes |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/appointments` | `ADMIN, RECEPTION, DOCTOR` | Query: `status`, `doctorId`, `patientId`, `date`. Doctor sees assigned appointments. |
| `POST` | `/api/appointments` | `ADMIN, RECEPTION` | Validates future/valid slot; `409` on duplicate active `(doctorId, scheduledAt)`. |
| `GET` | `/api/appointments/[id]` | `ADMIN, RECEPTION, DOCTOR` | Full appointment detail + linked consultation if present. |
| `PATCH` | `/api/appointments/[id]/status` | `ADMIN, RECEPTION, DOCTOR` | Valid status transitions (`BOOKED -> CONFIRMED -> CHECKED_IN -> COMPLETED` or `CANCELLED`). |

## 6. Wards, Beds & IPD Admissions
| Method | Endpoint | Access | Notes |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/wards` | `ADMIN, RECEPTION, DOCTOR` | List wards with nested beds and status counts. |
| `POST` | `/api/wards` | `ADMIN` | Create ward. |
| `POST` | `/api/beds` | `ADMIN` | Create bed in ward (`AVAILABLE` default). |
| `PATCH` | `/api/beds/[id]` | `ADMIN` | Update status (`AVAILABLE`, `CLEANING`, `MAINTENANCE`) with audit log; **blocks** manual override of `OCCUPIED` bed (`409`). |
| `GET` | `/api/admissions` | `ADMIN, RECEPTION, DOCTOR` | Query: `status` (`ADMITTED | DISCHARGED`), `q`. |
| `POST` | `/api/admissions` | `ADMIN, RECEPTION` | Transactionally allocates `AVAILABLE` bed (`-> OCCUPIED`), creates `ADMITTED` record, and auto-creates its initial `Bill` (`409` if bed occupied/unavailable or patient already admitted). |
| `GET` | `/api/admissions/[id]` | `ADMIN, RECEPTION, DOCTOR` | Admission details, bed, patient, bill, discharge info. |

## 7. Billing & Payments
| Method | Endpoint | Access | Notes |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/bills` | `ADMIN, RECEPTION` | Query: `paymentStatus`, `q` (billNumber / UHID / name). |
| `POST` | `/api/bills` | `ADMIN, RECEPTION` | Create bill for `patientId` + optional `admissionId`, with initial items / discount / taxRateBps. |
| `GET` | `/api/bills/[id]` | `ADMIN, RECEPTION` | Bill + `items[]` + `payments[]`. |
| `POST` | `/api/bills/[id]/items` | `ADMIN, RECEPTION` | Add itemized charge (`CONSULTATION | ROOM_BED | PROCEDURE | LABORATORY | PHARMACY | OTHER`); recalculates totals. |
| `PATCH` | `/api/bills/[id]/items/[itemId]` | `ADMIN, RECEPTION` | Edit item quantity/unitPrice/description/category; recalculates totals (`422` if new total < already paid). |
| `DELETE` | `/api/bills/[id]/items/[itemId]` | `ADMIN, RECEPTION` | Remove item (`422` if new total < already paid). |
| `PATCH` | `/api/bills/[id]` | `ADMIN, RECEPTION` | Update `discountPaise` or `taxRateBps`; recalculates totals. |
| `POST` | `/api/bills/[id]/payments` | `ADMIN, RECEPTION` | `{ amountPaise, mode, reference?, paidAt? }`; requires `reference` for non-`CASH` modes, validates `0 < amountPaise <= balancePaise` (`422`), recalculates `amountPaidPaise`, `balancePaise`, `paymentStatus`. |

## 8. Discharge, Dashboard & Reports
| Method | Endpoint | Access | Notes |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/discharges` | `ADMIN, RECEPTION` | List completed discharges with search/filter. |
| `POST` | `/api/discharges` | `ADMIN, RECEPTION` | `{ admissionId, dischargeAt, diagnosis, summary, advice, followUp?, allowPendingDuesOverride?, overrideReason? }`. Blocks (`409`) if `balancePaise > 0` unless `ADMIN` supplies `allowPendingDuesOverride: true` + `overrideReason`. Releases bed (`AVAILABLE`) & sets admission (`DISCHARGED`). |
| `GET` | `/api/dashboard` | `ADMIN, RECEPTION, DOCTOR` | Live DB summary cards + recent appointments/inpatients/pending bills. |
| `GET` | `/api/reports/overview` | `ADMIN, RECEPTION` | Searchable & status-filterable admissions/billing report. |
| `GET` | `/api/audit-logs` | `ADMIN` | View audited overrides and user management actions. |
| `GET` | `/api/audit-logs/export` | `ADMIN` | Generate tamper-evident canonical JSONL + SHA-256 hash-chained `AuditLog` export snapshot (signed when server key is set, else unsigned runtime snapshot) and log `AUDIT_LOG_EXPORTED`. |
