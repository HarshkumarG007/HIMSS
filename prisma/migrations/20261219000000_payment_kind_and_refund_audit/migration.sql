-- Increment 2 (I2.1): Audited refunds via PaymentKind (PAYMENT | REFUND) & DB CHECK guards
CREATE TYPE "PaymentKind" AS ENUM ('PAYMENT', 'REFUND');

ALTER TABLE "Payment"
  ADD COLUMN IF NOT EXISTS "kind" "PaymentKind" NOT NULL DEFAULT 'PAYMENT',
  ADD COLUMN IF NOT EXISTS "reason" TEXT;

CREATE INDEX IF NOT EXISTS "Payment_billId_kind_idx" ON "Payment"("billId", "kind");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Payment_refund_reason_required'
  ) THEN
    ALTER TABLE "Payment"
      ADD CONSTRAINT "Payment_refund_reason_required"
      CHECK ("kind" = 'PAYMENT'::"PaymentKind" OR length(trim(coalesce("reason", ''))) >= 5);
  END IF;
END $$;
