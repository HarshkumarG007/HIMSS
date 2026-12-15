# Final Assignment Submission Packet (`submission.md`)

> **Important:** Fill in the `[PLACEHOLDER]` fields with your personal details and walkthrough link before sending. Never invent submission details or share personal account passwords.

## Email / Message Subject
`HIMS 48-Hour Assignment Submission – [Candidate Full Name]`

## Submission Details
- **Full Name:** `[Candidate Full Name]`
- **Contact Number:** `[Candidate Contact Number]`
- **GitHub Repository URL:** https://github.com/HarshkumarG007/HIMSS
- **Live Frontend URL:** https://codeshape-hims.vercel.app
- **Backend / API Base URL:** https://codeshape-hims.vercel.app/api *(modular monolith; `/api/health`, `/api/patients`, etc.)*
- **API Documentation:**
  - Endpoint reference: [docs/api.md](api.md)
  - OpenAPI 3.0 spec: [docs/openapi.yaml](openapi.yaml)
  - Postman collection: [docs/postman_collection.json](postman_collection.json)
- **Walkthrough Video / Screenshots Link:** `[3-5 Minute Walkthrough Link]`

## Reviewer Demo Credentials (Synthetic Data Only)
| Role | Email | Password |
| :--- | :--- | :--- |
| **Admin** | `admin@hims.demo` | `Admin@1234` |
| **Reception** | `reception@hims.demo` | `Reception@1234` |
| **Doctor** | `dr.sharma@hims.demo` | `Doctor@1234` |

---

## 3–5 Minute Walkthrough Script (10 Key Screens)
1. **Login (`/login`):** Sign in as `reception@hims.demo` (explain role-aware navigation & backend RBAC).
2. **Patient Registration (`/patients`):** Create a new synthetic patient -> highlight auto-generated unique UHID (`HIMS-YYYY-NNNNN`).
3. **Appointment Booking (`/appointments`):** Book slot with `Dr. Aarav Sharma` -> demonstrate duplicate-slot `409` rejection if booked twice.
4. **Doctor Consultation (`/consultations`):** Switch to `dr.sharma@hims.demo` -> record symptoms, diagnosis, notes, advice, and prescription items -> show appointment updates to `COMPLETED`.
5. **IPD Admission (`/admissions`):** Switch back to `reception@hims.demo` -> admit patient with attending doctor & reason.
6. **Bed Allocation (`/wards` & `/admissions`):** Select an `AVAILABLE` bed -> show bed turns `OCCUPIED` and cannot be allocated to another active admission.
7. **Itemized Billing (`/billing/[id]`):** Create bill with Room/Bed charge + additional Laboratory/Procedure charge -> show subtotal, discount/tax, grand total, and outstanding balance in INR (`₹`, stored in integer paise).
8. **Discharge Validation (`/discharges`):** Attempt discharge while dues remain -> show backend blocks discharge (`409`); mention audited Admin override (`ADMIN` only).
9. **Payment Settlement (`/billing/[id]`):** Record payment (`UPI`) -> show status updates to `PAID` and outstanding balance `₹0.00`.
10. **Discharge Completion & Bed Release (`/discharges` & `/patients/[id]`):** Finalize discharge -> confirm admission becomes `DISCHARGED`, bed returns to `AVAILABLE`, and unified Patient Profile displays the complete clinical + billing + discharge journey.

---

## Pre-Submission Production Database Checklist
Before submitting the live URL (`https://codeshape-hims.vercel.app`), ensure production PostgreSQL is attached and seeded:
1. Add **Prisma Postgres** or **Neon** in Vercel Storage (`https://vercel.com/harsh-kumar-g/codeshape-hims`) so `DATABASE_URL` is configured.
2. Run migrations and seed against production `DATABASE_URL`:
   ```bash
   npx prisma migrate deploy
   npx prisma db seed
   ```
3. Verify live production endpoints:
   ```bash
   BASE_URL=https://codeshape-hims.vercel.app npm run verify:e2e
   ```
