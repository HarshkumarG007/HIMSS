/**
 * Applies PostgreSQL least-privilege grants cleanly onto the target database
 * using the owner/migration connection (`DATABASE_URL`).
 *
 * Usage:
 *   npm run db:privileges:apply
 *   npx tsx scripts/apply-privilege-separation.ts --create-local-roles
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import type { PrismaClient } from "../src/generated/prisma/client";
import { createPgPrismaClient } from "../src/lib/prisma-factory";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "postgres", "db", "hims_postgres"]);

async function ensureLocalRolesIfRequested(prisma: PrismaClient, databaseUrl: string) {
  const createLocal = process.argv.includes("--create-local-roles");
  if (!createLocal) return;

  const hostname = new URL(databaseUrl).hostname.toLowerCase();
  if (!LOCAL_HOSTS.has(hostname)) {
    throw new Error(
      `Refusing --create-local-roles against non-local host '${hostname}'. Create Neon roles via Neon Console/MCP instead.`
    );
  }

  const appPassword = process.env.PG_LOCAL_APP_PASSWORD || "hims_app_ci_pass";
  const auditPassword = process.env.PG_LOCAL_AUDIT_PASSWORD || "hims_audit_ci_pass";
  const platformPassword = process.env.PG_LOCAL_PLATFORM_PASSWORD || "hims_platform_ci_pass";

  await prisma.$executeRawUnsafe(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_app') THEN
        EXECUTE format('CREATE ROLE "hims_app" LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION', '${appPassword.replace(/'/g, "''")}');
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_audit_reader') THEN
        EXECUTE format('CREATE ROLE "hims_audit_reader" LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION', '${auditPassword.replace(/'/g, "''")}');
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hims_platform') THEN
        EXECUTE format('CREATE ROLE "hims_platform" LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION', '${platformPassword.replace(/'/g, "''")}');
      END IF;
    END $$;
  `);
}

async function main() {
  const databaseUrl = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("Missing DATABASE_URL / MIGRATION_DATABASE_URL");
  }

  const prisma = createPgPrismaClient(databaseUrl);

  try {
    await ensureLocalRolesIfRequested(prisma, databaseUrl);
    const sqlPath = path.resolve(process.cwd(), "prisma/sql/privilege-separation.sql");
    const sql = readFileSync(sqlPath, "utf8");
    await prisma.$executeRawUnsafe(sql);
    console.log(
      `PRIVILEGES APPLIED: Least-privilege matrix enforced on host '${new URL(databaseUrl).hostname}' db '${new URL(databaseUrl).pathname.slice(1)}'.`
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
