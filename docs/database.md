# Database Architecture (`database.md`)

## 1. Database Technology
- **Engine:** PostgreSQL 16+
- **ORM & Migrations:** Prisma (`prisma/schema.prisma`, `prisma/migrations/`)
- **Currency Representation:** All monetary amounts stored as **integer paise** (`100 paise = ₹1.00`); tax rates stored in **basis points** (`bps`, e.g., `500` = `5.00%`).

## 2. Entity Definitions & Key Fields

### `User`
- `id` (String, CUID PK)
- `name` (String)
- `email` (String, Unique)
- `passwordHash` (String)
- `role` (Enum: `ADMIN | RECEPTION | DOCTOR`)
- `active` (Boolean, default `true`)
- `createdAt`, `updatedAt` (DateTime)

### `Doctor`
- `id` (String, CUID PK)
- `userId` (String?, Unique FK -> `User.id`, links Doctor login account)
- `name` (String)
- `department` (String, indexed)
- `speciality` (String)
- `phone` (String)
- `email` (String)
- `availability` (String, e.g. `"Mon-Sat 09:00-17:00"`)
- `consultationFeePaise` (Int, default `50000`)
- `active` (Boolean, default `true`)
- `createdAt`, `updatedAt` (DateTime)

### `Patient`
- `id` (String, CUID PK)
- `uhid` (String, Unique, format `HIMS-YYYY-NNNNN`)
- `fullName` (String, indexed)
- `dateOfBirth` (DateTime?, optional)
- `ageYears` (Int, `>= 0`)
- `gender` (Enum: `MALE | FEMALE | OTHER`)
- `phone` (String, indexed)
- `address` (String)
- `emergencyContactName` (String)
- `emergencyContactPhone` (String)
- `createdAt`, `updatedAt` (DateTime)
- **Duplicate Prevention:** Application checks exact `(normalized fullName, normalized phone)` uniqueness on create (`409 Conflict` unless distinct patient confirmed/updated).

### `UhidCounter` / `BillCounter`
- `year` (Int, PK) + `lastNumber` (Int) — incremented atomically inside `prisma.$transaction` to guarantee collision-free UHIDs (`HIMS-2026-00001`) and bill numbers (`BILL-2026-00001`).

### `Appointment`
- `id` (String, CUID PK)
- `patientId` (FK -> `Patient.id`, indexed)
- `doctorId` (FK -> `Doctor.id`, indexed)
- `department` (String)
- `scheduledAt` (DateTime, normalized to minute precision, indexed)
- `reason` (String)
- `status` (Enum: `BOOKED | CONFIRMED | CHECKED_IN | COMPLETED | CANCELLED`)
- `createdById` (FK -> `User.id`)
- `createdAt`, `updatedAt` (DateTime)

### `Consultation` & `PrescriptionItem`
- `Consultation`: `id` (PK), `appointmentId` (Unique FK -> `Appointment.id`), `patientId` (FK -> `Patient.id`), `doctorId` (FK -> `Doctor.id`), `symptoms` (String), `diagnosis` (String), `notes` (String), `advice` (String), `createdAt`, `updatedAt`.
- `PrescriptionItem`: `id` (PK), `consultationId` (FK -> `Consultation.id`, `onDelete: Cascade`), `medicineName` (String), `dosage` (String), `frequency` (String), `duration` (String), `instructions` (String?).

### `Ward` & `Bed`
- `Ward`: `id` (PK), `name` (Unique), `type` (Enum: `GENERAL | SEMI_PRIVATE | PRIVATE | ICU | EMERGENCY`), `description` (String?), `dailyRatePaise` (Int), `createdAt`, `updatedAt`.
- `Bed`: `id` (PK), `wardId` (FK -> `Ward.id`), `roomNumber` (String), `bedNumber` (String), `type` (Enum: `GENERAL | SEMI_PRIVATE | PRIVATE | ICU`), `status` (Enum: `AVAILABLE | OCCUPIED | CLEANING | MAINTENANCE`, indexed), `dailyRatePaise` (Int), `createdAt`, `updatedAt`.
- **Unique Constraint:** `@@unique([wardId, bedNumber])`.

### `Admission`
- `id` (String, CUID PK)
- `patientId` (FK -> `Patient.id`, indexed)
- `attendingDoctorId` (FK -> `Doctor.id`, indexed)
- `bedId` (FK -> `Bed.id`, indexed)
- `department` (String)
- `admissionAt` (DateTime)
- `reason` (String)
- `status` (Enum: `ADMITTED | DISCHARGED`, indexed)
- `createdById` (FK -> `User.id`)
- `createdAt`, `updatedAt` (DateTime)

### `Bill`, `BillItem`, `Payment`
- `Bill`: `id` (PK), `billNumber` (Unique), `patientId` (FK -> `Patient.id`), `admissionId` (Unique FK -> `Admission.id` nullable), `appointmentId` (Unique FK -> `Appointment.id` nullable), `subtotalPaise` (Int), `discountPaise` (Int, default `0`), `taxRateBps` (Int, default `0`), `taxPaise` (Int, default `0`), `grandTotalPaise` (Int), `amountPaidPaise` (Int, default `0`), `balancePaise` (Int), `paymentStatus` (Enum: `UNPAID | PARTIALLY_PAID | PAID`), `createdAt`, `updatedAt`.
- `BillItem`: `id` (PK), `billId` (FK -> `Bill.id`, `onDelete: Cascade`), `category` (Enum: `CONSULTATION | ROOM_BED | PROCEDURE | LABORATORY | PHARMACY | OTHER`), `description` (String), `quantity` (Int), `unitPricePaise` (Int), `totalPaise` (Int), `createdAt`.
- `Payment`: `id` (PK), `billId` (FK -> `Bill.id`), `amountPaise` (Int), `mode` (Enum: `CASH | CARD | UPI | BANK_TRANSFER | INSURANCE`), `reference` (String?), `paidAt` (DateTime), `recordedById` (FK -> `User.id`), `createdAt`.

