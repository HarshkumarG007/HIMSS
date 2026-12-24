-- Slice 3: Granular Hospital Staff Roles (additive PostgreSQL enum values).
-- Existing roles ADMIN, RECEPTION, DOCTOR and all existing rows remain untouched.
--
-- Security Invariant:
--   PRIVACY_OFFICER receives ZERO standing clinical-record or MentalHealthNote read
--   permissions; MentalHealthNote RLS continues checking app.current_doctor_id only.
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'NURSE';
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'PHARMACIST';
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'LAB_TECH';
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'BILLING_CLERK';
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'PRIVACY_OFFICER';
