/**
 * R7: Staging-only scale verification for AuditLog paginated exports (5,000 rows).
 * Seeds 5,000 synthetic rows on audit-staging/local PG, exercises default 2000-row cap,
 * verifies < 4 MB payload, cursor pagination, verifyPageSet(pages), and purges synthetic rows cleanly.
 */
import { randomUUID } from "node:crypto";
import { verifyPageSet } from "../src/lib/audit-export";
import { exportAuditLogsSnapshot } from "../src/services/dashboard-service";
import { parseDatabaseHostname } from "../src/lib/db-safety";
import { createPgPrismaClient } from "../src/lib/prisma-factory";
import type { AuthenticatedUser } from "../src/lib/rbac";

const SAFE_HOSTS = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "postgres",
  "ep-curly-heart-avdlu9j0.c-11.us-east-1.aws.neon.tech",
  "ep-curly-heart-avdlu9j0-pooler.c-11.us-east-1.aws.neon.tech",
]);

async function main() {
  const url = process.env.PG_TEST_DATABASE_URL || process.env.DATABASE_URL || "";
  if (!url) {
    throw new Error("PG_TEST_DATABASE_URL or DATABASE_URL is required");
  }
  const host = parseDatabaseHostname(url);
  if (!SAFE_HOSTS.has(host)) {
    throw new Error(`SAFETY ABORT: Refusing scale audit seed on host "${host}"`);
  }
  process.env.DATABASE_URL = url;

  const prisma = createPgPrismaClient(url, { max: 4, connectionTimeoutMillis: 10000 });
  const runTag = `scale_${randomUUID().slice(0, 8)}`;
  const adminUser = await prisma.user.findUniqueOrThrow({ where: { email: "admin@hims.demo" } });
  const adminActor: AuthenticatedUser = {
    id: adminUser.id,
    name: adminUser.name,
    email: adminUser.email,
    role: "ADMIN",
    active: true,
  };

  const startTs = new Date();
  try {
    const totalToSeed = 5000;
    const chunkSize = 1000;
    for (let offset = 0; offset < totalToSeed; offset += chunkSize) {
      await prisma.auditLog.createMany({
        data: Array.from({ length: chunkSize }, (_, j) => ({
          id: `${runTag}_${offset + j}`,
          actorUserId: adminUser.id,
          action: "SCALE_TEST_EVENT",
          entityType: "Patient",
          entityId: `${runTag}_pat_${offset + j}`,
          details: { runTag, idx: offset + j },
        })),
      });
    }

    const page1 = await exportAuditLogsSnapshot(adminActor);
    if (!page1.truncated || !page1.hasMore || !page1.nextCursor) {
      throw new Error("Expected default 2000-row export over >=5000 rows to set truncated/hasMore/nextCursor");
    }
    const page1Bytes = Buffer.byteLength(JSON.stringify(page1), "utf8");
    if (page1Bytes >= 4 * 1024 * 1024) {
      throw new Error(`Page 1 exceeded 4 MB Vercel ceiling: ${page1Bytes} bytes`);
    }

    const pages = [page1];
    let cursor: string | null = page1.nextCursor;
    while (cursor) {
      const next = await exportAuditLogsSnapshot(adminActor, { cursor });
      const nextBytes = Buffer.byteLength(JSON.stringify(next), "utf8");
      if (nextBytes >= 4 * 1024 * 1024) {
        throw new Error(`Page exceeded 4 MB ceiling: ${nextBytes} bytes`);
      }
      pages.push(next);
      cursor = next.hasMore ? next.nextCursor : null;
    }

    const pageSetRes = verifyPageSet(pages);
    if (!pageSetRes.ok) {
      throw new Error(`verifyPageSet failed across 5000+ rows: ${pageSetRes.errors.join("; ")}`);
    }

    console.log(
      `AUDIT SCALE OK: ${pages.length} pages, page1=${(page1Bytes / 1024).toFixed(1)} KB, totalExported=${pages.reduce((a, p) => a + p.manifest.metadata.recordCount, 0)}, verifyPageSet=true`
    );
  } finally {
    try {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
        await tx.auditExport.deleteMany({ where: { createdAt: { gte: startTs } } });
        await tx.auditLog.deleteMany({ where: { id: { startsWith: `${runTag}_` } } });
      });
      const remaining = await prisma.auditLog.count({
        where: { id: { startsWith: `${runTag}_` } },
      });
      if (remaining > 0) {
        throw new Error(`Scale test cleanup incomplete: ${remaining} synthetic rows remain`);
      }
    } finally {
      await prisma.$disconnect();
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
