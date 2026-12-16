-- Milestone 01: Additive idempotency support for Payment creation
-- Backward compatible with existing payments (nullable idempotencyKey & requestHash).
-- Multiple NULL idempotencyKey rows on a bill remain allowed; non-null keys are strictly unique per billId.

ALTER TABLE "Payment"
  ADD COLUMN IF NOT EXISTS "idempotencyKey" VARCHAR(128),
  ADD COLUMN IF NOT EXISTS "requestHash" VARCHAR(64);

CREATE UNIQUE INDEX IF NOT EXISTS "Payment_billId_idempotencyKey_key"
  ON "Payment"("billId", "idempotencyKey");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Payment_idempotency_key_len'
  ) THEN
    ALTER TABLE "Payment"
      ADD CONSTRAINT "Payment_idempotency_key_len"
      CHECK (
        "idempotencyKey" IS NULL
        OR (
          char_length(btrim("idempotencyKey")) BETWEEN 8 AND 128
          AND "idempotencyKey" !~ '\s'
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Payment_request_hash_present'
  ) THEN
    ALTER TABLE "Payment"
      ADD CONSTRAINT "Payment_request_hash_present"
      CHECK (
        "idempotencyKey" IS NULL
        OR ("requestHash" IS NOT NULL AND char_length("requestHash") = 64)
      );
  END IF;
END $$;
