import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { createPgPrismaClient } from "@/lib/prisma-factory";
import type { AuthenticatedUser } from "@/lib/rbac";
import { DEFAULT_FACILITY_ID, DEFAULT_ORG_ID } from "@/lib/tenant";
import {
  computeDbAuditRecordHash,
  verifyDbAuditChain,
} from "@/lib/audit-export";
import {
  clearLoginFailures,
  LOGIN_LOCK_MS,
  reserveLoginAttempt,
} from "@/lib/rate-limit";
import {
  createBill,
  deleteBillItem,
  recordPaymentWithStatus,
} from "@/services/billing-service";
import {
  assertSafePgTestDatabaseUrl,
  createTestPrismaClient,
  runWithBarrier,
} from "./pg-test-helper";

assertSafePgTestDatabaseUrl();
const prisma = createTestPrismaClient();
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "postgres", "db", "hims_postgres"]);

let appPrisma: PrismaClient | null = null;

async function execAsApp<T>(
  fn: (client: Prisma.TransactionClient | PrismaClient) => Promise<T>
): Promise<T> {
  if (appPrisma) {
    return appPrisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT
          set_config('app.current_org_id', ${DEFAULT_ORG_ID}, true),
          set_config('app.current_facility_id', ${DEFAULT_FACILITY_ID}, true)
      `;
      return fn(tx);
    });
  }
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SET LOCAL ROLE "hims_app"');
    await tx.$queryRaw`
      SELECT
        set_config('app.current_org_id', ${DEFAULT_ORG_ID}, true),
        set_config('app.current_facility_id', ${DEFAULT_FACILITY_ID}, true)
    `;
    return fn(tx);
  });
}

let adminActor!: AuthenticatedUser;
let receptionActor!: AuthenticatedUser;

const createdPatientIds: string[] = [];
const createdBillIds: string[] = [];
const createdAuditIds: string[] = [];
const createdLoginKeys: string[] = [];

describe("Increment 2 — PaymentKind Refunds, Atomic Rate-Limit Reservation & Audit Chain Trigger Parity", () => {
  beforeAll(async () => {
    const ownerUrl = process.env.PG_TEST_DATABASE_URL || process.env.DATABASE_URL!;
    const explicitAppUrl = process.env.PG_APP_TEST_DATABASE_URL;
    if (explicitAppUrl) {
      appPrisma = createPgPrismaClient(explicitAppUrl, { max: 4, connectionTimeoutMillis: 5_000 });
    } else if (!LOCAL_HOSTS.has(new URL(ownerUrl).hostname.toLowerCase())) {
      throw new Error(
        "Set PG_APP_TEST_DATABASE_URL when running Increment 2 PG suite against remote Postgres"
      );
    }

    const [adm, rec] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { email: "admin@hims.demo" } }),
      prisma.user.findUniqueOrThrow({ where: { email: "reception@hims.demo" } }),
    ]);
    adminActor = {
      id: adm.id,
      name: adm.name,
      email: adm.email,
      role: "ADMIN",
      active: true,
      organizationId: DEFAULT_ORG_ID,
      facilityId: DEFAULT_FACILITY_ID,
    };
    receptionActor = {
      id: rec.id,
      name: rec.name,
      email: rec.email,
      role: "RECEPTION",
      active: true,
      organizationId: DEFAULT_ORG_ID,
      facilityId: DEFAULT_FACILITY_ID,
    };
  });

  afterAll(async () => {
    await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
        if (createdAuditIds.length > 0) {
          await tx.auditLog.deleteMany({
            where: { id: { in: createdAuditIds } },
          });
        }
        if (createdBillIds.length > 0) {
          await tx.auditLog.deleteMany({
            where: { entityId: { in: createdBillIds } },
          });
          await tx.payment.deleteMany({
            where: { billId: { in: createdBillIds } },
          });
          await tx.billItem.deleteMany({
            where: { billId: { in: createdBillIds } },
          });
          await tx.bill.deleteMany({
            where: { id: { in: createdBillIds } },
          });
        }
        if (createdPatientIds.length > 0) {
          await tx.patient.deleteMany({
            where: { id: { in: createdPatientIds } },
          });
        }
        if (createdLoginKeys.length > 0) {
          await tx.loginAttempt.deleteMany({
            where: { key: { in: createdLoginKeys } },
          });
        }
      },
      { maxWait: 10_000, timeout: 45_000 }
    );
    await Promise.all([
      prisma.$disconnect(),
      ...(appPrisma ? [appPrisma.$disconnect()] : []),
    ]);
  });

  it("enforces PaymentKind (PAYMENT vs REFUND), Admin-only RBAC, DB CHECKs, 8-way idempotent refunds, and B1.4 item-removal recovery", async () => {
    const uniq = randomUUID().slice(0, 6);
    const ts = Date.now();
    const pat = await prisma.patient.create({
      data: {
        organizationId: DEFAULT_ORG_ID,
        facilityId: DEFAULT_FACILITY_ID,
        id: `inc2-pat-${ts}-${uniq}`,
        uhid: `INC2-${ts}-${uniq}`,
        fullName: `Increment2 Patient ${ts}-${uniq}`,
        canonicalName: `increment2 patient ${ts}-${uniq}`,
        ageYears: 44,
        gender: "FEMALE",
        phone: `+91-97111-${String(ts).slice(-5)}`,
        canonicalPhone: `97111${String(ts).slice(-5)}`,
        address: "12 Ledger Square",
        emergencyContactName: "Emergency Contact",
        emergencyContactPhone: "+91-98000-00111",
      },
    });
    createdPatientIds.push(pat.id);

    const bill = await createBill(
      {
        patientId: pat.id,
        items: [
          {
            category: "CONSULTATION",
            description: "Senior Consult",
            quantity: 1,
            unitPricePaise: 60_000,
          },
          {
            category: "LABORATORY",
            description: "MRI Panel (Cancelled)",
            quantity: 1,
            unitPricePaise: 40_000,
          },
        ],
      },
      receptionActor
    );
    createdBillIds.push(bill.id);
    const cancelItemId = bill.items.find((i) => i.unitPricePaise === 40_000)!.id;

    // 1. Collect full ₹1,000.00
    const paid = await recordPaymentWithStatus(
      bill.id,
      {
        amountPaise: 100_000,
        mode: "UPI",
        reference: `INC2-PAY-${uniq}`,
        idempotencyKey: `inc2_pay_${ts}_${uniq}`,
      },
      receptionActor
    );
    expect(paid.bill.amountPaidPaise).toBe(100_000);
    expect(paid.bill.paymentStatus).toBe("PAID");

    // 2. Reception must be denied REFUND (`payments:refund` is ADMIN-only)
    await expect(
      recordPaymentWithStatus(
        bill.id,
        {
          kind: "REFUND",
          amountPaise: 40_000,
          mode: "UPI",
          reference: `INC2-REF-REC-${uniq}`,
          reason: "Unauthorized reception refund",
        },
        receptionActor
      )
    ).rejects.toMatchObject({ statusCode: 403 });

    // 3. Removing ₹400 item directly without refund hits B1.4 guard
    await expect(deleteBillItem(bill.id, cancelItemId, adminActor)).rejects.toMatchObject({
      statusCode: 409,
      code: "CREDIT_BALANCE_REQUIRES_REFUND",
    });

    // 4. SQL CHECK constraint blocks raw REFUND without >=5 char reason even bypassing service
    await expect(
      prisma.$executeRaw`
        INSERT INTO "Payment" ("id", "organizationId", "facilityId", "billId", "kind", "amountPaise", "mode", "reason", "recordedById")
        VALUES (${`raw-ref-${ts}`}, ${DEFAULT_ORG_ID}, ${DEFAULT_FACILITY_ID}, ${bill.id}, 'REFUND'::"PaymentKind", 10000, 'CASH'::"PaymentMode", 'no', ${adminActor.id})
      `
    ).rejects.toThrow(/Payment_refund_reason_required|23514/i);

    // 5. 8-way concurrent Admin refund burst with shared Idempotency-Key produces 1 refund + 7 replays
    const refundKey = `inc2_ref_${ts}_${uniq}`;
    const burstResults = await runWithBarrier(
      Array.from({ length: 8 }, () => () =>
        recordPaymentWithStatus(
          bill.id,
          {
            kind: "REFUND",
            amountPaise: 40_000,
            mode: "UPI",
            reference: `INC2-REF-${uniq}`,
            reason: "Cancelled MRI test item",
            idempotencyKey: refundKey,
          },
          adminActor
        )
      )
    );
    expect(burstResults.every((r) => r.status === "fulfilled")).toBe(true);
    const burstValues = burstResults.map(
      (r) => (r as PromiseFulfilledResult<Awaited<ReturnType<typeof recordPaymentWithStatus>>>).value
    );
    expect(burstValues.filter((v) => !v.replayed)).toHaveLength(1);
    expect(burstValues.filter((v) => v.replayed)).toHaveLength(7);

    // 6. Over-refunding remaining net paid (₹600) rejects cleanly
    await expect(
      recordPaymentWithStatus(
        bill.id,
        {
          kind: "REFUND",
          amountPaise: 60_001,
          mode: "CASH",
          reason: "Attempt excess refund beyond collected credit",
        },
        adminActor
      )
    ).rejects.toMatchObject({ statusCode: 422, code: "REFUND_EXCEEDS_PAID" });

    // 7. With ₹400 refunded, netPaid=₹600 so deleting ₹400 cancelled item now succeeds cleanly!
    const afterDelete = await deleteBillItem(bill.id, cancelItemId, adminActor);
    expect(afterDelete.grandTotalPaise).toBe(60_000);
    expect(afterDelete.amountPaidPaise).toBe(60_000);
    expect(afterDelete.balancePaise).toBe(0);
    expect(afterDelete.paymentStatus).toBe("PAID");
  });

  it("blocks concurrent 20-way login floods atomically in Postgres before User lookup (<=5 allowed, >=15 rate-limited)", async () => {
    const uniq = randomUUID().slice(0, 6);
    const ip = `198.51.100.${(Date.now() % 200) + 10}`;
    const targetEmail = `inc2-flood-${uniq}@hims.demo`;
    const innocentEmail = `inc2-nat-ok-${uniq}@hims.demo`;
    createdLoginKeys.push(
      `login:ip_email:${ip}:${targetEmail}`,
      `login:email:${targetEmail}`,
      `login:ip_email:${ip}:${innocentEmail}`,
      `login:email:${innocentEmail}`,
      `login:ip:${ip}`
    );

    const t0 = new Date();
    const settled = await runWithBarrier(
      Array.from({ length: 20 }, () => () => reserveLoginAttempt(ip, targetEmail, t0))
    );

    const allowed = settled.filter((r) => r.status === "fulfilled");
    const blocked = settled.filter((r) => r.status === "rejected");
    expect(allowed.length).toBeLessThanOrEqual(5);
    expect(blocked.length).toBeGreaterThanOrEqual(15);
    for (const rej of blocked) {
      expect((rej as PromiseRejectedResult).reason).toMatchObject({
        statusCode: 429,
        code: "RATE_LIMITED",
      });
    }

    // Separate user behind the exact same hospital NAT IP is NOT locked out!
    await expect(reserveLoginAttempt(ip, innocentEmail, t0)).resolves.toBeUndefined();

    // After 5m cooldown expires, the locked user can reserve again cleanly
    const afterCooldown = new Date(t0.getTime() + LOGIN_LOCK_MS + 1000);
    await expect(
      reserveLoginAttempt(ip, targetEmail, afterCooldown)
    ).resolves.toBeUndefined();

    await clearLoginFailures(ip, targetEmail);
    await clearLoginFailures(ip, innocentEmail);
  });

  it("enforces SECURITY DEFINER AuditLog SHA-256 chain trigger parity under concurrent inserts and edge-case JSONB keys", async () => {
    const uniq = randomUUID().slice(0, 6);

    // 1. Restricted hims_app role cannot read/touch AuditChainState
    await expect(
      execAsApp((c) => c.$queryRaw`SELECT * FROM "AuditChainState"`)
    ).rejects.toThrow(/42501|permission denied/i);

    // 2. Spoofed prevHash/recordHash passed at INSERT time as hims_app is forcibly overwritten by SECURITY DEFINER trg_audit_log_seal_chain
    const spoofedPrev = "a".repeat(64);
    const spoofedRecord = "b".repeat(64);
    const edgeIds = [
      `inc2-edge-1-${uniq}`,
      ...Array.from({ length: 8 }, (_, idx) => `inc2-conc-${idx}-${uniq}`),
    ];
    createdAuditIds.push(...edgeIds);

    await execAsApp((c) =>
      c.auditLog.create({
        data: {
          id: edgeIds[0],
          organizationId: DEFAULT_ORG_ID,
          facilityId: DEFAULT_FACILITY_ID,
          actorUserId: null,
          action: "AUDIT_PARITY_EDGE_KEYS",
          entityType: "Patient",
          entityId: "pat-edge-1",
          prevHash: spoofedPrev,
          recordHash: spoofedRecord,
          // "b" (len 1) vs "aa" (len 2): Postgres jsonb stores "b" before "aa", while JS sorts "aa" before "b"
          details: {
            b: 1,
            aa: 2,
            nested: { zero: 0, dec: 1.5, flag: true, empty: null },
            unicode: "₹1,500.00 — मरीज",
            escaped: 'quote "here" \n newline \\ backslash',
          },
          createdAt: new Date("2026-12-18T14:22:33.456Z"),
        },
      })
    );

    const edgeRow = await prisma.auditLog.findUniqueOrThrow({
      where: { id: edgeIds[0] },
    });
    expect(edgeRow.prevHash).not.toBe(spoofedPrev);
    expect(edgeRow.recordHash).not.toBe(spoofedRecord);
    expect(edgeRow.recordHash).toBe(
      computeDbAuditRecordHash(
        {
          id: edgeRow.id,
          dbSeq: edgeRow.seq,
          organizationId: edgeRow.organizationId,
          facilityId: edgeRow.facilityId,
          hashVersion: edgeRow.hashVersion === 2 ? 2 : 1,
          actorUserId: edgeRow.actorUserId,
          action: edgeRow.action,
          entityType: edgeRow.entityType,
          entityId: edgeRow.entityId,
          details: edgeRow.details,
          createdAt: edgeRow.createdAt,
        },
        edgeRow.prevHash
      )
    );

    // 3. 8-way concurrent barrier inserts serialize seq and hash-chain order linearly with zero chain forks
    await runWithBarrier(
      edgeIds.slice(1).map((id, idx) => () =>
        execAsApp((c) =>
          c.auditLog.create({
            data: {
              id,
              organizationId: DEFAULT_ORG_ID,
              facilityId: DEFAULT_FACILITY_ID,
              actorUserId: idx % 2 === 0 ? adminActor.id : null,
              action: `AUDIT_CONCURRENT_CHAIN_${idx}`,
              entityType: "Bill",
              entityId: `bill-conc-${idx}`,
              details: { idx, arr: [1, "two", { k2: false, a: null }], z: 10, ab: 20 },
            },
          })
        )
      )
    );

    const rows = await prisma.auditLog.findMany({
      where: { id: { in: edgeIds } },
      orderBy: { seq: "asc" },
    });
    expect(rows).toHaveLength(9);

    // Explicitly assert 8 distinct strictly consecutive seq values (+1 monotonic increment)
    const concRows = rows.slice(1);
    const seqs = concRows.map((r) => r.seq);
    expect(new Set(seqs.map((s) => s.toString())).size).toBe(8);
    for (let i = 1; i < concRows.length; i++) {
      expect(concRows[i].seq).toBe(concRows[i - 1].seq + BigInt(1));
      expect(concRows[i].prevHash).toBe(concRows[i - 1].recordHash);
    }

    // Byte-for-byte parity across all 8 concurrent rows AND strict contiguous seq -> prevHash linking
    const parity = verifyDbAuditChain(
      concRows.map((r) => ({
        id: r.id,
        dbSeq: r.seq,
        organizationId: r.organizationId,
        facilityId: r.facilityId,
        hashVersion: r.hashVersion === 2 ? 2 : 1,
        actorUserId: r.actorUserId,
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        details: r.details,
        createdAt: r.createdAt,
        dbPrevHash: r.prevHash,
        dbRecordHash: r.recordHash,
      })),
      { requireContiguousLinks: true }
    );
    expect(parity, parity.errors.join("; ")).toEqual({
      ok: true,
      verifiedCount: 8,
      errors: [],
    });

    // 4. Rolled-back transaction must NOT leak a gap in seq or poison AuditChainState for subsequent inserts
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.auditLog.create({
          data: {
            id: `inc2-aborted-${uniq}`,
            organizationId: DEFAULT_ORG_ID,
            facilityId: DEFAULT_FACILITY_ID,
            actorUserId: adminActor.id,
            action: "AUDIT_ABORTED_ROLLBACK_PROBE",
            entityType: "Bill",
            entityId: "bill-aborted",
            details: { rolledBack: true },
          },
        });
        throw new Error("SIMULATED_AUDIT_TX_ABORT");
      })
    ).rejects.toThrow("SIMULATED_AUDIT_TX_ABORT");

    const postAbortId = `inc2-post-abort-${uniq}`;
    createdAuditIds.push(postAbortId);
    const postAbortRow = await execAsApp((c) =>
      c.auditLog.create({
        data: {
          id: postAbortId,
          organizationId: DEFAULT_ORG_ID,
          facilityId: DEFAULT_FACILITY_ID,
          actorUserId: adminActor.id,
          action: "AUDIT_POST_ABORT_CONTINUITY",
          entityType: "Bill",
          entityId: "bill-post-abort",
          details: { continuous: true },
        },
      })
    );
    expect(postAbortRow.seq).toBe(concRows[concRows.length - 1].seq + BigInt(1));
    expect(postAbortRow.prevHash).toBe(concRows[concRows.length - 1].recordHash);

    // 5. Sequence generator remains >= MAX(seq) without rewinding
    const seqState = await prisma.$queryRaw<Array<{ last_val: bigint; is_called: boolean }>>`
      SELECT last_value::bigint AS last_val, is_called FROM public."AuditLog_seq_seq"
    `;
    expect(seqState[0]?.is_called).toBe(true);
    expect(seqState[0]?.last_val).toBeGreaterThanOrEqual(postAbortRow.seq);

    // 6. Append-only protections remain enforced for hims_app & owner after trigger update
    await expect(
      execAsApp((c) =>
        c.$executeRawUnsafe(`UPDATE "AuditLog" SET "action" = 'TAMPERED' WHERE "id" = '${postAbortId}'`)
      )
    ).rejects.toThrow(/42501|permission denied|append-only/i);
    await expect(
      execAsApp((c) =>
        c.$executeRawUnsafe(`DELETE FROM "AuditLog" WHERE "id" = '${postAbortId}'`)
      )
    ).rejects.toThrow(/42501|permission denied|append-only/i);
  });
});
