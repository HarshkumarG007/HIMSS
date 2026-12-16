-- Additive financial and clinical state integrity CHECK constraints

-- BillItem invariants
ALTER TABLE "BillItem"
  ADD CONSTRAINT "BillItem_quantity_positive" CHECK ("quantity" >= 1),
  ADD CONSTRAINT "BillItem_unit_price_nonneg" CHECK ("unitPricePaise" >= 0),
  ADD CONSTRAINT "BillItem_total_matches" CHECK ("totalPaise" = "quantity" * "unitPricePaise");

-- Bill monetary consistency invariants
ALTER TABLE "Bill"
  ADD CONSTRAINT "Bill_subtotal_nonneg" CHECK ("subtotalPaise" >= 0),
  ADD CONSTRAINT "Bill_discount_bounds" CHECK ("discountPaise" >= 0 AND "discountPaise" <= "subtotalPaise"),
  ADD CONSTRAINT "Bill_tax_rate_bounds" CHECK ("taxRateBps" >= 0 AND "taxRateBps" <= 10000),
  ADD CONSTRAINT "Bill_tax_nonneg" CHECK ("taxPaise" >= 0),
  ADD CONSTRAINT "Bill_grand_total_formula" CHECK ("grandTotalPaise" = "subtotalPaise" - "discountPaise" + "taxPaise"),
  ADD CONSTRAINT "Bill_amount_paid_bounds" CHECK ("amountPaidPaise" >= 0 AND "amountPaidPaise" <= "grandTotalPaise"),
  ADD CONSTRAINT "Bill_balance_formula" CHECK ("balancePaise" = "grandTotalPaise" - "amountPaidPaise");

-- Payment invariants
ALTER TABLE "Payment"
  ADD CONSTRAINT "Payment_amount_positive" CHECK ("amountPaise" > 0);

-- Audited Admin override invariant on Discharge
ALTER TABLE "Discharge"
  ADD CONSTRAINT "Discharge_override_reason_required" CHECK (
    "adminOverrideUsed" = false
    OR length(trim(coalesce("overrideReason", ''))) >= 10
  );
