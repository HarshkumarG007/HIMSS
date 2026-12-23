# HIMSS 2.0 — Patient 360° Clinical Record Manual

**API Endpoint:** `GET /api/patients/[id]/360`  
**UI Surface:** `Patient360Panel` mounted inside `/patients/[id]`  
**Branch:** `feat/himss-2-clinical-foundation` · **Decision:** `ADR-031` · **Status:** Development baseline (NOT cleared for real patient PHI until clinical & compliance sign-off).

---

## 1. Purpose & Clinical Scope
The Patient 360° view consolidates a patient's longitudinal OPD record inside a single tenant-isolated (`organizationId`, `facilityId`) database read transaction:
- Identity header (`uhid`, `fullName`, `ageYears`, `gender`, plus `mergedInto` / `mergedFrom` non-destructive lineage links).
- Active, resolved, and entered-in-error allergies (`PatientAllergy`).
- Recent UCUM-tagged vital signs with screening flags (`PatientVital`, latest `25` rows).
- Signed consultations with optional ICD-10 code, non-erasable allergy acknowledgement metadata, prescriptions, and chronological append-only amendments (`Consultation` + `ConsultationAmendment`, latest `20`).
- Recent medication history (`PrescriptionItem`, `90`-day lookback, latest `50` rows).

## 2. Role-Based Data Projection (Least Privilege at Query Layer)
Data minimization is enforced inside [clinical-safety-service.ts](../../src/services/clinical-safety-service.ts) via SQL `select` projections and RLS — **never** solely in the UI:

| Role | Demographics (`phone`, `address`) | Vitals (`PatientVital`) | Allergies (`PatientAllergy`) | Consultations & Amendments | Recent Meds (`90d`) |
|---|---|---|---|---|---|
| `ADMIN` | Visible (active facility) | Visible | Visible | Visible (active facility) | Visible |
| `DOCTOR` | **Excluded** at query layer | Visible | Visible | **Own consultations only** (`doctorId = actor.doctorId`) | **Own prescriptions only** |
| `RECEPTION` | Visible (active facility) | Visible | **Redacted (`[]`)** | **Redacted (`[]`)** | **Redacted (`[]`)** |

## 3. Clinical & Operational Boundaries
- `getPatient360View` **always** returns `disclaimer` (`CLINICAL_DISCLAIMER`): deterministic baseline only, not a comprehensive drug-interaction database.
- Records belonging to other facilities or organizations return `404` under PostgreSQL `ENABLE` + `FORCE ROW LEVEL SECURITY` (`hims_app`, `rolbypassrls = false`).
- Merged source records display an amber alert banner linking to the surviving primary patient record; new clinical writes on a merged source fail with `409 PATIENT_MERGED`.
- Multi-facility longitudinal charting across separate hospitals is **out of scope** for Slice E (strict tenant isolation wins by default until patient-consented interoperability/ABDM FHIR is designed and approved).

## 4. Failure & Support Playbook
- **`404 Patient not found`:** Confirm the active facility context via `/api/auth/facilities` or the patient's originating facility. Do **not** disable RLS or query with `neondb_owner`.
- **Missing doctor consultations in `DOCTOR` view:** Expected when another doctor authored those consultations (horizontal isolation). Escalate to an `ADMIN` or formal care-transfer workflow if cross-doctor visibility is clinically required.
- **Stale chart after bedside update:** Refresh `/patients/[id]` or re-query `GET /api/patients/[id]/360`; `Patient360Panel` uses `no-store` API responses.
