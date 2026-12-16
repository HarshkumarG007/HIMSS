import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withTransaction } from "@/lib/prisma";
import {
  addBillItem,
  computePaymentRequestHash,
  createBill,
  recordPaymentWithStatus,
} from "@/services/billing-service";
import type { AuthenticatedUser } from "@/lib/rbac";
import {
  assertSafePgTestDatabaseUrl,
  createTestPrismaClient,
  runWithBarrier,
} from "./pg-test-helper";

assertSafePgTestDatabaseUrl();
const prisma = createTestPrismaClient();

let receptionActor!: AuthenticatedUser;
const createdPatientIds: string[] = [];
const createdBillIds: string[] = [];

async function createTestBillFixture(prefix: string, amountPaise = 150_000) {
  const ts = Date.now();
  const suffix = String(ts).slice(-5);
  const pat = await prisma.patient.create({
    data: {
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
    await prisma.$disconnect();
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

  it("serializes a 10-way simultaneous burst with identical Idempotency-Key into 1 charge and 9 replays", async () => {
    const { bill } = await createTestBillFixture("burst10", 200_000);
    const burstKey = `pay_burst10_${Date.now()}`;

    const results = await runWithBarrier(
      Array.from({ length: 10 }, () => () =>
        recordPaymentWithStatus(
          bill.id,
          {
            amountPaise: 60_000,
            mode: "UPI",
            reference: "UPI-BURST-10",
            idempotencyKey: burstKey,
          },
          receptionActor
        )
      )
    );

    type PaymentResult = Awaited<ReturnType<typeof recordPaymentWithStatus>>;
    const rejected = results.filter((r) => r.status === "rejected");
    const fulfilled = results
      .filter((r): r is PromiseFulfilledResult<PaymentResult> => r.status === "fulfilled")
      .map((r) => r.value);

    expect(rejected).toHaveLength(0);
    expect(fulfilled).toHaveLength(10);
    expect(fulfilled.filter((r) => !r.replayed)).toHaveLength(1);
    expect(fulfilled.filter((r) => r.replayed)).toHaveLength(9);

    const dbBill = await prisma.bill.findUniqueOrThrow({ where: { id: bill.id } });
    const dbPayments = await prisma.payment.findMany({ where: { billId: bill.id } });
    expect(dbPayments).toHaveLength(1);
    expect(dbBill.amountPaidPaise).toBe(60_000);
    expect(dbBill.balancePaise).toBe(140_000);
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
        INSERT INTO "Payment" ("id", "billId", "amountPaise", "mode", "idempotencyKey", "requestHash", "recordedById")
        VALUES (${`raw-dup-${Date.now()}`}, ${bill.id}, 10000, 'CASH'::"PaymentMode", ${key}, ${validHash}, ${receptionActor.id})
      `
    ).rejects.toThrow(/23505|unique/i);

    // Short / invalid idempotencyKey rejected by CHECK Payment_idempotency_key_len
    await expect(
      prisma.$executeRaw`
        INSERT INTO "Payment" ("id", "billId", "amountPaise", "mode", "idempotencyKey", "requestHash", "recordedById")
        VALUES (${`raw-short-${Date.now()}`}, ${bill.id}, 10000, 'CASH'::"PaymentMode", 'tiny', ${validHash}, ${receptionActor.id})
      `
    ).rejects.toThrow(/Payment_idempotency_key_len|check constraint|23514/i);

    // Non-null key without 64-char requestHash rejected by CHECK Payment_request_hash_present
    await expect(
      prisma.$executeRaw`
        INSERT INTO "Payment" ("id", "billId", "amountPaise", "mode", "idempotencyKey", "requestHash", "recordedById")
        VALUES (${`raw-nohash-${Date.now()}`}, ${bill.id}, 10000, 'CASH'::"PaymentMode", ${`pay_nohash_${Date.now()}`}, NULL, ${receptionActor.id})
      `
    ).rejects.toThrow(/Payment_request_hash_present|check constraint|23514/i);
  });
});
