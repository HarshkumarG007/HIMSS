# HIMSS 2.0 — Phase 17 Architecture Specification (`PHASE17_ARCHITECTURE.md`)

**Branch:** `feat/himss-2-clinical-foundation` (branched off immutable `v0.1.0-rc.1` / `06c03ca`)  
**Status:** `STEP 2 MULTI-TENANT RLS FOUNDATION VERIFIED ON himss2-dev — READY FOR STEP 3 REVIEW`  
**Deployment Target:** Cloud SaaS first (Vercel + Neon PostgreSQL 18), separate `himss2-dev` database branch — **zero real patient PHI permitted** until legal, security, and clinical sign-offs complete.

---

## 1. Locked Architectural Decisions

| Decision | Locked Choice | Non-Negotiable Boundary |
| :--- | :--- | :--- |
| **Multi-tenancy** | Multi-tenant SaaS from day one (`Organization → Facility → Department`) | Landed **before** any new Phase 17 clinical tables (never retrofitted later). |
| **Database isolation** | Shared PostgreSQL + mandatory tenant-scoped queries + **PostgreSQL Row-Level Security (RLS)** | `ENABLE` + `FORCE ROW LEVEL SECURITY` on every tenant-owned table; fail-closed when session GUCs are unset. |
| **Phase 17 clinical scope** | **OPD clinical safety foundation only** | No IPD nursing/pharmacy/lab/radiology modules yet; **no AI diagnosis or automated dosing**. |
| **Deployment strategy** | Cloud SaaS first | Separate `himss2-dev` Neon branch; India `ap-south-1` residency required before non-synthetic pilot data. |
| **Release management** | Immutable `v0.1.0-rc.1` on `main` | All Phase 17 commits land on `feat/himss-2-clinical-foundation` first. |
| **Governance** | Three executable docs only | Every clinical hazard maps to code + test + **`UNVALIDATED`** until a practicing clinician signs off. |

---

## 2. Tenant Hierarchy & PgBouncer-Safe RLS Design

### New Tenant Models
```prisma
model Organization {
  id        String   @id @default(cuid())
  slug      String   @unique
  name      String
  active    Boolean  @default(true)
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
}

model Facility {
  id             String   @id @default(cuid())
  organizationId String
  code           String
  name           String
  timezone       String   @default("Asia/Kolkata")
  active         Boolean  @default(true)
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
  @@unique([organizationId, code])
}

model Department {
  id             String   @id @default(cuid())
  organizationId String
  facilityId     String
  code           String
  name           String
  active         Boolean  @default(true)
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
  @@unique([facilityId, code])
}

model FacilityMembership {
  id             String   @id @default(cuid())
  userId         String
  organizationId String
  facilityId     String
  departmentId   String?
  role           UserRole
  active         Boolean  @default(true)
  createdAt      DateTime @default(now())
  updatedAt      DateTime @updatedAt
  @@unique([userId, facilityId])
}
```

### Tenant Columns & Composite Uniqueness Migration
- Every tenant-owned table (`Doctor`, `Patient`, `PatientAllergy`, `PatientVital`, `Appointment`, `Consultation`, `ConsultationAmendment`, `PrescriptionItem`, `Ward`, `Bed`, `Admission`, `Bill`, `BillItem`, `Payment`, `Discharge`, `AuditLog`, `AuditExport`) carries NOT NULL `organizationId` and `facilityId` columns plus composite indexes leading with `(organizationId, facilityId, ...)`.
- Global uniqueness moves to tenant scope:
  - `Doctor.userId`: `@@unique([facilityId, userId])` (`User.doctorProfiles Doctor[]` so one doctor can hold profiles across multiple facilities)
  - `Patient.uhid`: `@@unique([organizationId, uhid])`
  - `Bill.billNumber`: `@@unique([facilityId, billNumber])`
  - `Ward.name`: `@@unique([facilityId, name])`
  - Long composite index on `Patient` explicitly mapped to `Patient_org_fac_canon_name_phone_idx` (36 chars) to avoid PostgreSQL's 63-byte `NAMEDATALEN - 1` identifier truncation.
