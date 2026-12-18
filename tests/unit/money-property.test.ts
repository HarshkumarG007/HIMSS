import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import {
  calculateBillTotals,
  computeLineTotalPaise,
  derivePaymentCreditSummary,
  MAX_LINE_ITEM_PAISE,
  MAX_PAISE_INT4,
  percentToBps,
  rupeesToPaise,
} from "@/lib/money";

describe("Step 1 — Property-based invariants for integer-paise math (fast-check)", () => {
  it("computes exact line totals inside bounds and rejects integer overflows consistently", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 10_000 }),
        fc.integer({ min: 0, max: 100_000 }),
        (quantity, unitPricePaise) => {
          const expected = quantity * unitPricePaise;
          expect(computeLineTotalPaise(quantity, unitPricePaise)).toBe(expected);
        }
      ),
      { numRuns: 200 }
    );

    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 10_000 }),
        fc.integer({
          min: Math.floor(MAX_LINE_ITEM_PAISE / 2) + 1,
          max: MAX_LINE_ITEM_PAISE,
        }),
        (quantity, unitPricePaise) => {
          expect(() => computeLineTotalPaise(quantity, unitPricePaise)).toThrow(
            /supported maximum limit/i
          );
        }
      ),
      { numRuns: 50 }
    );
  });

  it("preserves additive subtotal, discount bounds, half-up GST, balance identity, and status partitioning", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 2_000_000 }), { minLength: 0, maxLength: 15 }),
        fc.integer({ min: 0, max: 10_000 }),
        fc.integer({ min: 0, max: 1000 }), // permille of subtotal for discount (0..1000 = 0..100%)
        fc.integer({ min: 0, max: 1000 }), // permille of grandTotal for payment split
        (items, taxRateBps, discountPermille, payPermille) => {
          const subtotal = items.reduce((acc, v) => acc + v, 0);
          const discountPaise = Math.floor((subtotal * discountPermille) / 1000);
          const taxable = subtotal - discountPaise;
          const expectedTax = Math.floor((taxable * taxRateBps + 5000) / 10000);
          const expectedGrandTotal = taxable + expectedTax;

          if (expectedGrandTotal > MAX_PAISE_INT4) {
            return;
          }

          const paid = Math.floor((expectedGrandTotal * payPermille) / 1000);
          const payments = paid > 0 ? [paid] : [];

          const res = calculateBillTotals({
            itemTotalsPaise: items,
            discountPaise,
            taxRateBps,
            paymentAmountsPaise: payments,
          });

          expect(res.subtotalPaise).toBe(subtotal);
          expect(res.discountPaise).toBe(discountPaise);
          expect(res.taxRateBps).toBe(taxRateBps);
          expect(res.taxPaise).toBe(expectedTax);
          expect(res.grandTotalPaise).toBe(expectedGrandTotal);
          expect(res.amountPaidPaise).toBe(paid);
          expect(res.balancePaise).toBe(expectedGrandTotal - paid);

          if (expectedGrandTotal === 0 && paid === 0) {
            expect(res.paymentStatus).toBe("NO_CHARGE");
          } else if (paid === 0) {
            expect(res.paymentStatus).toBe("UNPAID");
          } else if (paid === expectedGrandTotal) {
            expect(res.paymentStatus).toBe("PAID");
          } else {
            expect(res.paymentStatus).toBe("PARTIALLY_PAID");
          }

          if (res.paymentStatus === "NO_CHARGE") {
            expect(res.grandTotalPaise).toBe(0);
            expect(res.amountPaidPaise).toBe(0);
            expect(res.balancePaise).toBe(0);
          }
        }
      ),
      { numRuns: 300 }
    );
  });

  it("never produces NO_CHARGE with positive payments (zero-item or 100%-discounted bills always throw instead)", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.constant({ items: [] as number[], discount: 0 }),
          fc.integer({ min: 100, max: 1_000_000 }).map((amt) => ({
            items: [amt],
            discount: amt,
          }))
        ),
        fc.integer({ min: 0, max: 2800 }),
        fc.array(fc.integer({ min: 1, max: 500_000 }), { minLength: 1, maxLength: 4 }),
        ({ items, discount }, taxRateBps, paymentAmountsPaise) => {
          const base = calculateBillTotals({
            itemTotalsPaise: items,
            discountPaise: discount,
            taxRateBps,
            paymentAmountsPaise: [],
          });
          expect(base.grandTotalPaise).toBe(0);
          expect(base.paymentStatus).toBe("NO_CHARGE");

          expect(() =>
            calculateBillTotals({
              itemTotalsPaise: items,
              discountPaise: discount,
              taxRateBps,
              paymentAmountsPaise,
            })
          ).toThrow(/cannot exceed grand total/i);

          expect(() =>
            calculateBillTotals({
              itemTotalsPaise: items,
              discountPaise: discount,
              taxRateBps,
              paymentAmountsPaise,
              onExistingPaidExceedsGrandTotal: "REFUND_REQUIRED",
            })
          ).toThrow(/Refund/i);
        }
      ),
      { numRuns: 200 }
    );
  });

  it("enforces fail-closed OVERPAYMENT_NOT_ALLOWED and CREDIT_BALANCE_REQUIRES_REFUND above grand total", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 100, max: 1_000_000 }),
        fc.integer({ min: 0, max: 2800 }),
        fc.integer({ min: 1, max: 500_000 }),
        (itemTotal, taxRateBps, excess) => {
          const base = calculateBillTotals({
            itemTotalsPaise: [itemTotal],
            discountPaise: 0,
            taxRateBps,
            paymentAmountsPaise: [],
          });

          expect(() =>
            calculateBillTotals({
              itemTotalsPaise: [itemTotal],
              discountPaise: 0,
              taxRateBps,
              paymentAmountsPaise: [base.grandTotalPaise + excess],
            })
          ).toThrow(/exceed grand total/i);

          expect(() =>
            calculateBillTotals({
              itemTotalsPaise: [itemTotal],
              discountPaise: 0,
              taxRateBps,
              paymentAmountsPaise: [base.grandTotalPaise + excess],
              onExistingPaidExceedsGrandTotal: "REFUND_REQUIRED",
            })
          ).toThrow(/Refund/i);
        }
      ),
      { numRuns: 150 }
    );
  });

  it("parses exact decimal rupee and percentage strings without float drift", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 999_999 }),
        fc.integer({ min: 0, max: 99 }),
        (rupees, paisePart) => {
          const formatted = `${rupees}.${String(paisePart).padStart(2, "0")}`;
          expect(rupeesToPaise(formatted)).toBe(rupees * 100 + paisePart);
        }
      ),
      { numRuns: 200 }
    );

    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 99 }),
        fc.integer({ min: 0, max: 99 }),
        (pctInt, pctDec) => {
          const formatted = `${pctInt}.${String(pctDec).padStart(2, "0")}`;
          expect(percentToBps(formatted)).toBe(pctInt * 100 + pctDec);
        }
      ),
      { numRuns: 200 }
    );
  });

  it("derives net paid, refundable credit, and fail-closed REFUND_EXCEEDS_PAID across PaymentKind streams", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1_000, max: 1_000_000 }),
        fc.array(fc.integer({ min: 1, max: 100_000 }), { minLength: 1, maxLength: 5 }),
        fc.array(fc.integer({ min: 1, max: 50_000 }), { minLength: 0, maxLength: 4 }),
        (extraChargeBuffer, payments, candidateRefunds) => {
          const sumPay = payments.reduce((a, b) => a + b, 0);
          const itemTotal = sumPay + extraChargeBuffer;
          let runningRefunded = 0;
          const appliedRefunds: number[] = [];
          for (const r of candidateRefunds) {
            if (runningRefunded + r <= sumPay) {
              runningRefunded += r;
              appliedRefunds.push(r);
            }
          }

          const entries = [
            ...payments.map((amountPaise) => ({ amountPaise, kind: "PAYMENT" as const })),
            ...appliedRefunds.map((amountPaise) => ({ amountPaise, kind: "REFUND" as const })),
          ];
          const credit = derivePaymentCreditSummary(entries);
          expect(credit.grossCollectedPaise).toBe(sumPay);
          expect(credit.totalRefundedPaise).toBe(runningRefunded);
          expect(credit.netPaidPaise).toBe(sumPay - runningRefunded);
          expect(credit.refundablePaise).toBe(credit.netPaidPaise);

          const billResult = calculateBillTotals({
            itemTotalsPaise: [itemTotal],
            discountPaise: 0,
            taxRateBps: 0,
            paymentEntries: entries,
          });
          expect(billResult.amountPaidPaise).toBe(sumPay - runningRefunded);
          expect(billResult.balancePaise).toBe(itemTotal - (sumPay - runningRefunded));

          expect(() =>
            derivePaymentCreditSummary([
              ...entries,
              { amountPaise: credit.refundablePaise + 1, kind: "REFUND" },
            ])
          ).toThrow(/exceed/i);
        }
      ),
      { numRuns: 150 }
    );
  });
});
