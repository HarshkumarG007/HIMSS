-- Batch 1 (B1.3): Add PaymentStatus.NO_CHARGE enum value in its own committed transaction
-- so subsequent DML updates in migration 20261218020000 never hit SQLSTATE 55P04.
ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'NO_CHARGE';
