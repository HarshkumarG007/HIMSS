# HIMSS Portal — Live Walkthrough & Verification Guide

> **Disclaimer:** This showcase uses **synthetic demo data only** (`@hims.demo` accounts and fictional patient records). Never enter real PHI/PII or use for clinical decisions.

## Live Links & Author
- **Author:** Harsh Kumar Gupta ([HARSH-LAB](https://harsh-lab-one.vercel.app/) | [LinkedIn](https://www.linkedin.com/in/harshkumarg/) | [GitHub](https://github.com/HarshkumarG007) | [Credly](https://www.credly.com/users/harshkumarg) | [IBM Credly](https://www.credly.com/users/harsh-kumar-gupta.03963a54/badges/credly))
- **GitHub Repository:** https://github.com/HarshkumarG007/HIMSS
- **Live Frontend URL:** https://himss-portal.vercel.app
- **Backend / API Base URL:** https://himss-portal.vercel.app/api *(modular monolith; `/api/health`, `/api/patients`, etc.)*
- **API Documentation:**
  - Endpoint reference: [docs/api.md](api.md)
  - OpenAPI 3.0 spec: [docs/openapi.yaml](openapi.yaml)
  - Postman collection: [docs/postman_collection.json](postman_collection.json)

## Demo Credentials (Synthetic Data Only)
| Role | Email | Password |
| :--- | :--- | :--- |
| **Admin** | `admin@hims.demo` | `Admin@1234` |
| **Reception** | `reception@hims.demo` | `Reception@1234` |
| **Doctor** | `dr.sharma@hims.demo` | `Doctor@1234` |
| **Doctor 2** | `dr.iyer@hims.demo` | `Doctor@1234` |

---

## Interactive Walkthrough Script (10 Key Screens)
1. **Login (`/login`):** Sign in as `reception@hims.demo` (observe role-aware navigation & backend RBAC).
2. **Patient Registration (`/patients`):** Create a new synthetic patient -> highlight auto-generated unique UHID (`HIMS-YYYY-NNNNN`).
3. **Appointment Booking (`/appointments`):** Pick a free 30-min IST slot with `Dr. Aarav Sharma` -> observe booked slots visually greyed out and `409` rejection on duplicate slot requests.
4. **Doctor Consultation (`/consultations`):** Switch to `dr.sharma@hims.demo` -> record symptoms, diagnosis, notes, advice, and prescription items -> appointment updates to `COMPLETED` and locks consultation against overwrites; Reception sees redacted status only.
5. **IPD Admission (`/admissions`):** Switch back to `reception@hims.demo` -> admit patient with attending doctor & reason (auto-creates primary `Bill`).
6. **Bed Allocation (`/wards` & `/admissions`):** Allocate an `AVAILABLE` bed -> bed turns `OCCUPIED` and is protected by PostgreSQL partial unique index + compare-and-set locking.
7. **Itemized Billing (`/billing/[id]`):** Open the auto-created admission bill -> click **Pre-fill Bed Stay** (auto-computes stay days × bed rate) and pick a **Quick-pick rate** -> observe subtotal, discount/tax, grand total, and balance in INR (`₹`, stored in integer paise).
8. **Discharge Validation (`/discharges`):** Attempt discharge while dues remain -> observe `Discharge Gate: BLOCKED` banner and backend `409` rejection (plus audited `ADMIN` override path).
9. **Payment Settlement (`/billing/[id]`):** Record payment (`UPI` with transaction reference) -> status updates to `PAID` and balance becomes `₹0.00`.
10. **Discharge Completion & Bed Release (`/discharges` & `/patients/[id]`):** Finalize discharge -> admission becomes `DISCHARGED`, bed returns to `AVAILABLE`, and Patient Profile displays the complete timeline.

---

## Automated Verification Commands
- Unit & mocked integration suite: `npm test` (`15` files, `91` tests — unit, RBAC, concurrency mocks, isolation, session/rate-limit, frontend client, DTO/pagination & accessibility gates)
- Real PostgreSQL concurrency & security suite: `npm run test:pg` (`3` suites, `27` tests against live Postgres — `CC-01`..`CC-04`, NFKC advisory locks, atomic login throttling, DTO projections & triggers)
- PostgreSQL DDL object verifier: `npm run verify:pg-objects` (`3` partial unique indexes, `11` security/identity/query indexes, `12` `CHECK` constraints, `AuditLog` trigger)
- Database & financial invariant audit: `npm run verify:invariants`
- Live E2E clinical workflow + security suite: `BASE_URL=https://himss-portal.vercel.app npm run verify:e2e`
- Headless Chrome Gate 4 audit: `51` viewport/role runs (`1280`/`768`/`375`), `0` overflows, `0` WCAG contrast fails across `15` routes, `ConfirmModal` focus trap, `250ms` debounce/`AbortController`, revoked-session redirects (`docs/audit/14_GATE4_BROWSER_WCAG_DEPENDENCY_AND_RELEASE_READINESS.md`)
