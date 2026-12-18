import type { Prisma } from "@/generated/prisma/client";

function parsePositiveSequence(
  rows: Array<{ seq: number | bigint }>,
  label: string
): number {
  const seq = Number(rows[0]?.seq ?? 0);
  if (!Number.isInteger(seq) || seq <= 0) {
    throw new Error(`Failed to obtain positive ${label} sequence number`);
  }
  return seq;
}

/** Allocates the next UHID number via lock-free PostgreSQL sequence (`nextval`). */
export async function nextUhidSequence(
  tx: Prisma.TransactionClient
): Promise<number> {
  const rows = await tx.$queryRaw<Array<{ seq: number | bigint }>>`
    SELECT nextval('"uhid_seq"')::bigint AS seq
  `;
  return parsePositiveSequence(rows, "UHID");
}

/** Allocates the next Bill number via lock-free PostgreSQL sequence (`nextval`). */
export async function nextBillSequence(
  tx: Prisma.TransactionClient
): Promise<number> {
  const rows = await tx.$queryRaw<Array<{ seq: number | bigint }>>`
    SELECT nextval('"bill_seq"')::bigint AS seq
  `;
  return parsePositiveSequence(rows, "Bill");
}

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
