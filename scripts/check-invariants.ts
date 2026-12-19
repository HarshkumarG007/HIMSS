/**
 * Database invariant checker for HIMSS Portal.
 * Usage: npm run verify:invariants
 */
import { createPgPrismaClient } from "../src/lib/prisma-factory";
import { verifyDbAuditChain } from "../src/lib/audit-export";
import { calculateBillTotals } from "../src/lib/money";

const prisma = createPgPrismaClient(process.env.DATABASE_URL || "");

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) {
    throw new Error(`INVARIANT VIOLATION: ${message}`);
  }
}

async function main() {
  const [occupiedBeds, activeAdmissions, bills] = await Promise.all([
    prisma.bed.findMany({
      where: { status: "OCCUPIED" },
      include: { admissions: { where: { status: "ADMITTED" }, select: { id: true } } },
    }),
    prisma.admission.findMany({
      where: { status: "ADMITTED" },
      include: { bed: { select: { bedNumber: true, status: true } } },
    }),
    prisma.bill.findMany({
      include: {
        items: { select: { totalPaise: true, quantity: true, unitPricePaise: true } },
        payments: { select: { amountPaise: true, kind: true, reason: true } },
      },
    }),
  ]);

  assert(
    occupiedBeds.length === activeAdmissions.length,
    `Occupied beds (${occupiedBeds.length}) != active admissions (${activeAdmissions.length})`
  );

  for (const bed of occupiedBeds) {
    assert(
      bed.admissions.length === 1,
      `Occupied bed ${bed.bedNumber} has ${bed.admissions.length} active admissions`
    );
  }

  const activePatientIds = new Set<string>();
  for (const adm of activeAdmissions) {
    assert(
      adm.bed.status === "OCCUPIED",
      `Active admission ${adm.id} references bed ${adm.bed.bedNumber} with status ${adm.bed.status}`
    );
    assert(
      !activePatientIds.has(adm.patientId),
      `Patient ${adm.patientId} has duplicate active admission`
    );
    activePatientIds.add(adm.patientId);
  }

  for (const bill of bills) {
    for (const item of bill.items) {
      assert(
        item.totalPaise === item.quantity * item.unitPricePaise,
        `Bill ${bill.billNumber} item total mismatch (${item.totalPaise})`
      );
    }

    for (const p of bill.payments) {
      assert(
        p.kind === "PAYMENT" || (p.reason && p.reason.trim().length >= 5),
        `Bill ${bill.billNumber} REFUND row lacks >=5-char audit reason`
      );
    }

    const expected = calculateBillTotals({
      itemTotalsPaise: bill.items.map((i) => i.totalPaise),
      discountPaise: bill.discountPaise,
      taxRateBps: bill.taxRateBps,
      paymentEntries: bill.payments.map((p) => ({
        amountPaise: p.amountPaise,
        kind: p.kind,
      })),
    });

    assert(
      bill.subtotalPaise === expected.subtotalPaise &&
        bill.taxPaise === expected.taxPaise &&
        bill.grandTotalPaise === expected.grandTotalPaise &&
        bill.amountPaidPaise === expected.amountPaidPaise &&
        bill.balancePaise === expected.balancePaise &&
        bill.paymentStatus === expected.paymentStatus,
      `Bill ${bill.billNumber} stored totals diverge from recomputation`
    );
  }

  let auditVerified = 0;
  let cursorSeq: bigint | undefined;
  let expectedPrevHash: string | undefined;
  while (true) {
    const batch = await prisma.auditLog.findMany({
      where: cursorSeq !== undefined ? { seq: { gt: cursorSeq } } : {},
      orderBy: { seq: "asc" },
      take: 2000,
      select: {
        id: true,
        seq: true,
        actorUserId: true,
        action: true,
        entityType: true,
        entityId: true,
        details: true,
        prevHash: true,
        recordHash: true,
        createdAt: true,
      },
    });
    if (batch.length === 0) break;
    const parity = verifyDbAuditChain(
      batch.map((r) => ({
        id: r.id,
        dbSeq: r.seq,
        actorUserId: r.actorUserId,
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        details: r.details,
        createdAt: r.createdAt,
        dbPrevHash: r.prevHash,
        dbRecordHash: r.recordHash,
      })),
      {
        requireContiguousLinks: true,
        ...(expectedPrevHash !== undefined ? { expectedInitialPrevHash: expectedPrevHash } : {}),
      }
    );
    assert(parity.ok, `AuditLog trigger hash parity failed: ${parity.errors.join("; ")}`);
    auditVerified += parity.verifiedCount;
    const tail = batch[batch.length - 1];
    cursorSeq = tail.seq;
    expectedPrevHash = tail.recordHash;
    if (batch.length < 2000) break;
  }

  console.log(
    `INVARIANTS OK: ${occupiedBeds.length} occupied bed(s) == ${activeAdmissions.length} active admission(s); ${bills.length} bill(s) and ${auditVerified} AuditLog trigger hash(es) verified cleanly.`
  );
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
