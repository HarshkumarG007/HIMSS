import "dotenv/config";
import { prisma } from "../src/lib/prisma";

/**
 * Operational credential hygiene audit (ADR-032, Phase 18).
 * MUST run under a BYPASSRLS / superuser owner role — otherwise FORCE RLS would
 * silently filter out rows and print a false PASS.
 */
async function main() {
  const roleRows = await prisma.$queryRaw<Array<{ can_bypass: boolean }>>`
    SELECT (rolbypassrls OR rolsuper) AS can_bypass
    FROM pg_roles
    WHERE rolname = current_user
  `;
  if (!roleRows[0]?.can_bypass) {
    console.error("FAIL: verify-credentials requires a BYPASSRLS/superuser role to audit all facilities accurately.");
    process.exitCode = 1;
    return;
  }

  const now = new Date();
  const in30Days = new Date(now.getTime() + 30 * 24 * 3600 * 1000);

  const grandfathered = await prisma.doctor.findMany({
    where: { legacyGrandfathered: true },
    select: {
      id: true,
      facilityId: true,
      active: true,
      legacyGrandfatheredAt: true,
      legacyGrandfatheredUntil: true,
      legacyGrandfatheredApprovedById: true,
    },
    orderBy: [{ facilityId: "asc" }, { id: "asc" }],
  });

  const expiredGrandfather = grandfathered.filter(
    (d) => d.active && d.legacyGrandfatheredUntil && d.legacyGrandfatheredUntil <= now
  );

  const expiringCreds = await prisma.practitionerCredential.findMany({
    where: {
      verificationStatus: "VERIFIED",
      expiresAt: { lte: in30Days },
    },
    select: {
      id: true,
      facilityId: true,
      doctorId: true,
      credentialType: true,
      expiresAt: true,
    },
    orderBy: { expiresAt: "asc" },
  });

  const statusCounts = await prisma.practitionerCredential.groupBy({
    by: ["verificationStatus"],
    _count: { _all: true },
  });

  console.log(
    JSON.stringify(
      {
        checkedAt: now.toISOString(),
        grandfatheredCount: grandfathered.length,
        grandfatheredAccounts: grandfathered.map((d) => ({
          id: d.id,
          facilityId: d.facilityId,
          active: d.active,
          until: d.legacyGrandfatheredUntil?.toISOString() ?? null,
          hasApprover: Boolean(d.legacyGrandfatheredApprovedById),
        })),
        expiredActiveGrandfatherCount: expiredGrandfather.length,
        expiringOrExpiredVerifiedCredentials: expiringCreds.length,
        statusBreakdown: statusCounts.map((s) => ({
          status: s.verificationStatus,
          count: s._count._all,
        })),
      },
      null,
      2
    )
  );

  if (expiredGrandfather.length > 0) {
    console.error("FAIL: Active practitioner(s) hold expired legacy grandfathering.");
    process.exitCode = 1;
  }
}

main()
  .catch((err) => {
    console.error("verify-credentials failed:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
