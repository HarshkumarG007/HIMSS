# CodeShape HIMS — Hospital Information Management System (Evaluation MVP)

A responsive, full-stack, role-aware Hospital Information Management System built for the **CodeShape Software Solutions Pvt. Ltd. — 48-Hour Full-Stack Development Challenge**.

- **Live Production App:** https://himss-portal.vercel.app
- **Source Repository:** https://github.com/HarshkumarG007/HIMSS
- **Submission Packet & Walkthrough Script:** [docs/submission.md](docs/submission.md)

> **Important Disclaimer:** This application uses **synthetic demo data only**. It is an evaluation MVP and **must not** be used for real patient records or clinical decisions.

---

## Key Capabilities & End-to-End Patient Journey

1. **Authentication & Backend RBAC:** `bcryptjs` password hashing, `HttpOnly` signed JWT cookie sessions (`jose`), server-side `requireAuth()` / `requireRole()` checks on every API endpoint, and Next.js 16 `proxy.ts` route protection.
2. **Patient Registration & Profile (`/patients`, `/patients/[id]`):** Atomic sequential UHID generation (`HIMS-YYYY-NNNNN`), duplicate guard, live search (UHID/name/phone), edit contact details, and unified clinical/billing/discharge timeline.
3. **Appointments & OPD Queue (`/appointments`):** Book against patient, doctor, department, date/time slot with minute-precision conflict checks and PostgreSQL partial unique index enforcement (`BOOKED`, `CONFIRMED`, `CHECKED_IN`, `COMPLETED`, `CANCELLED`).
4. **Doctor Profiles & Consultations (`/doctors`, `/consultations`):** Manage doctors/fees/availability; Doctor opens assigned appointments, records symptoms, diagnosis, visit notes, advice, and multi-row prescription items, automatically completing the appointment.
5. **IPD Admissions & Ward/Bed Management (`/wards`, `/admissions`):** Ward/room/bed inventory (`AVAILABLE`, `OCCUPIED`, `CLEANING`, `MAINTENANCE`) with compare-and-set transactional bed allocation and PostgreSQL partial unique indexes preventing duplicate active bed allocation.
6. **Itemized Billing & Payments (`/billing`, `/billing/[id]`):** Integer **paise** arithmetic (`100 paise = ₹1.00`), itemized charges (`CONSULTATION`, `ROOM_BED`, `PROCEDURE`, `LABORATORY`, `PHARMACY`, `OTHER`), configurable discount and tax rate, partial/full payment recording (`CASH`, `CARD`, `UPI`, `BANK_TRANSFER`, `INSURANCE`), and accurate outstanding balance.
7. **Discharge Validation & Bed Release (`/discharges`):** Displays final bill and balance; blocks discharge (`409 Conflict`) while dues remain unless an authorized **Admin** performs an audited override (`AuditLog`); atomically marks `Admission = DISCHARGED` and releases `Bed = AVAILABLE`.
8. **Live Dashboard, Reports & Audit Logs (`/dashboard`, `/reports`, `/audit-logs`):** Real-time DB KPI cards and searchable/status-filterable operational report.

---

## Technology Stack

- **Frontend & Backend:** Next.js 16.5.1 (App Router, TypeScript), React 19, Tailwind CSS 4, `lucide-react`
- **Database & ORM:** PostgreSQL 16+ & Prisma ORM 6.19.3 (with custom partial unique indexes in SQL migrations)
- **Auth & Security:** `bcryptjs` + `jose` HS256 `HttpOnly` cookies + `zod` shared client/server validation
- **Testing:** Vitest 5.1.2

---

## Reviewer Demo Credentials (Synthetic)

| Role | Email | Password | Permissions |
| :--- | :--- | :--- | :--- |
| **Admin** | `admin@hims.demo` | `Admin@1234` | Full access, user/doctor/ward management, audit logs, audited dues override |
| **Reception** | `reception@hims.demo` | `Reception@1234` | Patient registration, OPD booking, IPD admission & bed allocation, billing, payments, standard zero-dues discharge |
| **Doctor** | `dr.sharma@hims.demo` | `Doctor@1234` | Assigned appointments, clinical consultations & prescriptions, patient/inpatient read view |
| **Doctor 2** | `dr.iyer@hims.demo` | `Doctor@1234` | Cardiology profile (for verifying per-doctor appointment/consultation isolation) |

---

