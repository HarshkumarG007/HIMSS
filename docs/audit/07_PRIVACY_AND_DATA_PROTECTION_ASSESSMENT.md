# 07 — Privacy and Data Protection Assessment

**Baseline Policy:** Evaluation MVP using synthetic demo records only (`README.md`, `login/page.tsx`). Evaluated as if handling sensitive patient PII and clinical/financial records.

---

## 1. Data Minimization & Role Exposure Findings

| Role | Intended Access Scope | Verified Exposure (Post-Stage D `ca2a423` + `audit-staging`) | Privacy Status |
|---|---|---|---|
| **ADMIN** | Hospital governance, user/ward administration, audit logs, billing/discharge oversight | Full access across modules; `passwordHash` never returned (`0` leaks found) | **PASS** |
| **RECEPTION** | Patient registration, scheduling, admissions, billing, discharge | Clinical consultations redacted (`redacted: true`, `diagnosis`/`notes`/`prescriptions` stripped in `patient-service.ts` & `appointment-service.ts`); `403` on `/api/consultations` | **PASS (`GB-02`)** |
| **DOCTOR** | Assigned OPD appointments, own consultations, assigned inpatient admissions | Scoped strictly to own appointments/admissions/cared-for patients across `/api/*` and SSR UI (`403` / `0` results for uninvolved patients; shared-patient profiles omit peer clinicians' consultations/admissions & strip all `bills` and `payments`) | **PASS (`R-01` Resolved)** |

---

## 2. Endpoint-by-Endpoint Sensitive Field Check (Post-Stage D)

1. **`GET /api/admissions` & `/api/admissions/[id]` ([ward-admission-service.ts](file:///c:/Users/Lenovo/Downloads/HIMSS/src/services/ward-admission-service.ts)):** `patient: true` replaced with explicit DTO `select` (`ageYears`, `gender`, `uhid`, `fullName`); `DOCTOR` requests enforce `attendingDoctorId` ownership (`403` otherwise) and omit `phone`, `address`, `emergencyContact*`, `bill`, and `payments`.
2. **`GET /api/patients` & `/api/patients/[id]` ([patient-service.ts](file:///c:/Users/Lenovo/Downloads/HIMSS/src/services/patient-service.ts)):** Uninvolved `DOCTOR` receives `403`; shared-patient responses filter `consultations` & `admissions` to `actor.doctorId` and return `bills: []`; `RECEPTION` clinical notes remain redacted.
3. **`GET /api/bills/[id]` ([billing-service.ts](file:///c:/Users/Lenovo/Downloads/HIMSS/src/services/billing-service.ts)):** Explicit patient `select` DTO replaces `patient: true` (`DOCTOR` -> `403`).
4. **Browser Storage, URLs, Logs & Caching:**
   - **Browser Storage:** Zero `localStorage` or `sessionStorage` writes in `src/`.
   - **Cache Control:** `Cache-Control: no-store, no-cache, must-revalidate, private` verified on all API routes (`api-response.ts`).
   - **Logging:** Unexpected server errors log `error.message` only (HTTP responses never leak stack traces or Prisma internals).
   - **Query URLs:** Search text (`?q=...`) transmits keywords via query parameters; avoid searching sensitive identifiers over untrusted proxies/logs in production setups.
   - **Duplicate Phone Normalization (`R-11` Resolved):** `normalizeCanonicalPhone` strips `+91` / `0` / punctuation (`+91-95xxxxxxxx` vs `95xxxxxxxx` returns `409 DUPLICATE_PATIENT`).
