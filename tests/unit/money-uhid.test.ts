import { describe, expect, it } from "vitest";
import {
  calculateBillTotals,
  computeLineTotalPaise,
  formatPaiseToInr,
  rupeesInputToPaise,
} from "@/lib/money";
import { formatBillNumber, formatUhid } from "@/lib/uhid";
import { assertRole } from "@/lib/rbac";

describe("UHID and Bill number formatting", () => {
  it("formats UHID with 5-digit zero padding", () => {
    expect(formatUhid(2026, 1)).toBe("HIMS-2026-00001");
    expect(formatUhid(2026, 42)).toBe("HIMS-2026-00042");
  });

  it("formats bill numbers with 5-digit zero padding", () => {
    expect(formatBillNumber(2026, 7)).toBe("BILL-2026-00007");
  });

  it("rejects non-positive sequence numbers", () => {
    expect(() => formatUhid(2026, 0)).toThrow();
    expect(() => formatBillNumber(2026, -1)).toThrow();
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

  it("formats INR and converts rupees safely", () => {
    expect(formatPaiseToInr(630000)).toBe("₹6,300.00");
    expect(rupeesInputToPaise(19.99)).toBe(1999);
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