## Local Setup & Database Configuration

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Configure environment variables:**
   Copy `.env.example` to `.env` and set `DATABASE_URL` and a 32+ character `AUTH_SECRET`.
3. **Start PostgreSQL (via Docker Compose or local PostgreSQL):**
   ```bash
   docker compose up -d
   ```
4. **Apply migrations & seed synthetic demo data:**
   ```bash
   npx prisma migrate deploy
   npx prisma db seed
   ```
5. **Run the development server:**
   ```bash
   npm run dev
   ```
6. **Run quality checks & tests:**
   ```bash
   npm run typecheck
   npm run lint
   npm test
   npm run build
   ```

---

## API Overview

Full API specifications are maintained in:
- [docs/api.md](docs/api.md) — Markdown endpoint reference
- [docs/openapi.yaml](docs/openapi.yaml) — OpenAPI 3.0.3 specification
- [docs/postman_collection.json](docs/postman_collection.json) — Importable Postman collection matching the 8-step reviewer workflow

Automated live verification scripts (against local dev or live Vercel/Neon):
```bash
npm run verify:e2e
npm run verify:invariants
# Or against live production:
BASE_URL=https://himss-portal.vercel.app npm run verify:e2e
```
- `GET /api/health` — App & PostgreSQL health check
- `POST /api/auth/login` | `POST /api/auth/logout` | `GET /api/auth/me`
- `GET/POST /api/users` | `PATCH /api/users/[id]` (`ADMIN`)
- `GET/POST /api/patients` | `GET/PATCH /api/patients/[id]`
- `GET/POST /api/doctors` | `PATCH /api/doctors/[id]`
- `GET/POST /api/appointments` | `GET /api/appointments/[id]` | `PATCH /api/appointments/[id]/status`
- `GET/POST /api/consultations`
- `GET/POST /api/wards` | `POST /api/beds` | `PATCH /api/beds/[id]`
- `GET/POST /api/admissions` | `GET /api/admissions/[id]`
- `GET/POST /api/bills` | `GET/PATCH /api/bills/[id]` | `POST /api/bills/[id]/items` | `PATCH/DELETE /api/bills/[id]/items/[itemId]` | `POST /api/bills/[id]/payments`
- `GET/POST /api/discharges`
- `GET /api/dashboard` | `GET /api/reports/overview` | `GET /api/audit-logs`

---

## Deployment Steps (Vercel + Neon PostgreSQL)

Live deployment runs on **Vercel** (`https://himss-portal.vercel.app`) backed by **Neon PostgreSQL** (see [docs/deployment.md](docs/deployment.md) for full details):
1. Provision managed PostgreSQL (Neon Postgres `raspy-fire-63347580`) and configure `DATABASE_URL` and `AUTH_SECRET` in Vercel environment variables (`Production` & `Preview`).
2. Deploy the GitHub repository (`HarshkumarG007/HIMSS`) on Vercel (`npm run build`).
3. Run `npx prisma migrate deploy` and `npx prisma db seed` against the production database.
4. Verify `GET https://himss-portal.vercel.app/api/health` (`200 OK`, `db: "connected"`) and run `BASE_URL=https://himss-portal.vercel.app npm run verify:e2e`.

---

## Known Limitations & Assumptions
- `NURSE`, `BILLING`, and `LAB` roles are deferred outside the MVP scope (`ADMIN`, `RECEPTION`, `DOCTOR` are implemented).
- Currency defaults to INR (`₹`, stored in integer paise) with configurable tax and discounts; no live payment gateway is integrated.
- On restricted Windows sandboxes where NTFS junction creation is blocked, use `npm run build:webpack` locally (`npm run build` works normally on Linux/Vercel).

---

## AI Assistance & Third-Party Components Disclosure
- **Development Workflow:** Built with AI-assisted full-stack engineering inside Google Antigravity, with every architectural decision, database invariant, business rule, API handler, UI screen, and test case reviewed and verified against live PostgreSQL and Vercel production deployments.
- **Open-Source Libraries & Managed Services:** Next.js, React, Tailwind CSS, Lucide Icons, Prisma ORM, Neon PostgreSQL, Vercel, `jose`, `bcryptjs`, `zod`, and Vitest.
- **Synthetic Data Only:** All patient, clinical, billing, and user records in seed data and tests are synthetic evaluation fixtures; no real patient PHI/PII is used anywhere.

---

## License
This project is licensed under the [MIT License](LICENSE).
