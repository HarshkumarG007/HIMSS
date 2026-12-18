import { conflict, unprocessable } from "./errors";

export const MAX_PAISE_INT4 = 2_147_483_647;
export const MAX_LINE_ITEM_PAISE = 1_000_000_000;

export type ComputedPaymentStatus =
  | "NO_CHARGE"
  | "UNPAID"
  | "PARTIALLY_PAID"
  | "PAID";

export type PaymentEntryKind = "PAYMENT" | "REFUND";

export interface PaymentLedgerEntry {
  amountPaise: number;
  kind?: PaymentEntryKind;
}

export interface PaymentCreditSummary {
  grossCollectedPaise: number;
  totalRefundedPaise: number;
  netPaidPaise: number;
  refundablePaise: number;
}

export interface BillCalculationInput {
  itemTotalsPaise: number[];
  discountPaise: number;
  taxRateBps: number;
  paymentAmountsPaise?: readonly number[];
  paymentEntries?: readonly PaymentLedgerEntry[];
  onExistingPaidExceedsGrandTotal?: "OVERPAYMENT" | "REFUND_REQUIRED";
}

export interface BillCalculationResult {
  subtotalPaise: number;
  discountPaise: number;
  taxRateBps: number;
  taxPaise: number;
  grandTotalPaise: number;
  grossCollectedPaise: number;
  totalRefundedPaise: number;
  amountPaidPaise: number;
  refundablePaise: number;
  balancePaise: number;
  paymentStatus: ComputedPaymentStatus;
}

export function derivePaymentCreditSummary(
  entries: readonly PaymentLedgerEntry[]
): PaymentCreditSummary {
  let grossCollectedPaise = 0;
  let totalRefundedPaise = 0;

  for (const entry of entries) {
    const val = entry.amountPaise;
    const kind = entry.kind ?? "PAYMENT";
    if (!Number.isInteger(val) || val <= 0 || val > MAX_PAISE_INT4) {
      throw unprocessable("Payment amount must be valid positive integer paise");
    }
    if (kind === "REFUND") {
      const nextRefund = totalRefundedPaise + val;
      if (!Number.isSafeInteger(nextRefund) || nextRefund > MAX_PAISE_INT4) {
        throw unprocessable(
          "Total refund amount exceeds maximum supported integer amount",
          "BILL_TOTAL_OVERFLOW"
        );
      }
      totalRefundedPaise = nextRefund;
    } else {
      const nextPaid = grossCollectedPaise + val;
      if (!Number.isSafeInteger(nextPaid) || nextPaid > MAX_PAISE_INT4) {
        throw unprocessable(
          "Total paid amount exceeds maximum supported integer amount",
          "BILL_TOTAL_OVERFLOW"
        );
      }
      grossCollectedPaise = nextPaid;
    }
  }

  const netPaidPaise = grossCollectedPaise - totalRefundedPaise;
  if (netPaidPaise < 0) {
    throw unprocessable(
      "Refund total cannot exceed total collected payments",
      "REFUND_EXCEEDS_PAID"
    );
  }

  return {
    grossCollectedPaise,
    totalRefundedPaise,
    netPaidPaise,
    refundablePaise: netPaidPaise,
  };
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
  const totalPaise = quantity * unitPricePaise;
  if (
    !Number.isSafeInteger(totalPaise) ||
    totalPaise > MAX_LINE_ITEM_PAISE ||
    totalPaise > MAX_PAISE_INT4
  ) {
    throw unprocessable(
      "Bill item line total exceeds the supported maximum limit",
      "AMOUNT_OVERFLOW"
    );
  }
  return totalPaise;
}

