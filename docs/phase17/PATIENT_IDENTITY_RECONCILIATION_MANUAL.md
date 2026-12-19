# HIMSS 2.0 — Patient Identity Reconciliation (Non-Destructive Merge) Manual

**Endpoint:** `POST /api/patients/merge`  
**Tables:** `Patient` (`mergedIntoPatientId`, `mergedAt`, `mergedById`), `PatientMergeLog`, `AuditLog`  
**Decision:** `ADR-031` · **Status:** Development baseline.

---

## 1. Design Principle: Never Delete or Overwrite Patient Rows
Duplicate patient records occur in every hospital (walk-in typos, phone reuse across family members, missing ID cards). Destructive merging breaks billing receipts, audit chains, and medico-legal provenance.

HIMSS 2.0 uses **non-destructive pointer lineage**:
- Both the `source` (`duplicate`) and `target` (`primary`) `Patient` rows remain permanently intact with their original UHIDs, appointments, consultations, bills, payments, vitals, and allergies.
- Merging sets `source.mergedIntoPatientId = target.id`, `source.mergedAt = now()`, and `source.mergedById = actor.id`.
- An append-only `PatientMergeLog` entry (`SELECT, INSERT` only for `hims_app`) records `sourcePatientId`, `targetPatientId`, `reason`, and `mergedById`, alongside `PATIENT_MERGED` in `AuditLog`.

## 2. Authorization & Safety Controls
- **Permission:** `patients:merge` (**`ADMIN` only**; `RECEPTION` and `DOCTOR` denied `403`).
- **Two-Identifier Verification:** Before executing a merge, operators must confirm at least two independent identity attributes (e.g., full name + date of birth/age + phone/address or government ID sighting). Same phone alone is **never** sufficient (families frequently share phones — see Slice D `409 STAFF_VERIFICATION_REQUIRED`).
- **Self-Merge & Chain Guards:**
  - `sourcePatientId === targetPatientId` rejected by service (`400`) and SQL `CHECK` (`Patient_no_self_merge`).
  - `sourcePatientId` already merged → `409 PATIENT_MERGED`.
  - `targetPatientId` itself merged → `409 PATIENT_MERGED` (prevents multi-hop chains; choose the primary active record).
  - `PatientMergeLog` enforces `MergeLog_distinct_ids` and `MergeLog_reason_len` (`>= 5`).
- **Deadlock-Free Locking:** `mergeDuplicatePatients` locks both rows via `SELECT "id" FROM "Patient" WHERE "id" = $1 FOR UPDATE` in deterministic lexicographical order (`orderedIds = [source, target].sort()`).

## 3. Downstream Effects on Merged Source Records
- Opening the source patient in `/patients/[id]` renders a warning banner displaying the target UHID and a direct link to the surviving primary record.
- New writes against a merged source fail closed with **`409 PATIENT_MERGED`**:
  - `POST /api/patients/[id]/allergies`
  - `POST /api/patients/[id]/vitals`
  - `POST /api/consultations` (for appointments attached to the merged source)
  - `POST /api/waitlist`
- Historical records stay readable under the original source ID for medico-legal traceability.

## 4. Administrator-Only Non-Destructive Unmerge (`POST /api/patients/unmerge`)
- **Permission:** `patients:merge` (`ADMIN` only; `RECEPTION` and `DOCTOR` denied `403`).
- **Post-Merge Activity Gate:** Before clearing `mergedIntoPatientId`, `mergedAt`, and `mergedById`, `unmergePatientRecord` checks `Appointment`, `Consultation`, `PatientVital`, `PatientAllergy`, and `Admission` rows strictly after `source.mergedAt` across **both** `source` and `target` UHIDs. If activity exists and `reviewConfirmed !== true` or `reviewNotes.trim().length < 10`, it fails closed with **`409 UNMERGE_REQUIRES_CLINICAL_REVIEW`** (and PostgreSQL `MergeLog_review_notes` enforces the rule directly with `23514`).
- **Immutable Provenance:** Appends a new `eventType = 'UNMERGE'` row to `PatientMergeLog` (leaving original `MERGE` rows untouched) and emits `PATIENT_UNMERGED` in `AuditLog`. Original UHIDs, consultations, and prescriptions are never reassigned or deleted.
- **UI:** Opening a merged source record in `/patients/[id]` displays an `ADMIN`-only **Unmerge Record (Admin)** panel that surfaces activity counts and requires explicit confirmation + notes when post-merge clinical activity exists.