- Backfill strategy for v0.1 synthetic data: deterministic default tenant (`org_default`, `fac_default`, `dep_general`) seeded atomically during migration before setting `NOT NULL` (strictly **no implicit DB `DEFAULT`** retained on tenant columns post-backfill, and **no runtime fallback** inside `requireTenantContext`).
- **Known deferred hardening / honest boundaries:**
  - **Neon `neondb_owner` holds `rolbypassrls = true`** (empirically verified on `himss2-dev`). Even with `ENABLE` + `FORCE ROW LEVEL SECURITY`, owner connections natively bypass RLS. Runtime connections **must** authenticate exclusively as `hims_app` (`rolbypassrls = false`), audit export scripts as `hims_audit_reader` (`rolbypassrls = false`), and adversarial RLS suites must execute under those restricted roles.
  - Per-year sequences (`uhid_<year>_seq`, `bill_<year>_seq`) and `AuditLog.seq` / `AuditChainState` remain globally monotonic across tenants; per-tenant opaque numbering (to hide cross-tenant aggregate volume) is deferred to a future hardening step.
  - Cross-tenant FK integrity on domain tables currently relies on service-layer RLS-scoped validation inside `withTenantTransaction` (PostgreSQL FK checks execute as table owner bypassing RLS); composite `(organizationId, facilityId, <fk>)` FKs are a documented future defense-in-depth upgrade.

### Fail-Closed RLS Policy Pattern (PgBouncer Transaction-Pool Safe)
Neon's `-pooler` runs PgBouncer in **transaction mode**. Session-level `SET` would leak tenant context across pooled connections. Therefore:
1. Runtime role `hims_app` MUST have `NOBYPASSRLS` and `NOSUPERUSER` (verified in `scripts/verify-privileges.ts`).
2. **All tenant queries** execute inside `withTenantTransaction(ctx, fn)` which runs:
   ```sql
   SELECT set_config('app.current_org_id', $1, true),
          set_config('app.current_facility_id', $2, true);
   ```
   (`is_local = true` guarantees PostgreSQL discards tenant context on `COMMIT` / `ROLLBACK`.)
3. Every tenant-owned table enables:
   ```sql
   ALTER TABLE "Patient" ENABLE ROW LEVEL SECURITY;
   ALTER TABLE "Patient" FORCE ROW LEVEL SECURITY;
   CREATE POLICY tenant_isolation_patient ON "Patient"
     USING (
       "organizationId" = NULLIF(current_setting('app.current_org_id', true), '')::text
       AND "facilityId" = NULLIF(current_setting('app.current_facility_id', true), '')::text
     )
     WITH CHECK (
       "organizationId" = NULLIF(current_setting('app.current_org_id', true), '')::text
       AND "facilityId" = NULLIF(current_setting('app.current_facility_id', true), '')::text
     );
   ```
   If either GUC is missing or empty, `NULLIF('', '')` yields `NULL` and **zero rows are readable or writable** (fail-closed).
4. **Pre-authentication login lookup, session verification, anonymous audit & user onboarding (zero blanket `USING (true)` policies):**
   Four narrow `SECURITY DEFINER` RPCs (`search_path = public, pg_temp`, `EXECUTE` granted strictly to `hims_app`, revoked from `PUBLIC` and `hims_audit_reader`):
   - `lookup_user_for_login(p_email text)`
   - `load_session_user_context(p_user_id text, p_org_id text, p_facility_id text)`
   - `record_anonymous_login_failure(...)` (allows `LOGIN_FAILED` / `LOGIN_FAILED_DISABLED` with `NULL` tenant IDs under `AuditLog_tenant_or_anon_login` `CHECK`, invisible to tenant sessions)
   - `create_user_with_membership(...)` (solves `User` `INSERT ... RETURNING` RLS chicken-and-egg atomically and verifies active `Department` belongs to `(v_org_id, v_fac_id)`)
   `LoginAttempt` remains intentionally global (keyed by IP + email).
5. **Audit chain & row-count isolation:**
   `AuditChainState` remains inaccessible (`0` grants) to `hims_app`; `trg_audit_log_seal_chain` (`SECURITY DEFINER`, owned by `neondb_owner` with `BYPASSRLS`) seals a global linear v1 hash chain (preserving all historical v0.1 SHA-256 hashes unchanged since v1 preimage omits tenant columns), while RLS ensures `hims_app` and `hims_audit_reader` read only rows belonging to the active `(organizationId, facilityId)`. The earlier cross-tenant `pg_class.reltuples` estimate helper in `dashboard-service.ts` has been removed in favor of RLS-scoped `tx.auditLog.count()`.

---

## 3. OPD Clinical Safety Foundation Models (No AI / No Auto-Dosing)

