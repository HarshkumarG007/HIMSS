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
