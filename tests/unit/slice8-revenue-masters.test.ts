import { describe, expect, it } from "vitest";
import { computeExpectedShiftCashPaise } from "@/services/revenue-masters-service";
import { closeCashShiftSchema, createTariffItemSchema } from "@/validators/revenue-masters";

describe("Slice 8 — Revenue Masters, TPA Claims & Cash-Drawer Math", () => {
  it("computes expected drawer cash strictly from opening float + CASH payments - refunds", () => {
    const expected = computeExpectedShiftCashPaise(200_000, [
      { kind: "PAYMENT", amountPaise: 150_000 },
      { kind: "PAYMENT", amountPaise: 50_000 },
      { kind: "REFUND", amountPaise: 25_000 },
    ]);
    expect(expected).toBe(375_000);
  });

  it("enforces non-negative tariffs, GST bounds, and strict close-shift validation", () => {
    expect(() =>
      createTariffItemSchema.parse({
        code: "OPD",
        category: "CONSULTATION",
        description: "Test",
        unitPricePaise: -10,
      })
    ).toThrow();
    expect(() =>
      createTariffItemSchema.parse({
        code: "OPD",
        category: "CONSULTATION",
        description: "Test",
        unitPricePaise: 1000,
        gstRateBps: 5000,
      })
    ).toThrow();
    expect(closeCashShiftSchema.parse({ countedCashPaise: 200_000 }).countedCashPaise).toBe(200_000);
  });
});
