import "dotenv/config";
import dns from "node:dns";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma } from "@/generated/prisma/client";

// Prefer IPv4 on dual-stack cloud endpoints (e.g., AWS Neon) where IPv6 routes
// can blackhole/stall TCP connect bursts while still allowing IPv6-only hosts.
if (typeof dns.setDefaultResultOrder === "function") {
  dns.setDefaultResultOrder("ipv4first");
}

export function extractP2002TargetString(error: {
  meta?: Record<string, unknown>;
  message?: string;
}): string {
  const meta = error.meta ?? {};
  const target = meta.target;
  const targetText = Array.isArray(target)
    ? target.join(",")
    : String(target ?? "");
  const driverCause = (
    meta.driverAdapterError as
      | {
          cause?: {
            constraint?: { index?: string; fields?: string[] };
            detail?: string;
          };
        }
      | undefined
  )?.cause;
  const indexName = driverCause?.constraint?.index ?? "";
  const fields = Array.isArray(driverCause?.constraint?.fields)
    ? driverCause.constraint.fields.join(",")
    : "";
  return [targetText, indexName, fields, error.message ?? ""]
    .filter(Boolean)
    .join(" ");
}

export function normalizePgConnectionString(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    const sslMode = parsed.searchParams.get("sslmode")?.toLowerCase();
    const useLibpqCompat =
      parsed.searchParams.get("uselibpqcompat")?.toLowerCase() === "true";

    // pg-connection-string logs a warning for sslmode=require/prefer/verify-ca unless
    // uselibpqcompat=true is set. Upgrading explicit require -> verify-full preserves full
    // TLS certificate & hostname validation on Neon endpoints without spurious warnings.
    if (sslMode === "require" && !useLibpqCompat) {
      parsed.searchParams.set("sslmode", "verify-full");
    }

    return parsed.toString();
  } catch {
    return trimmed;
  }
}

export interface CreatePgPrismaClientOptions {
  log?: Prisma.LogLevel[];
  max?: number;
  idleTimeoutMillis?: number;
  connectionTimeoutMillis?: number;
  transactionMaxWait?: number;
  transactionTimeout?: number;
}

export function createPgPrismaClient(
  connectionString: string,
  options?: CreatePgPrismaClientOptions
): PrismaClient {
  const normalized = normalizePgConnectionString(connectionString);
  const envMax = Number(process.env.HIMSS_PG_POOL_MAX);
  const envConnectTimeoutMs = Number(process.env.HIMSS_PG_CONNECTION_TIMEOUT_MS);
  const max =
    options?.max ?? (Number.isInteger(envMax) && envMax > 0 ? envMax : 15);
  const connectionTimeoutMillis =
    options?.connectionTimeoutMillis ??
    (Number.isInteger(envConnectTimeoutMs) && envConnectTimeoutMs > 0
      ? envConnectTimeoutMs
      : 30000);
  const adapter = new PrismaPg({
    connectionString: normalized,
    max,
    idleTimeoutMillis: options?.idleTimeoutMillis ?? 20000,
    connectionTimeoutMillis,
  });

  return new PrismaClient({
    adapter,
    transactionOptions: {
      maxWait: options?.transactionMaxWait ?? 15000,
      timeout: options?.transactionTimeout ?? 25000,
    },
    ...(options?.log ? { log: options.log } : {}),
  });
}
