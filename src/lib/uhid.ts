import type { Prisma } from "@/generated/prisma/client";
import { getIstYear } from "./ist";

export const MAX_YEARLY_SEQUENCE = 99_999;

function normalizeSequenceYear(year: number, label: string): number {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw new Error(`Invalid ${label} year`);
  }
  return year;
}

function parsePositiveSequence(
  rows: Array<{ seq: number | bigint }>,
  label: string
): number {
  const seq = Number(rows[0]?.seq ?? 0);
  if (!Number.isInteger(seq) || seq <= 0) {
    throw new Error(`Failed to obtain positive ${label} sequence number`);
  }
  if (seq > MAX_YEARLY_SEQUENCE) {
    throw new Error(
      `${label} sequence number ${seq} exceeds 5-digit annual limit (${MAX_YEARLY_SEQUENCE})`
    );
  }
  return seq;
}

/** Allocates the next per-year UHID sequence via lock-free SECURITY DEFINER PostgreSQL helper. */
export async function nextUhidSequence(
  tx: Prisma.TransactionClient,
  year = getIstYear()
): Promise<number> {
  const safeYear = normalizeSequenceYear(year, "UHID");
  const rows = await tx.$queryRaw<Array<{ seq: number | bigint }>>`
    SELECT public.next_uhid_seq(${safeYear}::integer)::bigint AS seq
  `;
  return parsePositiveSequence(rows, "UHID");
}

/** Allocates the next per-year Bill sequence via lock-free SECURITY DEFINER PostgreSQL helper. */
export async function nextBillSequence(
  tx: Prisma.TransactionClient,
  year = getIstYear()
): Promise<number> {
  const safeYear = normalizeSequenceYear(year, "Bill");
  const rows = await tx.$queryRaw<Array<{ seq: number | bigint }>>`
    SELECT public.next_bill_seq(${safeYear}::integer)::bigint AS seq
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
  if (sequenceNumber > MAX_YEARLY_SEQUENCE) {
    throw new Error(
      `UHID sequence number exceeds 5-digit limit (${MAX_YEARLY_SEQUENCE})`
    );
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
  if (sequenceNumber > MAX_YEARLY_SEQUENCE) {
    throw new Error(
      `Bill sequence number exceeds 5-digit limit (${MAX_YEARLY_SEQUENCE})`
    );
  }
  return `BILL-${year}-${String(sequenceNumber).padStart(5, "0")}`;
}
