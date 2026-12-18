import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { createPgPrismaClient } from "./prisma-factory";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const prisma =
  globalForPrisma.prisma ??
  createPgPrismaClient(process.env.DATABASE_URL ?? "", {
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

/** Runs an interactive Prisma transaction with cloud-friendly wait/timeout bounds. */
export async function withTransaction<T>(
  fn: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  return prisma.$transaction(fn, {
    maxWait: 15000,
    timeout: 25000,
  });
}
