/**
 * Owner-only retention purge script for expired, consumed, or invalidated `OtpChallenge` rows (E-M09).
 * `hims_app` intentionally has NO DELETE grant on `OtpChallenge`.
 *
 * Usage:
 *   npx tsx scripts/purge-expired-otps.ts            # dry-run (default)
 *   npx tsx scripts/purge-expired-otps.ts --execute  # delete rows older than 30 days
 *   npx tsx scripts/purge-expired-otps.ts --days 14 --execute
 */
import { createPgPrismaClient } from "../src/lib/prisma-factory";

function parseArgs(argv: string[]) {
  const execute = argv.includes("--execute");
  const daysIdx = argv.indexOf("--days");
  const rawDays = daysIdx >= 0 ? Number(argv[daysIdx + 1]) : 30;
  const retentionDays = Number.isFinite(rawDays) && rawDays >= 1 ? Math.floor(rawDays) : 30;
  return { execute, retentionDays };
}

async function main() {
  const databaseUrl = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("Missing MIGRATION_DATABASE_URL / DATABASE_URL");
  }
  const { execute, retentionDays } = parseArgs(process.argv.slice(2));
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
  const prisma = createPgPrismaClient(databaseUrl);

  try {
    const eligible = await prisma.otpChallenge.count({
      where: {
        OR: [
          { expiresAt: { lt: cutoff } },
          { consumedAt: { lt: cutoff } },
          { invalidatedAt: { lt: cutoff } },
        ],
      },
    });
    if (!execute) {
      console.log(
        `DRY-RUN: ${eligible} OtpChallenge row(s) eligible for purge (cutoff=${cutoff.toISOString()}, days=${retentionDays}). Pass --execute to delete.`
      );
      return;
    }
    const result = await prisma.otpChallenge.deleteMany({
      where: {
        OR: [
          { expiresAt: { lt: cutoff } },
          { consumedAt: { lt: cutoff } },
          { invalidatedAt: { lt: cutoff } },
        ],
      },
    });
    console.log(
      `PURGED: deleted ${result.count} OtpChallenge row(s) older than ${retentionDays} days (cutoff=${cutoff.toISOString()}).`
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
