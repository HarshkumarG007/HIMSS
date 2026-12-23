import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withTransaction } from "@/lib/prisma";
import {
  addBillItem,
  computePaymentRequestHash,
  createBill,
  recordPaymentWithStatus,
} from "@/services/billing-service";
import type { AuthenticatedUser } from "@/lib/rbac";
import { DEFAULT_FACILITY_ID, DEFAULT_ORG_ID } from "@/lib/tenant";
import {
  assertSafePgTestDatabaseUrl,
  createTestPrismaClient,
  runWithBarrier,
} from "./pg-test-helper";

assertSafePgTestDatabaseUrl();
const prisma = createTestPrismaClient();
// Isolated single-connection clients for lock-hold and pg_stat_activity sampling without consuming burst pool slots
const lockHolderPrisma = createTestPrismaClient({
  max: 1,
  connectionTimeoutMillis: 5_000,
});
const monitorPrisma = createTestPrismaClient({
  max: 1,
  connectionTimeoutMillis: 5_000,
});

let receptionActor!: AuthenticatedUser;
const createdPatientIds: string[] = [];
const createdBillIds: string[] = [];

async function createTestBillFixture(prefix: string, amountPaise = 150_000) {
  const ts = Date.now();
  const suffix = String(ts).slice(-5);
  const pat = await prisma.patient.create({
    data: {
      organizationId: DEFAULT_ORG_ID,
      facilityId: DEFAULT_FACILITY_ID,
      id: `m1-${prefix}-pat-${ts}`,
      uhid: `M1-${prefix}-${ts}`,
      fullName: `M1 ${prefix} Patient ${ts}`,
      canonicalName: `m1 ${prefix.toLowerCase()} patient ${ts}`,
      ageYears: 41,
      gender: "FEMALE",
      phone: `+91-97800-${suffix}`,
      canonicalPhone: `97800${suffix}`,
      address: "10 Idempotency Lane",
      emergencyContactName: "Emergency Contact",
      emergencyContactPhone: "+91-98000-00011",
    },
  });
  createdPatientIds.push(pat.id);

  const bill = await createBill(
    {
      patientId: pat.id,
      discountPaise: 0,
      taxRateBps: 0,
      items: [
        {
          category: "PROCEDURE",
          description: `Milestone 01 Charge (${prefix})`,
          quantity: 1,
          unitPricePaise: amountPaise,
        },
      ],
    },
    receptionActor
  );
  createdBillIds.push(bill.id);
  return { patient: pat, bill };
}

