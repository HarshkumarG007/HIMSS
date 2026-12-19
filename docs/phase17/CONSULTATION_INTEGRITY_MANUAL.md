# HIMSS 2.0 — Consultation Integrity & Amendments Manual

**Endpoints:** `POST /api/consultations`, `POST /api/consultations/[id]/amendments`  
**Tables:** `Consultation`, `PrescriptionItem`, `ConsultationAmendment`, `AuditLog`  
**Decision:** `ADR-031` · **Status:** Development baseline.

---

## 1. Signed Consultation Lifecycle (Lock-Once Semantics)
1. **Authorization:** Only a `DOCTOR` linked to the appointment (`appointment.doctorId === actor.doctorId`) with `consultations:write` may sign a consultation.
2. **Transaction & Concurrency Safety:** `saveConsultation` runs inside `withTenantTransaction` (`RLS` enforced):
   - Locks the `Appointment` row via `lockAppointmentForUpdate` (`FOR UPDATE`).
   - Rejects `CANCELLED`, already-`COMPLETED`, or existing-consultation appointments with `409 CONSULTATION_LOCKED`.
   - Rejects merged patients with `409 PATIENT_MERGED`.
   - Evaluates active allergies & `30`-day prior medications before transitioning status.
   - Performs compare-and-set (`updateMany` where `status NOT IN ('COMPLETED', 'CANCELLED')`) and writes `signedAt = now()`, optional `icd10Code`, and any non-erasable `allergyConflictDetails` JSON snapshot.
   - Appends `CONSULTATION_COMPLETED` (or `CONSULTATION_ALLERGY_ACKED`) to the hash-chained `AuditLog`.
3. **Immutability After Signing:** Signed consultation fields (`symptoms`, `diagnosis`, `notes`, `advice`, `prescriptions`, `allergyConflictDetails`) are never overwritten through normal APIs.

## 2. Append-Only Clinical Amendments (`ConsultationAmendment`)
- **Permission:** `consultations:amend` (`DOCTOR` only; **`ADMIN` and `RECEPTION` denied `403`**).
- **Authorship Rule:** A doctor may only append amendments to **their own** signed consultations (`consult.doctorId === verified.doctorId`). Cross-doctor amendment attempts return `403`.
- **Database Enforcement:** PostgreSQL grants `hims_app` **`SELECT, INSERT` ONLY** on `ConsultationAmendment`. Both `UPDATE` and `DELETE` fail with SQLSTATE **`42501`** (insufficient privilege).
- **SQL `CHECK` Bounds:**
  - `ConsultAmend_reason_len`: trimmed `reason` length `>= 5`.
  - `ConsultAmend_text_len`: trimmed `amendmentText` length `>= 5`.
- **Audit Trail:** Each addendum emits `CONSULTATION_AMENDED` in `AuditLog` with `consultationId` and `patientId`.
- **Rendering:** `Patient360Panel` renders the original signed diagnosis/timestamp plus every addendum in chronological order (`createdAt ASC`) with author name and rationale.

## 3. Clinical Provenance & Recovery Guidance
- **Correction of a typo or missed instruction:** Submit an amendment via `Patient360Panel` → **Append Amendment** or `POST /api/consultations/[id]/amendments`. Never request manual SQL `UPDATE` on `Consultation` or `ConsultationAmendment`.
- **Wrong-patient charting incident:** Do **not** delete the signed record. Immediately append an explanatory amendment on the erroneous consultation (noting charting error without disclosing the other patient's PHI), chart the real encounter under the correct patient, and file a clinical-safety incident report.
- **Role Boundary Note:** `neondb_owner` possesses DDL/superuser-equivalent schema ownership and `rolbypassrls = true`. Application runtime must **always** connect as `hims_app` so append-only guarantees hold.
