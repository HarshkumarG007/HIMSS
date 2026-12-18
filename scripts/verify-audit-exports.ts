/**
 * R4: Reconciles completed AuditExport checkpoint metadata against immutable AuditLog rows.
 * Designed to run under `hims_audit_reader` (SELECT on AuditLog + AuditExport) or owner/runtime.
 *
 * Usage:
 *   npm run audit:verify:exports
 */
import { buildAuditExportBundle } from "../src/lib/audit-export";
import { createPgPrismaClient } from "../src/lib/prisma-factory";

async function main() {
  const url = process.env.AUDIT_EXPORT_DATABASE_URL || process.env.DATABASE_URL;
  if (!url) {
    throw new Error("Missing AUDIT_EXPORT_DATABASE_URL or DATABASE_URL");
  }

  const prisma = createPgPrismaClient(url);
  try {
    const exportsList = await prisma.auditExport.findMany({
      where: { status: "COMPLETE" },
      orderBy: [{ createdAt: "asc" }],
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
        exp.fromSeq !== null ? byLastSeq.get(exp.fromSeq.toString()) : undefined;

      const slice = await prisma.auditLog.findMany({
        where: {
          seq: {
            ...(exp.fromSeq !== null ? { gt: exp.fromSeq } : {}),
            lte: exp.lastSeq,
          },
        },
        orderBy: [{ seq: "asc" }],
        select: {
          id: true,
          seq: true,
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

      if (exp.fromSeq === null || prevAnchor !== undefined) {
        const rebuilt = buildAuditExportBundle(
          slice.map((r) => ({
            id: r.id,
            dbSeq: BigInt(r.seq),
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
      }

      byLastSeq.set(exp.lastSeq.toString(), exp.lastRecordHash);
    }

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