| Model | Purpose | Safety Invariant |
| :--- | :--- | :--- |
| **`PatientAllergy`** | Structured allergy/ADR records (`substance`, `reaction`, `severity`, `status`) | Status transitions only (`ACTIVE -> INACTIVE / RESOLVED / ENTERED_IN_ERROR`); **never hard-deleted**. |
| **`PatientVital`** | Append-only vitals with UCUM-aligned integer units (`bpSystolicMmHg`, `bpDiastolicMmHg`, `pulseBpm`, `temperatureDeciC`, `respRatePerMin`, `spo2Pct`, `weightGrams`, `heightMm`) | SQL `CHECK` physiological sanity bounds; immutable timestamp & source (`OPD_TRIAGE`, `CONSULTATION`, `PATIENT_REPORTED`). |
| **`Consultation` additions** | `icd10Code` (regex-validated optional diagnosis code), `signedAt`, `signedByUserId` | Original row stays permanently immutable post-sign (`CONSULTATION_LOCKED`). |
| **`ConsultationAmendment`** | Append-only signed corrections (`reason` >= 10 chars, optional amended clinical fields, `authoredByUserId`, `signedAt`) | Preserves original record untouched; full chronological amendment view rendered in UI. |
| **`Patient` merge fields** | `mergedIntoPatientId`, `mergedAt`, `mergedByUserId`, `mergeReason` | Deadlock-free `ORDER BY id ASC FOR UPDATE` lock; rejects self-merge/cycles; blocks new bookings/admissions against merged sources (`409 PATIENT_MERGED`); **zero destructive deletion**. |

### Deterministic Allergy Keyword Guard (Not CDS)
During `saveConsultation` / prescription entry:
- Performs a transparent, case-insensitive substring check against `PatientAllergy` (`status = 'ACTIVE'`) for that patient.
- Returns `409 ALLERGY_CONFLICT_REQUIRES_ACK` unless the signing `DOCTOR` explicitly supplies `allergyWarningAcknowledged: true` and `allergyAckReason` (`>= 10` chars), recorded immutably in `AuditLog` (`PRESCRIPTION_ALLERGY_OVERRIDE`).
- UI explicitly warns: *"Keyword match only — NOT clinical decision support or drug-interaction checking. Clinician must verify independently."*

---

## 4. Mandatory Verification Suite (`tests/pg/tenant-rls.pg.test.ts` + Clinical Safety Suite)
1. **Unset-GUC fail-closed test:** `hims_app` query on `Patient` / `Bill` / `Consultation` / `AuditLog` with no `set_config` returns `0` rows and rejects `INSERT` (`42501`).
2. **Cross-tenant read/write isolation:** Org A / Facility A cannot `SELECT`, `UPDATE`, or `INSERT` into Org B / Facility B (including via known CUIDs and direct SQL inside `hims_app`).
3. **PgBouncer pool-reuse isolation:** Sequential transactions on a single pooled connection (`max: 1`) never bleed `app.current_org_id` from TX 1 into TX 2.
4. **Revoked membership check:** Deactivating a user's `FacilityMembership` immediately blocks requests (`401`/`403`) even with an unexpired JWT.
5. **Dual-facility doctor isolation:** A doctor linked to Facilities A & B sees only A's patients when scoped to A and B's when scoped to B.
6. **Clinical safety tests:** Allergy conflict `409` without ack + immutable `AuditLog` on `>=10`-char ack; `ConsultationAmendment` preserves original `Consultation` byte-for-byte; `Patient` merge deadlock-free race + `409 PATIENT_MERGED` on subsequent appointment; physiological `CHECK` bounds on `PatientVital`.

---

## 5. Rollout Sequence
1. **Step 1 (Complete — `a69489d`):** Lock spec (`PHASE17_ARCHITECTURE.md`, `ADR-029`), publish 3 executable governance docs, provision isolated Neon branch `himss2-dev`.
2. **Step 2 (Complete & Verified on `himss2-dev`):** Additive tenant schema + RLS migration (`20261220000000_multi_tenant_rls_foundation`), rollback drill (`prisma/sql/rollback-multi-tenant-rls.sql`), `withTenantTransaction` / `withTenantRead`, 4 `SECURITY DEFINER` tenant helpers, `tests/unit/tenant.test.ts`, `tests/pg/tenant-rls.pg.test.ts` (`8/8` under `hims_app` / `hims_audit_reader`), full `9/9` PG suites (`59/59`), `29/29` Vitest (`149/149`), and Playwright Chromium E2E under `hims_app` (`-pooler`).
3. **Step 3 (Next):** Auth/session facility switcher UX (for dual-facility doctors/admins) + `DashboardAuthProvider` active-facility badge.
4. **Step 4:** OPD clinical safety schema (`PatientAllergy`, `PatientVital`, `ConsultationAmendment`, `Patient` merge) + services + UI identity banner & allergy warning + automated safety tests.
5. **Step 5:** Practicing clinician review & sign-off pass against synthetic records before updating any hazard status from `UNVALIDATED` -> `VALIDATED`.
