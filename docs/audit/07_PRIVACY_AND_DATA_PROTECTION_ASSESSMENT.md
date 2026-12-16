# 07 — Privacy and Data Protection Assessment

**Baseline Policy:** Evaluation MVP using synthetic demo records only (`README.md`, `login/page.tsx`). Evaluated as if handling sensitive patient PII and clinical/financial records.

---

## 1. Data Minimization & Role Exposure Findings

| Role | Intended Access Scope | Verified Exposure on `bd7b942` | Privacy Finding |
|---|---|---|---|
| **ADMIN** | Hospital governance, user/ward administration, audit logs, billing/discharge oversight | Full access across modules; `passwordHash` never returned in API responses (`0` leaks found) | **Acceptable** (`passwordHash` cleanly excluded) |
| **RECEPTION** | Patient registration, scheduling, admissions, billing, discharge | Clinical consultations redacted (`redacted: true`, `diagnosis`/`notes`/`prescriptions` stripped in `patient-service.ts` & `appointment-service.ts`); `403` on `/api/consultations` | **Verified PASS (`GB-02`)** |
| **DOCTOR** | Assigned OPD appointments, own consultations, assigned inpatient admissions | **Over-exposed (`R-01`):** Can fetch peer doctors' admissions (`GET /api/admissions`, `/api/admissions/[id]` including `patient.phone`/`address`/`bill`), hospital-wide inpatient dues (`/dashboard` & `/api/dashboard`), and peer consultations + patient `bills`/`payments` on `GET /api/patients/[id]` | **HIGH (`R-01`):** Violates data minimization & clinical confidentiality |

---

## 2. Endpoint-by-Endpoint Sensitive Field Check

1. **`GET /api/admissions/[id]` ([ward-admission-service.ts](file:///c:/Users/Lenovo/Downloads/HIMSS/src/services/ward-admission-service.ts)):** Uses `patient: true`, returning all patient columns (`address`, `emergencyContact*`, `phone`, `dateOfBirth`) plus full `bill.items` and `bill.payments` to any `DOCTOR`.
2. **`GET /api/bills/[id]` ([billing-service.ts](file:///c:/Users/Lenovo/Downloads/HIMSS/src/services/billing-service.ts)):** Uses `patient: true` instead of selective DTO fields.
3. **`GET /api/patients/[id]` ([patient-service.ts](file:///c:/Users/Lenovo/Downloads/HIMSS/src/services/patient-service.ts)):** Only checks `if (actorRole === "RECEPTION")`; passes unredacted full history including peer `DOCTOR` notes and `bills` to any `DOCTOR`.
4. **Browser Storage, URLs, Logs & Caching:**
   - **Browser Storage:** Zero `localStorage` or `sessionStorage` writes in `src/`.
   - **Cache Control:** `Cache-Control: no-store, no-cache, must-revalidate, private` verified on all API routes (`api-response.ts`).
   - **Logging:** Unexpected server errors log `error.message` only (HTTP responses never contain stack traces or Prisma queries).
   - **Query URLs:** Search text (`?q=...`) on patient/bill/report GET routes transmits search keywords via query parameters, which may appear in web server access logs if phone numbers or names are searched.
   - **Duplicate Phone Normalization Gap (`R-11`):** Registering identical patient name with `+91-95xxxxxxxx` vs `95xxxxxxxx` bypassed duplicate check (`SB-01` -> `201`), risking fragmented duplicate patient histories.
