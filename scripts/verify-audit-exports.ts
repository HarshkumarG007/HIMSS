/**
 * R4: Reconciles completed AuditExport checkpoint metadata against immutable AuditLog rows.
 * Designed to run under `hims_audit_reader` (SELECT on AuditLog + AuditExport) or owner/runtime.
 *
 * Usage:
 *   npm run audit:verify:exports
 */
import { buildAuditExportBundle } from "../src/lib/audit-export";
import { createPgPrismaClient } from "../src/lib/prisma-factory";

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return undefined;
}

async function main() {
  const url = process.env.AUDIT_EXPORT_DATABASE_URL || process.env.DATABASE_URL;
  if (!url) {
    throw new Error("Missing AUDIT_EXPORT_DATABASE_URL or DATABASE_URL");
  }

  const orgId = (getArg("--org-id") || process.env.EXPORT_ORG_ID || "").trim();
  const facilityId = (getArg("--facility-id") || process.env.EXPORT_FACILITY_ID || "").trim();

  const prisma = createPgPrismaClient(url);
  try {
    const [{ role_name }] = await prisma.$queryRaw<Array<{ role_name: string }>>`
      SELECT current_user::text AS role_name
    `;
    if (role_name === "hims_audit_reader" && (!orgId || !facilityId)) {
      throw new Error(
        "hims_audit_reader requires explicit --org-id/--facility-id (or EXPORT_ORG_ID/EXPORT_FACILITY_ID) because RLS fails closed"
      );
    }

    const { exportsList, mismatched } = await prisma.$transaction(async (tx) => {
      if (orgId && facilityId) {
        await tx.$queryRaw`
          SELECT
            set_config('app.current_org_id', ${orgId}, true),
            set_config('app.current_facility_id', ${facilityId}, true)
        `;
      }

      const exportsList = await tx.auditExport.findMany({
        where: { status: "COMPLETE" },
        orderBy: [{ fromSeq: "asc" }, { lastSeq: "asc" }],
      });

      const mismatched: Array<{ id: string; reason: string }> = [];
      const byLastSeq = new Map<string, string>();

      for (const exp of exportsList) {
        if (exp.lastSeq === null || exp.lastRecordHash === null) {
          if (exp.recordCount > 0) {
            mismatched.push({ id: exp.id, reason: "Non-empty export missing lastSeq or lastRecordHash" });
          }
          continue;
        }

        const prevAnchor =
          exp.fromSeq !== null
            ? byLastSeq.get(`${exp.organizationId}:${exp.facilityId}:${exp.fromSeq.toString()}`)
            : undefined;

        const slice = await tx.auditLog.findMany({
          where: {
            organizationId: exp.organizationId,
            facilityId: exp.facilityId,
            seq: {
              ...(exp.fromSeq !== null ? { gt: exp.fromSeq } : {}),
              lte: exp.lastSeq,
            },
          },
          orderBy: [{ seq: "asc" }],
          select: {
            id: true,
            seq: true,
            organizationId: true,
            facilityId: true,
            hashVersion: true,
            actorUserId: true,
            action: true,
            entityType: true,
            entityId: true,
            details: true,
            createdAt: true,
          },
        });

        if (slice.length !== exp.recordCount) {
          mismatched.push({
            id: exp.id,
            reason: `Record count drift: AuditExport recorded ${exp.recordCount}, AuditLog range has ${slice.length}`,
          });
          continue;
        }

        if (exp.fromSeq !== null && prevAnchor === undefined) {
          mismatched.push({
            id: exp.id,
            reason: `Missing prior verified anchor for incremental export starting after seq=${exp.fromSeq}`,
          });
          continue;
        }

        const expHashVersion = exp.hashVersion === 2 ? 2 : 1;
        const rebuilt = buildAuditExportBundle(
          slice.map((r) => ({
            id: r.id,
            dbSeq: BigInt(r.seq),
            organizationId: r.organizationId,
            facilityId: r.facilityId,
            hashVersion: expHashVersion,
            actorUserId: r.actorUserId,
            action: r.action,
            entityType: r.entityType,
            entityId: r.entityId,
            details: r.details,
            createdAt: r.createdAt,
          })),
          {
            exportId: exp.id,
            ordering: "seq ASC",
            startSeq: exp.startSeq,
            chainStartAnchor: prevAnchor,
            hashVersion: expHashVersion,
            signing: { mode: "unsigned" },
          }
        );

        if (rebuilt.manifest.integrity.lastRecordHash !== exp.lastRecordHash) {
          mismatched.push({
            id: exp.id,
            reason: `Hash mismatch at lastSeq=${exp.lastSeq}: stored=${exp.lastRecordHash} recomputed=${rebuilt.manifest.integrity.lastRecordHash}`,
          });
          continue;
        }

        byLastSeq.set(`${exp.organizationId}:${exp.facilityId}:${exp.lastSeq.toString()}`, exp.lastRecordHash);
      }

      return { exportsList, mismatched };
    });

    if (mismatched.length > 0) {
      console.error("AUDIT EXPORT RECONCILIATION FAILED:", JSON.stringify(mismatched, null, 2));
      process.exit(1);
    }

    console.log(`AUDIT EXPORTS RECONCILED OK: verified ${exportsList.length} COMPLETE export checkpoint(s).`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
