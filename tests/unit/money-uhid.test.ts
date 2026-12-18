import { describe, expect, it } from "vitest";
import {
  calculateBillTotals,
  computeLineTotalPaise,
  formatPaiseToInr,
  MAX_LINE_ITEM_PAISE,
  MAX_PAISE_INT4,
  percentToBps,
  rupeesInputToPaise,
  rupeesToPaise,
} from "@/lib/money";
import {
  formatBillNumber,
  formatUhid,
  nextBillSequence,
  nextUhidSequence,
} from "@/lib/uhid";
import type { Prisma } from "@/generated/prisma/client";
import { assertRole } from "@/lib/rbac";

describe("UHID and Bill number formatting", () => {
  it("formats UHID with 5-digit zero padding up to 99,999", () => {
    expect(formatUhid(2026, 1)).toBe("HIMS-2026-00001");
    expect(formatUhid(2026, 42)).toBe("HIMS-2026-00042");
    expect(formatUhid(2030, 99_999)).toBe("HIMS-2030-99999");
  });

  it("formats bill numbers with 5-digit zero padding up to 99,999", () => {
    expect(formatBillNumber(2026, 7)).toBe("BILL-2026-00007");
    expect(formatBillNumber(2030, 99_999)).toBe("BILL-2030-99999");
  });

  it("rejects non-positive and >99999 sequence numbers", () => {
    expect(() => formatUhid(2026, 0)).toThrow();
    expect(() => formatUhid(2026, 100_000)).toThrow(/5-digit/i);
    expect(() => formatBillNumber(2026, -1)).toThrow();
    expect(() => formatBillNumber(2026, 100_000)).toThrow(/5-digit/i);
  });

  it("reads positive per-year sequence values and rejects empty/overflow sequence responses", async () => {
    const mockTx = {
      $queryRaw: async (strings: TemplateStringsArray) => {
        const sql = strings.join("?");
        if (sql.includes("next_uhid_seq")) return [{ seq: BigInt(107) }];
        if (sql.includes("next_bill_seq")) return [{ seq: 24 }];
        return [{ seq: 0 }];
      },
    } as unknown as Prisma.TransactionClient;

    await expect(nextUhidSequence(mockTx, 2026)).resolves.toBe(107);
    await expect(nextBillSequence(mockTx, 2026)).resolves.toBe(24);

    const badTx = {
      $queryRaw: async () => [{ seq: 0 }],
    } as unknown as Prisma.TransactionClient;
    await expect(nextUhidSequence(badTx, 2026)).rejects.toThrow(/positive UHID/);
    await expect(nextBillSequence(badTx, 2026)).rejects.toThrow(/positive Bill/);

    const overflowTx = {
      $queryRaw: async () => [{ seq: 100_000 }],
    } as unknown as Prisma.TransactionClient;
    await expect(nextUhidSequence(overflowTx, 2026)).rejects.toThrow(/5-digit/);
  });
});

