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
  let retentionDays = 30;
  if (daysIdx >= 0) {
    const rawToken = argv[daysIdx + 1];
    if (!rawToken || !/^\d+$/.test(rawToken)) {
      throw new Error("--days requires a positive integer >= 1");
    }
    const parsed = Number(rawToken);
    if (!Number.isSafeInteger(parsed) || parsed < 1) {
      throw new Error("--days requires a positive integer >= 1");
    }
    retentionDays = parsed;
  }
  return { execute, retentionDays };
}

async function main() {
  const databaseUrl = process.env.MIGRATION_DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error(
      "Missing MIGRATION_DATABASE_URL (refusing to fall back to runtime DATABASE_URL)"
    );
  }
  const { execute, retentionDays } = parseArgs(process.argv.slice(2));
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
  const prisma = createPgPrismaClient(databaseUrl);

  try {
    const roleInfo = await prisma.$queryRaw<
      Array<{ current_user: string; rolsuper: boolean; rolbypassrls: boolean }>
    >`
      SELECT current_user, r.rolsuper, r.rolbypassrls
      FROM pg_roles r
      WHERE r.rolname = current_user
    `;
    const canBypassRls = Boolean(roleInfo[0]?.rolsuper || roleInfo[0]?.rolbypassrls);
    const contexts = canBypassRls
      ? []
      : await prisma.$queryRaw<Array<{ organization_id: string; facility_id: string }>>`
          SELECT organization_id, facility_id FROM public.list_active_facility_contexts()
        `;
    if (!canBypassRls && contexts.length === 0) {
      throw new Error(
        `Role '${roleInfo[0]?.current_user ?? "unknown"}' lacks BYPASSRLS and returned zero active facility contexts`
      );
    }

    const batchSize = 1000;
    const countExpiredForScope = async (orgId?: string, facId?: string): Promise<number> => {
      if (canBypassRls) {
        return prisma.otpChallenge.count({
          where: {
            OR: [
              { expiresAt: { lt: cutoff } },
              { consumedAt: { lt: cutoff } },
              { invalidatedAt: { lt: cutoff } },
            ],
          },
        });
      }
      return prisma.$transaction(async (tx) => {
        await tx.$queryRaw`
          SELECT set_config('app.current_org_id', ${orgId!}, true),
                 set_config('app.current_facility_id', ${facId!}, true)
        `;
        return tx.otpChallenge.count({
          where: {
            organizationId: orgId!,
            facilityId: facId!,
            OR: [
              { expiresAt: { lt: cutoff } },
              { consumedAt: { lt: cutoff } },
              { invalidatedAt: { lt: cutoff } },
            ],
          },
        });
      });
    };

    const deleteExpiredBatched = async (orgId?: string, facId?: string): Promise<number> => {
      let deletedTotal = 0;
      while (true) {
        const deleted = canBypassRls
          ? await prisma.$executeRaw`
              WITH batch AS (
                SELECT "id"
                FROM "OtpChallenge"
                WHERE "expiresAt" < ${cutoff}
                   OR "consumedAt" < ${cutoff}
                   OR "invalidatedAt" < ${cutoff}
                LIMIT ${batchSize}
              )
              DELETE FROM "OtpChallenge" o
              USING batch
              WHERE o."id" = batch."id"
            `
          : await prisma.$transaction(async (tx) => {
              await tx.$queryRaw`
                SELECT set_config('app.current_org_id', ${orgId!}, true),
                       set_config('app.current_facility_id', ${facId!}, true)
              `;
              return tx.$executeRaw`
                WITH batch AS (
                  SELECT "id"
                  FROM "OtpChallenge"
                  WHERE "organizationId" = ${orgId!}
                    AND "facilityId" = ${facId!}
                    AND (
                      "expiresAt" < ${cutoff}
                      OR "consumedAt" < ${cutoff}
                      OR "invalidatedAt" < ${cutoff}
                    )
                  LIMIT ${batchSize}
                )
                DELETE FROM "OtpChallenge" o
                USING batch
                WHERE o."id" = batch."id"
              `;
            });
        deletedTotal += Number(deleted);
        if (Number(deleted) < batchSize) break;
      }
      return deletedTotal;
    };

    const scopes: Array<{ orgId?: string; facId?: string }> = canBypassRls
      ? [{}]
      : contexts.map((c) => ({ orgId: c.organization_id, facId: c.facility_id }));

    let eligible = 0;
    for (const s of scopes) {
      eligible += await countExpiredForScope(s.orgId, s.facId);
    }

    if (!execute) {
      console.log(
        `DRY-RUN: ${eligible} OtpChallenge row(s) eligible for purge (cutoff=${cutoff.toISOString()}, days=${retentionDays}, mode=${canBypassRls ? "BYPASSRLS" : `TENANT_SCOPED:${scopes.length}`}). Pass --execute to delete.`
      );
      return;
    }

    let deletedTotal = 0;
    for (const s of scopes) {
      deletedTotal += await deleteExpiredBatched(s.orgId, s.facId);
    }
    console.log(
      `PURGED: deleted ${deletedTotal} OtpChallenge row(s) older than ${retentionDays} days (cutoff=${cutoff.toISOString()}, batchSize=${batchSize}).`
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
