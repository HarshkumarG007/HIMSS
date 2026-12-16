import type { Prisma } from "@prisma/client";

type RawQueryClient = Prisma.TransactionClient & {
  $queryRaw?: (
    strings: TemplateStringsArray,
    ...values: unknown[]
  ) => Promise<unknown>;
};

function getRawClient(tx: Prisma.TransactionClient): RawQueryClient | null {
  const candidate = tx as RawQueryClient;
  return typeof candidate.$queryRaw === "function" ? candidate : null;
}

/**
 * Row-level locking helpers enforcing the canonical lock hierarchy:
 * Bill -> Admission -> Bed.
 * Always acquire locks in this order inside database transactions to prevent deadlocks.
 */
export async function lockBillForUpdate(
  tx: Prisma.TransactionClient,
  billId: string
): Promise<void> {
  const client = getRawClient(tx);
  if (!client) return;
  await client.$queryRaw!`SELECT "id" FROM "Bill" WHERE "id" = ${billId} FOR UPDATE`;
}

export async function lockBillByAdmissionForUpdate(
  tx: Prisma.TransactionClient,
  admissionId: string
): Promise<void> {
  const client = getRawClient(tx);
  if (!client) return;
  await client.$queryRaw!`SELECT "id" FROM "Bill" WHERE "admissionId" = ${admissionId} FOR UPDATE`;
}

export async function lockAdmissionForUpdate(
  tx: Prisma.TransactionClient,
  admissionId: string
): Promise<void> {
  const client = getRawClient(tx);
  if (!client) return;
  await client.$queryRaw!`SELECT "id" FROM "Admission" WHERE "id" = ${admissionId} FOR UPDATE`;
}

export async function lockBedForUpdate(
  tx: Prisma.TransactionClient,
  bedId: string
): Promise<void> {
  const client = getRawClient(tx);
  if (!client) return;
  await client.$queryRaw!`SELECT "id" FROM "Bed" WHERE "id" = ${bedId} FOR UPDATE`;
}

/**
 * Attempts a non-blocking NOWAIT row lock on a Bed so concurrent admission bursts
 * fail fast cleanly instead of queuing until interactive transaction timeout.
 */
export async function lockBedNowait(
  tx: Prisma.TransactionClient,
  bedId: string
): Promise<boolean> {
  const client = getRawClient(tx);
  if (!client) return true;
  try {
    await client.$queryRaw!`SELECT "id" FROM "Bed" WHERE "id" = ${bedId} FOR UPDATE NOWAIT`;
    return true;
  } catch (err) {
    const code =
      (err as { code?: string; meta?: { code?: string } })?.meta?.code ??
      (err as { code?: string })?.code;
    const msg = err instanceof Error ? err.message : "";
    if (
      code === "55P03" ||
      msg.includes("55P03") ||
      msg.toLowerCase().includes("could not obtain lock")
    ) {
      return false;
    }
    throw err;
  }
}