describe("Monetary calculations in integer paise", () => {
  it("computes line totals accurately", () => {
    expect(computeLineTotalPaise(3, 150000)).toBe(450000);
  });

  it("calculates subtotal, discount, tax, grandTotal, paid, balance, and status", () => {
    const result = calculateBillTotals({
      itemTotalsPaise: [450000, 50000, 125000], // ₹6,250.00
      discountPaise: 25000, // ₹250.00
      taxRateBps: 500, // 5%
      paymentAmountsPaise: [200000], // ₹2,000.00
    });

    expect(result.subtotalPaise).toBe(625000);
    expect(result.taxPaise).toBe(30000); // 5% of 600000
    expect(result.grandTotalPaise).toBe(630000);
    expect(result.amountPaidPaise).toBe(200000);
    expect(result.balancePaise).toBe(430000);
    expect(result.paymentStatus).toBe("PARTIALLY_PAID");
  });

  it("marks bill UNPAID when zero paid and PAID when fully settled", () => {
    const unpaid = calculateBillTotals({
      itemTotalsPaise: [50000],
      discountPaise: 0,
      taxRateBps: 0,
      paymentAmountsPaise: [],
    });
    expect(unpaid.paymentStatus).toBe("UNPAID");
    expect(unpaid.balancePaise).toBe(50000);

    const paid = calculateBillTotals({
      itemTotalsPaise: [50000],
      discountPaise: 0,
      taxRateBps: 0,
      paymentAmountsPaise: [20000, 30000],
    });
    expect(paid.paymentStatus).toBe("PAID");
    expect(paid.balancePaise).toBe(0);
  });

  it("marks zero-total zero-paid bills NO_CHARGE and enforces CREDIT_BALANCE_REQUIRES_REFUND in recalculation mode", () => {
    const noCharge = calculateBillTotals({
      itemTotalsPaise: [],
      discountPaise: 0,
      taxRateBps: 500,
      paymentAmountsPaise: [],
    });
    expect(noCharge.grandTotalPaise).toBe(0);
    expect(noCharge.paymentStatus).toBe("NO_CHARGE");

    expect(() =>
      calculateBillTotals({
        itemTotalsPaise: [40_000],
        discountPaise: 0,
        taxRateBps: 0,
        paymentAmountsPaise: [60_000],
        onExistingPaidExceedsGrandTotal: "REFUND_REQUIRED",
      })
    ).toThrow(/Refund/);
  });

  it("rejects discount exceeding subtotal and overpayment", () => {
    expect(() =>
      calculateBillTotals({
        itemTotalsPaise: [10000],
        discountPaise: 20000,
        taxRateBps: 0,
        paymentAmountsPaise: [],
      })
    ).toThrow(/Discount cannot exceed/);

    expect(() =>
      calculateBillTotals({
        itemTotalsPaise: [10000],
        discountPaise: 0,
        taxRateBps: 0,
        paymentAmountsPaise: [15000],
      })
    ).toThrow(/cannot exceed grand total/);
  });

  it("formats INR and parses decimal rupees & tax strings without float drift", () => {
    expect(formatPaiseToInr(630000)).toBe("₹6,300.00");
    expect(rupeesInputToPaise(19.99)).toBe(1999);
    expect(rupeesToPaise("19.99")).toBe(1999);
    expect(rupeesToPaise("1,250.5")).toBe(125050);
    expect(rupeesToPaise("0")).toBe(0);
    expect(rupeesToPaise(".50")).toBe(50);
    expect(() => rupeesToPaise("12.345")).toThrow(/at most 2 decimal/);
    expect(() => rupeesToPaise("-10")).toThrow(/non-negative/);
    expect(() => rupeesToPaise("abc")).toThrow(/non-negative/);
    expect(percentToBps("5")).toBe(500);
    expect(percentToBps("2.5")).toBe(250);
    expect(() => percentToBps("120")).toThrow(/between 0 and 100/);

    // Half-up tax rounding check: 10 paise * 500 bps = 5000 / 10000 = 0.5 -> rounds half-up to 1 paisa
    const halfUp = calculateBillTotals({
      itemTotalsPaise: [10],
      discountPaise: 0,
      taxRateBps: 500,
      paymentAmountsPaise: [],
    });
    expect(halfUp.taxPaise).toBe(1);
    expect(halfUp.grandTotalPaise).toBe(11);
  });

  it("enforces INT4 / line-item overflow bounds cleanly", () => {
    expect(() => computeLineTotalPaise(1000, 100_000_000)).toThrow(
      /supported maximum limit/i
    );
    expect(computeLineTotalPaise(10, MAX_LINE_ITEM_PAISE / 10)).toBe(
      MAX_LINE_ITEM_PAISE
    );
    expect(() =>
      calculateBillTotals({
        itemTotalsPaise: [MAX_LINE_ITEM_PAISE, MAX_LINE_ITEM_PAISE, MAX_LINE_ITEM_PAISE],
        discountPaise: 0,
        taxRateBps: 0,
        paymentAmountsPaise: [],
      })
    ).toThrow(/maximum supported integer/i);
    expect(() =>
      calculateBillTotals({
        itemTotalsPaise: [MAX_PAISE_INT4],
        discountPaise: 0,
        taxRateBps: 500,
        paymentAmountsPaise: [],
      })
    ).toThrow(/maximum supported integer/i);
  });
});

describe("RBAC assertions", () => {
  it("throws 401 when user is missing or inactive", () => {
    expect(() => assertRole(null, ["ADMIN"])).toThrow(/Authentication/);
    expect(() =>
      assertRole(
        {
          id: "u1",
          name: "Inactive",
          email: "x@hims.demo",
          role: "ADMIN",
          active: false,
        },
        ["ADMIN"]
      )
    ).toThrow(/Authentication/);
  });

  it("throws 403 when role is not allowed", () => {
    expect(() =>
      assertRole(
        {
          id: "u2",
          name: "Rec",
          email: "rec@hims.demo",
          role: "RECEPTION",
          active: true,
        },
        ["ADMIN"]
      )
    ).toThrow(/not authorized/);
  });
});
