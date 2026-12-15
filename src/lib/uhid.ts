export function formatUhid(year: number, sequenceNumber: number): string {
  if (!Number.isInteger(year) || year < 2000 || year > 9999) {
    throw new Error("Invalid UHID year");
  }
  if (!Number.isInteger(sequenceNumber) || sequenceNumber <= 0) {
    throw new Error("UHID sequence number must be positive");
  }
  return `HIMS-${year}-${String(sequenceNumber).padStart(5, "0")}`;
}

export function formatBillNumber(
  year: number,
  sequenceNumber: number
): string {
  if (!Number.isInteger(year) || year < 2000 || year > 9999) {
    throw new Error("Invalid bill year");
  }
  if (!Number.isInteger(sequenceNumber) || sequenceNumber <= 0) {
    throw new Error("Bill sequence number must be positive");
  }
  return `BILL-${year}-${String(sequenceNumber).padStart(5, "0")}`;
}
