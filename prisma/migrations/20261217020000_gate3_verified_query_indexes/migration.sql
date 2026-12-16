-- Gate 3 EXPLAIN (ANALYZE, BUFFERS)-verified additive query indexes.
-- Note: pg_trgm GIN indexes on Patient were benchmarked on 5,000 rows and
-- intentionally omitted at current scale due to 2.9x insert overhead (0.10ms -> 0.29ms)
-- and 728 kB index weight while planner selected Seq Scan (cost 213.91 < 347.05).

CREATE INDEX IF NOT EXISTS "Patient_createdAt_idx"
  ON "Patient" ("createdAt" DESC);

CREATE INDEX IF NOT EXISTS "Appointment_scheduledAt_idx"
  ON "Appointment" ("scheduledAt" DESC);

CREATE INDEX IF NOT EXISTS "Admission_attendingDoctorId_admissionAt_idx"
  ON "Admission" ("attendingDoctorId", "admissionAt" DESC);

CREATE INDEX IF NOT EXISTS "Bill_createdAt_idx"
  ON "Bill" ("createdAt" DESC);

CREATE INDEX IF NOT EXISTS "idx_bill_open_balance"
  ON "Bill" ("balancePaise")
  WHERE "balancePaise" > 0;

CREATE INDEX IF NOT EXISTS "Discharge_dischargeAt_idx"
  ON "Discharge" ("dischargeAt" DESC);

CREATE INDEX IF NOT EXISTS "AuditLog_createdAt_idx"
  ON "AuditLog" ("createdAt" DESC);