### `Discharge` & `AuditLog`
- `Discharge`: `id` (PK), `admissionId` (Unique FK -> `Admission.id`), `dischargedById` (FK -> `User.id`), `dischargeAt` (DateTime), `diagnosis` (String), `summary` (String), `advice` (String), `followUp` (String?), `finalStatus` (String, `"DISCHARGED"`), `adminOverrideUsed` (Boolean, default `false`), `overrideReason` (String?), `overrideById` (FK -> `User.id`?), `createdAt`.
- `AuditLog`: `id` (PK), `actorUserId` (FK -> `User.id`), `action` (String), `entityType` (String), `entityId` (String), `details` (Json), `createdAt`.

## 3. PostgreSQL Partial Unique Indexes & Constraints
Added in Prisma SQL migration to guarantee race-condition safety:
```sql
CREATE UNIQUE INDEX uniq_doctor_active_appointment_slot
  ON "Appointment" ("doctorId", "scheduledAt")
  WHERE "status" <> 'CANCELLED';

CREATE UNIQUE INDEX uniq_active_admission_bed
  ON "Admission" ("bedId")
  WHERE "status" = 'ADMITTED';

CREATE UNIQUE INDEX uniq_active_admission_patient
  ON "Admission" ("patientId")
  WHERE "status" = 'ADMITTED';
```

Added in `20261216000000_financial_check_constraints` (additive SQL migration) plus canonical `SELECT ... FOR UPDATE` row locking (`Bill -> Admission -> Bed` order via `src/lib/db-locks.ts`):
- `BillItem`: `quantity >= 1`, `unitPricePaise >= 0`, `totalPaise = quantity * unitPricePaise`
- `Bill`: `subtotalPaise >= 0`, `0 <= discountPaise <= subtotalPaise`, `0 <= taxRateBps <= 10000`, `taxPaise >= 0`, `grandTotalPaise = subtotalPaise - discountPaise + taxPaise`, `0 <= amountPaidPaise <= grandTotalPaise`, `balancePaise = grandTotalPaise - amountPaidPaise`
- `Payment`: `amountPaise > 0`
- `Discharge`: `adminOverrideUsed = false OR length(trim(coalesce(overrideReason, ''))) >= 10`

## 4. Monetary Single Source of Truth Formula
All calculations run inside `prisma.$transaction`:
1. `totalPaise = quantity * unitPricePaise`
2. `subtotalPaise = SUM(BillItem.totalPaise)`
3. `taxablePaise = MAX(0, subtotalPaise - discountPaise)`
4. `taxPaise = FLOOR((taxablePaise * taxRateBps + 5000) / 10000)` (pure integer half-up rounding)
5. `grandTotalPaise = taxablePaise + taxPaise`
6. `amountPaidPaise = SUM(Payment.amountPaise)`
7. `balancePaise = MAX(0, grandTotalPaise - amountPaidPaise)`
8. `paymentStatus = amountPaidPaise === 0 ? 'UNPAID' : (balancePaise === 0 ? 'PAID' : 'PARTIALLY_PAID')`

## 5. Seed Data & Reset Plan (`prisma/seed.ts`, `scripts/reset-demo.ts`)
Shared idempotent seed builder (`prisma/seed-data.ts`) generating purely synthetic demo data:
- **Users (4 Demo Accounts):** `admin@hims.demo` (`ADMIN`), `reception@hims.demo` (`RECEPTION`), `dr.sharma@hims.demo` (`DOCTOR`, linked to Dr. Aarav Sharma), `dr.iyer@hims.demo` (`DOCTOR`, linked to Dr. Meera Iyer).
- **Doctors (4):** Cardiology, General Medicine, Orthopedics, Pediatrics.
- **Wards (3) & Beds (10):** General Ward (4 beds, `₹1,500/day`), Semi-Private Ward (3 beds, `₹3,000/day`), ICU (3 beds, `₹6,500/day`) — mix of `AVAILABLE` (7), `OCCUPIED` (1 with pre-seeded active admission & partially paid bill `BILL-YYYY-00001`), `CLEANING` (1), and `MAINTENANCE` (1).
- **Sample Patients (4) & IST Appointments (2):** Realistic synthetic baseline ready for walkthroughs and E2E verification.
- **Clean Reset (`ALLOW_DEMO_RESET=true npm run db:reset-demo`):** `scripts/reset-demo.ts` validates `assertSafeDemoReset` (refuses `NODE_ENV=production` and requires `CONFIRM_DB_HOST=<hostname>` for non-local database URLs), runs FK-ordered deletes inside `prisma.$transaction`, and re-invokes `seedDemoDatabase(prisma)` to restore the clean baseline.