export function calculateBillTotals(
  input: BillCalculationInput
): BillCalculationResult {
  const { itemTotalsPaise, discountPaise, taxRateBps } = input;
  const resolvedEntries: readonly PaymentLedgerEntry[] =
    input.paymentEntries ??
    (input.paymentAmountsPaise ?? []).map((amountPaise) => ({
      amountPaise,
      kind: "PAYMENT" as const,
    }));

  if (!Number.isInteger(discountPaise) || discountPaise < 0 || discountPaise > MAX_PAISE_INT4) {
    throw unprocessable("Discount must be a valid non-negative integer (paise)");
  }
  if (!Number.isInteger(taxRateBps) || taxRateBps < 0 || taxRateBps > 10000) {
    throw unprocessable("Tax rate must be between 0 and 10000 basis points");
  }

  const subtotalPaise = itemTotalsPaise.reduce((sum, val) => {
    if (!Number.isInteger(val) || val < 0 || val > MAX_PAISE_INT4) {
      throw unprocessable("Bill item total must be valid non-negative integer paise");
    }
    const next = sum + val;
    if (!Number.isSafeInteger(next) || next > MAX_PAISE_INT4) {
      throw unprocessable(
        "Bill subtotal exceeds maximum supported integer amount",
        "BILL_TOTAL_OVERFLOW"
      );
    }
    return next;
  }, 0);

  if (discountPaise > subtotalPaise) {
    throw unprocessable(
      "Discount cannot exceed bill subtotal",
      "DISCOUNT_EXCEEDS_SUBTOTAL"
    );
  }

  const taxablePaise = subtotalPaise - discountPaise;
  // Integer half-up division avoids intermediate floating-point rounding drift
  const taxPaise = Math.floor((taxablePaise * taxRateBps + 5000) / 10000);
  const grandTotalPaise = taxablePaise + taxPaise;
  if (!Number.isSafeInteger(grandTotalPaise) || grandTotalPaise > MAX_PAISE_INT4) {
    throw unprocessable(
      "Bill grand total exceeds maximum supported integer amount",
      "BILL_TOTAL_OVERFLOW"
    );
  }

  const {
    grossCollectedPaise,
    totalRefundedPaise,
    netPaidPaise: amountPaidPaise,
    refundablePaise,
  } = derivePaymentCreditSummary(resolvedEntries);

  if (amountPaidPaise > grandTotalPaise) {
    if (input.onExistingPaidExceedsGrandTotal === "REFUND_REQUIRED") {
      const shortfallPaise = amountPaidPaise - grandTotalPaise;
      throw conflict(
        `Cannot reduce bill total (${formatPaiseToInr(grandTotalPaise)}) below already collected payments (${formatPaiseToInr(amountPaidPaise)}). Refund ${formatPaiseToInr(shortfallPaise)} first.`,
        "CREDIT_BALANCE_REQUIRES_REFUND"
      );
    }
    throw unprocessable(
      "Total paid amount cannot exceed grand total",
      "OVERPAYMENT_NOT_ALLOWED"
    );
  }

  const balancePaise = grandTotalPaise - amountPaidPaise;
  const paymentStatus: ComputedPaymentStatus =
    grandTotalPaise === 0 && amountPaidPaise === 0
      ? "NO_CHARGE"
      : amountPaidPaise === 0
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
    grossCollectedPaise,
    totalRefundedPaise,
    amountPaidPaise,
    refundablePaise,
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

/**
 * Parses a decimal rupee string (up to 2 fractional digits) into integer paise
 * without using floating-point multiplication.
 */
export function rupeesToPaise(raw: string | number): number {
  const normalized = (typeof raw === "number"
    ? Number.isFinite(raw)
      ? raw.toString()
      : ""
    : raw
  )
    .trim()
    .replace(/,/g, "");

  if (normalized === "") {
    throw unprocessable("Amount in rupees cannot be empty");
  }

  const normalizedLeadingZero = normalized.startsWith(".")
    ? `0${normalized}`
    : normalized;

  if (!/^\d+(?:\.\d{1,2})?$/.test(normalizedLeadingZero)) {
    throw unprocessable(
      "Amount in rupees must be a non-negative number with at most 2 decimal places"
    );
  }

  const [whole, frac = ""] = normalizedLeadingZero.split(".");
  const paise = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  if (!Number.isSafeInteger(paise)) {
    throw unprocessable("Amount in rupees exceeds supported integer bounds");
  }
  return paise;
}

/**
 * Parses a percentage string (up to 2 fractional digits, 0–100) into basis points.
 */
export function percentToBps(raw: string | number): number {
  const bps = rupeesToPaise(raw);
  if (bps < 0 || bps > 10000) {
    throw unprocessable("Tax percentage must be between 0 and 100");
  }
  return bps;
}

export function rupeesInputToPaise(value: number): number {
  if (!Number.isFinite(value) || value < 0) {
    throw unprocessable("Amount in rupees must be a non-negative finite number");
  }
  return rupeesToPaise(value.toFixed(2));
}
