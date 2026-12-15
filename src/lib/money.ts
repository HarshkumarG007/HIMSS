import { unprocessable } from "./errors";

export type ComputedPaymentStatus = "UNPAID" | "PARTIALLY_PAID" | "PAID";

export interface BillCalculationInput {
  itemTotalsPaise: number[];
  discountPaise: number;
  taxRateBps: number;
  paymentAmountsPaise: number[];
}

export interface BillCalculationResult {
  subtotalPaise: number;
  discountPaise: number;
  taxRateBps: number;
  taxPaise: number;
  grandTotalPaise: number;
  amountPaidPaise: number;
  balancePaise: number;
  paymentStatus: ComputedPaymentStatus;
}

export function computeLineTotalPaise(
  quantity: number,
  unitPricePaise: number
): number {
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw unprocessable("Quantity must be a positive integer");
  }
  if (!Number.isInteger(unitPricePaise) || unitPricePaise < 0) {
    throw unprocessable("Unit price must be a non-negative integer (paise)");
  }
  return quantity * unitPricePaise;
}

export function calculateBillTotals(
  input: BillCalculationInput
): BillCalculationResult {
  const { itemTotalsPaise, discountPaise, taxRateBps, paymentAmountsPaise } =
    input;

  if (!Number.isInteger(discountPaise) || discountPaise < 0) {
    throw unprocessable("Discount must be a non-negative integer (paise)");
  }
  if (!Number.isInteger(taxRateBps) || taxRateBps < 0 || taxRateBps > 10000) {
    throw unprocessable("Tax rate must be between 0 and 10000 basis points");
  }

  const subtotalPaise = itemTotalsPaise.reduce((sum, val) => {
    if (!Number.isInteger(val) || val < 0) {
      throw unprocessable("Bill item total must be non-negative integer paise");
    }
    return sum + val;
  }, 0);

  if (discountPaise > subtotalPaise) {
    throw unprocessable(
      "Discount cannot exceed bill subtotal",
      "DISCOUNT_EXCEEDS_SUBTOTAL"
    );
  }

  const taxablePaise = subtotalPaise - discountPaise;
  const taxPaise = Math.round((taxablePaise * taxRateBps) / 10000);
  const grandTotalPaise = taxablePaise + taxPaise;

  const amountPaidPaise = paymentAmountsPaise.reduce((sum, val) => {
    if (!Number.isInteger(val) || val <= 0) {
      throw unprocessable("Payment amount must be positive integer paise");
    }
    return sum + val;
  }, 0);

  if (amountPaidPaise > grandTotalPaise) {
    throw unprocessable(
      "Total paid amount cannot exceed grand total",
      "OVERPAYMENT_NOT_ALLOWED"
    );
  }

  const balancePaise = grandTotalPaise - amountPaidPaise;
  const paymentStatus: ComputedPaymentStatus =
    amountPaidPaise === 0
      ? "UNPAID"
      : balancePaise === 0
        ? "PAID"
        : "PARTIALLY_PAID";

  return {
    subtotalPaise,
    discountPaise,
    taxRateBps,
    taxPaise,
    grandTotalPaise,
    amountPaidPaise,
    balancePaise,
    paymentStatus,
  };
}

export function formatPaiseToInr(paise: number): string {
  const rupees = (paise / 100).toFixed(2);
  const [intPart, decPart] = rupees.split(".");
  const formattedInt = Number(intPart).toLocaleString("en-IN");
  return `₹${formattedInt}.${decPart}`;
}

export function rupeesInputToPaise(value: number): number {
  if (!Number.isFinite(value) || value < 0) {
    throw unprocessable("Amount in rupees must be a non-negative finite number");
  }
  return Math.round(value * 100);
}