describe("Milestone 01 — Real PostgreSQL Payment Idempotency & Retry Safety", () => {
  beforeAll(async () => {
    const rec = await prisma.user.findUniqueOrThrow({
      where: { email: "reception@hims.demo" },
    });
    receptionActor = {
      id: rec.id,
      name: rec.name,
      email: rec.email,
      role: rec.role,
      active: rec.active,
      doctorId: null,
      organizationId: DEFAULT_ORG_ID,
      facilityId: DEFAULT_FACILITY_ID,
    };
  });

  afterAll(async () => {
    if (createdBillIds.length > 0 || createdPatientIds.length > 0) {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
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
          await tx.auditLog.deleteMany({
            where: { entityId: { in: createdPatientIds } },
          });
          await tx.patient.deleteMany({
            where: { id: { in: createdPatientIds } },
          });
        }
      });
    }
    await Promise.all([
      prisma.$disconnect(),
      lockHolderPrisma.$disconnect(),
      monitorPrisma.$disconnect(),
    ]);
  });

  it("handles retries after successful partial and final-settlement commits without duplicate charges", async () => {
    const { bill } = await createTestBillFixture("replay", 150_000);
    const partialKey = `pay_partial_${Date.now()}`;
    const settleKey = `pay_settle_${Date.now()}`;

    // Attempt 1: partial ₹500 (50,000 paise)
    const first = await recordPaymentWithStatus(
      bill.id,
      { amountPaise: 50_000, mode: "UPI", reference: "UPI-REPLAY-1", idempotencyKey: partialKey },
      receptionActor
    );
    expect(first.replayed).toBe(false);
    expect(first.bill.amountPaidPaise).toBe(50_000);
    expect(first.bill.balancePaise).toBe(100_000);
    expect(first.bill.paymentStatus).toBe("PARTIALLY_PAID");

    // Retries 2 and 3 with exact same partial key (simulates dropped HTTP response)
    const retry1 = await recordPaymentWithStatus(
      bill.id,
      { amountPaise: 50_000, mode: "UPI", reference: "UPI-REPLAY-1", idempotencyKey: partialKey },
      receptionActor
    );
    const retry2 = await recordPaymentWithStatus(
      bill.id,
      { amountPaise: 50_000, mode: "UPI", reference: "UPI-REPLAY-1", idempotencyKey: partialKey },
      receptionActor
    );
    expect(retry1.replayed).toBe(true);
    expect(retry2.replayed).toBe(true);
    expect(retry2.bill.amountPaidPaise).toBe(50_000);
    expect(retry2.bill.balancePaise).toBe(100_000);

    // Final settling payment ₹1,000 -> PAID (balance = 0)
    const settleFirst = await recordPaymentWithStatus(
      bill.id,
      { amountPaise: 100_000, mode: "CARD", reference: "CARD-FINAL-1", idempotencyKey: settleKey },
      receptionActor
    );
    expect(settleFirst.replayed).toBe(false);
    expect(settleFirst.bill.balancePaise).toBe(0);
    expect(settleFirst.bill.paymentStatus).toBe("PAID");

    // Critical boundary: retrying the FINAL settling payment even when balance == 0 must replay cleanly, NOT 409
    const settleRetry = await recordPaymentWithStatus(
      bill.id,
      { amountPaise: 100_000, mode: "CARD", reference: "CARD-FINAL-1", idempotencyKey: settleKey },
      receptionActor
    );
    expect(settleRetry.replayed).toBe(true);
    expect(settleRetry.bill.balancePaise).toBe(0);
    expect(settleRetry.bill.paymentStatus).toBe("PAID");

    const payments = await prisma.payment.findMany({ where: { billId: bill.id } });
    const auditPayments = await prisma.auditLog.count({
      where: { entityId: bill.id, action: "PAYMENT_RECORDED" },
    });
    expect(payments).toHaveLength(2);
    expect(auditPayments).toBe(2);
  });

  it("serializes an 8-way simultaneous burst with identical Idempotency-Key into 1 charge and 7 replays", async () => {
    const { bill } = await createTestBillFixture("burst8", 200_000);
    const burstKey = `pay_burst8_${Date.now()}`;
    // Eight concurrent callers on one (billId, idempotencyKey) proves mutual exclusion while leaving pool headroom
    const BURST_CONCURRENCY = 8;

    const results = await runWithBarrier(
      Array.from({ length: BURST_CONCURRENCY }, () => () =>
        recordPaymentWithStatus(
          bill.id,
          {
            amountPaise: 60_000,
            mode: "UPI",
            reference: "UPI-BURST-8",
            idempotencyKey: burstKey,
          },
          receptionActor
        )
      )
    );

    type PaymentResult = Awaited<ReturnType<typeof recordPaymentWithStatus>>;
    const rejected = results.filter(
      (r): r is PromiseRejectedResult => r.status === "rejected"
    );
    const fulfilled = results
      .filter((r): r is PromiseFulfilledResult<PaymentResult> => r.status === "fulfilled")
      .map((r) => r.value);

    expect(
      rejected,
      JSON.stringify(
        rejected.map((r) => {
          const err = r.reason as { code?: unknown; message?: string; meta?: unknown };
          return {
            code: err?.code,
            tail: err?.message?.slice(-350),
            meta: err?.meta,
          };
        })
      )
    ).toHaveLength(0);
    expect(fulfilled).toHaveLength(BURST_CONCURRENCY);
    expect(fulfilled.filter((r) => !r.replayed)).toHaveLength(1);
    expect(fulfilled.filter((r) => r.replayed)).toHaveLength(BURST_CONCURRENCY - 1);

    const dbBill = await prisma.bill.findUniqueOrThrow({ where: { id: bill.id } });
    const dbPayments = await prisma.payment.findMany({ where: { billId: bill.id } });
    expect(dbPayments).toHaveLength(1);
    expect(dbBill.amountPaidPaise).toBe(60_000);
    expect(dbBill.balancePaise).toBe(140_000);
  });

  it("peak pool demand during an 8-way burst stays under max", async () => {
    const { bill } = await createTestBillFixture("poolpeak", 200_000);
    const ts = Date.now();
    const samples: number[] = [];
    let sampling = false;

    const sampleOnce = async () => {
      if (sampling) return;
      sampling = true;
      try {
        const rows = await monitorPrisma.$queryRaw<Array<{ cnt: number }>>`
          SELECT count(*)::int AS cnt
          FROM pg_stat_activity
          WHERE datname = current_database()
            AND backend_type = 'client backend'
        `;
        if (rows[0]?.cnt !== undefined) {
          samples.push(Number(rows[0].cnt));
        }
      } finally {
        sampling = false;
      }
    };

    await sampleOnce();
    const poll = setInterval(() => {
      void sampleOnce();
    }, 100);

    try {
      const settled = await runWithBarrier(
        Array.from({ length: 8 }, (_, idx) => () =>
          recordPaymentWithStatus(
            bill.id,
            {
              amountPaise: 1_000,
              mode: "UPI",
              reference: `UPI-PEAK-${idx}`,
              idempotencyKey: `pay_pool_peak_${ts}_${idx}`,
            },
            receptionActor
          )
        )
      );
      expect(settled.every((r) => r.status === "fulfilled")).toBe(true);
    } finally {
      clearInterval(poll);
    }

    await sampleOnce();
    const peakConnections = Math.max(...samples);
    console.info(
      `[POOL-PEAK] samples=${JSON.stringify(samples)} max=${peakConnections}`
    );
    expect(samples.length).toBeGreaterThan(0);
    expect(peakConnections).toBeLessThan(16);
  });

  it("rejects key reuse with different payload (409 IDEMPOTENCY_CONFLICT) and isolates keys per bill", async () => {
    const { bill: billA } = await createTestBillFixture("scopeA", 120_000);
    const { bill: billB } = await createTestBillFixture("scopeB", 120_000);
    const sharedKey = `pay_shared_key_${Date.now()}`;

    const firstA = await recordPaymentWithStatus(
      billA.id,
      { amountPaise: 40_000, mode: "UPI", reference: "UPI-A-1", idempotencyKey: sharedKey },
      receptionActor
    );
    expect(firstA.replayed).toBe(false);

    // Same key + different amount/mode/reference on billA must reject 409 IDEMPOTENCY_CONFLICT
    await expect(
      recordPaymentWithStatus(
        billA.id,
        { amountPaise: 50_000, mode: "UPI", reference: "UPI-A-1", idempotencyKey: sharedKey },
        receptionActor
      )
    ).rejects.toMatchObject({ statusCode: 409, code: "IDEMPOTENCY_CONFLICT" });

    await expect(
      recordPaymentWithStatus(
        billA.id,
        { amountPaise: 40_000, mode: "CARD", reference: "UPI-A-1", idempotencyKey: sharedKey },
        receptionActor
      )
    ).rejects.toMatchObject({ statusCode: 409, code: "IDEMPOTENCY_CONFLICT" });

    // Same key on distinct billB succeeds independently
    const firstB = await recordPaymentWithStatus(
      billB.id,
      { amountPaise: 40_000, mode: "UPI", reference: "UPI-B-1", idempotencyKey: sharedKey },
      receptionActor
    );
    expect(firstB.replayed).toBe(false);

    const paymentsA = await prisma.payment.count({ where: { billId: billA.id } });
    const paymentsB = await prisma.payment.count({ where: { billId: billB.id } });
    expect(paymentsA).toBe(1);
    expect(paymentsB).toBe(1);
  });

  it("allows retry with the same Idempotency-Key after prior transaction failures or rollbacks", async () => {
    const { bill } = await createTestBillFixture("rollback", 100_000);
    const key = `pay_retry_after_fail_${Date.now()}`;

    // Failure 1: Overpayment validation abort (₹1,500 > ₹1,000 balance)
    await expect(
      recordPaymentWithStatus(
        bill.id,
        { amountPaise: 150_000, mode: "UPI", reference: "UPI-RETRY-OK", idempotencyKey: key },
        receptionActor
      )
    ).rejects.toMatchObject({ statusCode: 422, code: "OVERPAYMENT_NOT_ALLOWED" });

    // Failure 2: Mid-transaction DB failure right after inserting Payment row
    const reqHash = computePaymentRequestHash({
      billId: bill.id,
      amountPaise: 150_000,
      mode: "UPI",
      reference: "UPI-RETRY-OK",
    });
    await expect(
      withTransaction(async (tx) => {
        await tx.payment.create({
          data: {
            organizationId: DEFAULT_ORG_ID,
            facilityId: DEFAULT_FACILITY_ID,
            billId: bill.id,
            amountPaise: 150_000,
            mode: "UPI",
            reference: "UPI-RETRY-OK",
            idempotencyKey: key,
            requestHash: reqHash,
            recordedById: receptionActor.id,
          },
        });
        throw new Error("Simulated mid-transaction crash before commit");
      })
    ).rejects.toThrow("Simulated mid-transaction crash");

    expect(await prisma.payment.count({ where: { billId: bill.id } })).toBe(0);

    // Add valid charge raising bill total to ₹1,500, then retry exact same Idempotency-Key -> commits!
    await addBillItem(
      bill.id,
      { category: "LABORATORY", description: "Additional panel", quantity: 1, unitPricePaise: 50_000 },
      receptionActor
    );

    const recovered = await recordPaymentWithStatus(
      bill.id,
      { amountPaise: 150_000, mode: "UPI", reference: "UPI-RETRY-OK", idempotencyKey: key },
      receptionActor
    );
    expect(recovered.replayed).toBe(false);
    expect(recovered.bill.balancePaise).toBe(0);
    expect(recovered.bill.paymentStatus).toBe("PAID");
    expect(await prisma.payment.count({ where: { billId: bill.id } })).toBe(1);
  });

  it("enforces database unique index and SQL CHECK constraints directly against raw SQL bypasses", async () => {
    const { bill } = await createTestBillFixture("rawsql", 100_000);
    const key = `pay_rawsql_${Date.now()}`;
    const validHash = computePaymentRequestHash({
      billId: bill.id,
      amountPaise: 10_000,
      mode: "CASH",
      reference: null,
    });

    await recordPaymentWithStatus(
      bill.id,
      { amountPaise: 10_000, mode: "CASH", idempotencyKey: key },
      receptionActor
    );

    // Duplicate (billId, idempotencyKey) rejected by PostgreSQL 23505
    await expect(
      prisma.$executeRaw`
        INSERT INTO "Payment" ("id", "organizationId", "facilityId", "billId", "amountPaise", "mode", "idempotencyKey", "requestHash", "recordedById")
        VALUES (${`raw-dup-${Date.now()}`}, ${DEFAULT_ORG_ID}, ${DEFAULT_FACILITY_ID}, ${bill.id}, 10000, 'CASH'::"PaymentMode", ${key}, ${validHash}, ${receptionActor.id})
      `
    ).rejects.toThrow(/23505|unique/i);

    // Short / invalid idempotencyKey rejected by CHECK Payment_idempotency_key_len
    await expect(
      prisma.$executeRaw`
        INSERT INTO "Payment" ("id", "organizationId", "facilityId", "billId", "amountPaise", "mode", "idempotencyKey", "requestHash", "recordedById")
        VALUES (${`raw-short-${Date.now()}`}, ${DEFAULT_ORG_ID}, ${DEFAULT_FACILITY_ID}, ${bill.id}, 10000, 'CASH'::"PaymentMode", 'tiny', ${validHash}, ${receptionActor.id})
      `
    ).rejects.toThrow(/Payment_idempotency_key_len|check constraint|23514/i);

    // Non-null key without 64-char requestHash rejected by CHECK Payment_request_hash_present
    await expect(
      prisma.$executeRaw`
        INSERT INTO "Payment" ("id", "organizationId", "facilityId", "billId", "amountPaise", "mode", "idempotencyKey", "requestHash", "recordedById")
        VALUES (${`raw-nohash-${Date.now()}`}, ${DEFAULT_ORG_ID}, ${DEFAULT_FACILITY_ID}, ${bill.id}, 10000, 'CASH'::"PaymentMode", ${`pay_nohash_${Date.now()}`}, NULL, ${receptionActor.id})
      `
    ).rejects.toThrow(/Payment_request_hash_present|check constraint|23514/i);
  });

  it("allows multiple partial payments under distinct Idempotency-Keys and preserves nullable keyless coexistence", async () => {
    const { bill } = await createTestBillFixture("multipart", 150_000);
    const key1 = `pay_part1_${Date.now()}`;
    const key2 = `pay_part2_${Date.now()}`;

    const p1 = await recordPaymentWithStatus(
      bill.id,
      { amountPaise: 50_000, mode: "CASH", idempotencyKey: key1 },
      receptionActor
    );
    const p2 = await recordPaymentWithStatus(
      bill.id,
      { amountPaise: 40_000, mode: "UPI", reference: "UPI-PART-2", idempotencyKey: key2 },
      receptionActor
    );

    expect(p1.replayed).toBe(false);
    expect(p2.replayed).toBe(false);
    expect(p2.bill.amountPaidPaise).toBe(90_000);
    expect(p2.bill.balancePaise).toBe(60_000);
    expect(p2.bill.paymentStatus).toBe("PARTIALLY_PAID");

    // Replaying either partial key returns cached ledger state without extra Payment rows
    const r1 = await recordPaymentWithStatus(
      bill.id,
      { amountPaise: 50_000, mode: "CASH", idempotencyKey: key1 },
      receptionActor
    );
    const r2 = await recordPaymentWithStatus(
      bill.id,
      { amountPaise: 40_000, mode: "UPI", reference: "UPI-PART-2", idempotencyKey: key2 },
      receptionActor
    );
    expect(r1.replayed).toBe(true);
    expect(r2.replayed).toBe(true);

    // Two keyless legacy payments (NULL idempotencyKey) on the same bill also succeed cleanly
    const legacy1 = await recordPaymentWithStatus(
      bill.id,
      { amountPaise: 10_000, mode: "CASH" },
      receptionActor
    );
    const legacy2 = await recordPaymentWithStatus(
      bill.id,
      { amountPaise: 10_000, mode: "CASH" },
      receptionActor
    );
    expect(legacy1.replayed).toBe(false);
    expect(legacy2.replayed).toBe(false);
    expect(legacy2.bill.amountPaidPaise).toBe(110_000);
    expect(legacy2.bill.balancePaise).toBe(40_000);
    expect(await prisma.payment.count({ where: { billId: bill.id } })).toBe(4);
  });

  it("recovers deterministically when retry arrives after lock-wait timeout while winner commits", async () => {
    const { bill } = await createTestBillFixture("locktimeout", 120_000);
    const retryKey = `pay_lock_tmo_${Date.now()}`;

    let markLockHeld!: () => void;
    const lockHeld = new Promise<void>((resolve) => {
      markLockHeld = resolve;
    });
    let releaseSessionA!: () => void;
    const sessionBCanFinish = new Promise<void>((resolve) => {
      releaseSessionA = resolve;
    });

    // Session A acquires Bill FOR UPDATE on isolated lockHolderPrisma so burst pool slots remain free
    const sessionA = lockHolderPrisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Bill" WHERE "id" = ${bill.id} FOR UPDATE`;
      markLockHeld();
      await sessionBCanFinish;
      const hash = computePaymentRequestHash({
        billId: bill.id,
        amountPaise: 60_000,
        mode: "CARD",
        reference: "CARD-LOCK-1",
      });
      await tx.payment.create({
        data: {
          organizationId: DEFAULT_ORG_ID,
          facilityId: DEFAULT_FACILITY_ID,
          billId: bill.id,
          amountPaise: 60_000,
          mode: "CARD",
          reference: "CARD-LOCK-1",
          idempotencyKey: retryKey,
          requestHash: hash,
          recordedById: receptionActor.id,
        },
      });
      await tx.bill.update({
        where: { id: bill.id },
        data: {
          amountPaidPaise: 60_000,
          balancePaise: 60_000,
          paymentStatus: "PARTIALLY_PAID",
        },
      });
    });

    await lockHeld;
    try {
      await expect(
        withTransaction(async (tx) => {
          await tx.$executeRaw`SET LOCAL lock_timeout = '50ms'`;
          await tx.$queryRaw`SELECT "id" FROM "Bill" WHERE "id" = ${bill.id} FOR UPDATE`;
        })
      ).rejects.toThrow(/55P03|lock timeout/i);
    } finally {
      releaseSessionA();
    }

    await sessionA;

    // Caller whose earlier lock-wait/network attempt timed out retries with identical Idempotency-Key -> replays safely!
    const recovered = await recordPaymentWithStatus(
      bill.id,
      {
        amountPaise: 60_000,
        mode: "CARD",
        reference: "CARD-LOCK-1",
        idempotencyKey: retryKey,
      },
      receptionActor
    );
    expect(recovered.replayed).toBe(true);
    expect(recovered.bill.amountPaidPaise).toBe(60_000);
    expect(recovered.bill.balancePaise).toBe(60_000);
    expect(await prisma.payment.count({ where: { billId: bill.id } })).toBe(1);
  });
});
