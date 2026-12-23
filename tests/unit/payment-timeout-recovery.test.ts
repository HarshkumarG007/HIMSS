import { Prisma } from "@/generated/prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthenticatedUser } from "@/lib/rbac";

const mocks = vi.hoisted(() => ({
  paymentFindUnique: vi.fn(),
  billFindUnique: vi.fn(),
  withTransaction: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    payment: {
      findUnique: mocks.paymentFindUnique,
    },
    bill: {
      findUnique: mocks.billFindUnique,
    },
  },
  withTransaction: mocks.withTransaction,
  withTenantRead: vi.fn(async (_tenant: unknown, cb: (tx: unknown) => Promise<unknown>) =>
    cb({
      payment: { findUnique: mocks.paymentFindUnique },
      bill: { findUnique: mocks.billFindUnique },
    })
  ),
  withTenantTransaction: vi.fn(
    async (_tenant: unknown, cb: (tx: unknown) => Promise<unknown>) => mocks.withTransaction(cb)
  ),
}));

import {
  computePaymentRequestHash,
  recordPaymentWithStatus,
} from "@/services/billing-service";

const receptionActor: AuthenticatedUser = {
  id: "user_rec_1",
  name: "Reception Desk",
  email: "reception@hims.demo",
  role: "RECEPTION",
  active: true,
  doctorId: null,
  organizationId: "org_default",
  facilityId: "fac_default",
};

function makeP2028Error() {
  return new Prisma.PrismaClientKnownRequestError(
    "Transaction API error: Transaction already closed",
    {
      code: "P2028",
      clientVersion: "7.10.1",
    }
  );
}

describe("Milestone 01 — Deterministic P2028 Transaction Timeout Recovery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("recovers original committed bill on P2028 timeout without inserting a duplicate payment", async () => {
    const key = "pay_timeout_winner_01";
    const expectedHash = computePaymentRequestHash({
      billId: "bill_1",
      amountPaise: 50_000,
      mode: "UPI",
      reference: "UPI-TMO-01",
    });

    const committedBill = {
      id: "bill_1",
      billNumber: "BILL-2026-00001",
      subtotalPaise: 150_000,
      discountPaise: 0,
      taxRateBps: 0,
      taxPaise: 0,
      grandTotalPaise: 150_000,
      amountPaidPaise: 50_000,
      balancePaise: 100_000,
      paymentStatus: "PARTIALLY_PAID",
      patient: { id: "pat_1", uhid: "HIMS-2026-00001", fullName: "Demo", phone: "+91-98000-00001" },
      admission: null,
      items: [],
      payments: [{ id: "pay_1", amountPaise: 50_000, idempotencyKey: key }],
    };

    // Pre-TX lookup finds nothing; TX times out with P2028 after winner committed; post-catch lookup recovers it
    mocks.paymentFindUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "pay_1", requestHash: expectedHash });
    mocks.withTransaction.mockRejectedValueOnce(makeP2028Error());
    mocks.billFindUnique.mockResolvedValueOnce(committedBill);

    const outcome = await recordPaymentWithStatus(
      "bill_1",
      {
        amountPaise: 50_000,
        mode: "UPI",
        reference: "UPI-TMO-01",
        idempotencyKey: key,
      },
      receptionActor
    );

    expect(outcome.replayed).toBe(true);
    expect(outcome.bill.amountPaidPaise).toBe(50_000);
    expect(mocks.paymentFindUnique).toHaveBeenCalledTimes(2);
  });

  it("rejects with 409 IDEMPOTENCY_CONFLICT when P2028 fallback finds key bound to differing payload", async () => {
    const key = "pay_timeout_conflict_02";
    const differingHash = computePaymentRequestHash({
      billId: "bill_1",
      amountPaise: 80_000,
      mode: "UPI",
      reference: "UPI-TMO-02",
    });

    mocks.paymentFindUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: "pay_2", requestHash: differingHash });
    mocks.withTransaction.mockRejectedValueOnce(makeP2028Error());

    await expect(
      recordPaymentWithStatus(
        "bill_1",
        {
          amountPaise: 50_000,
          mode: "UPI",
          reference: "UPI-TMO-02",
          idempotencyKey: key,
        },
        receptionActor
      )
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "IDEMPOTENCY_CONFLICT",
    });
  });

  it("rethrows P2028 when nothing committed and permits clean client retry with identical key", async () => {
    const key = "pay_timeout_retry_03";
    const freshBillAfterRetry = {
      id: "bill_1",
      billNumber: "BILL-2026-00001",
      subtotalPaise: 150_000,
      discountPaise: 0,
      taxRateBps: 0,
      taxPaise: 0,
      grandTotalPaise: 150_000,
      amountPaidPaise: 50_000,
      balancePaise: 100_000,
      paymentStatus: "PARTIALLY_PAID",
      patient: { id: "pat_1", uhid: "HIMS-2026-00001", fullName: "Demo", phone: "+91-98000-00001" },
      admission: null,
      items: [],
      payments: [{ id: "pay_3", amountPaise: 50_000, idempotencyKey: key }],
    };

    // Attempt 1: pre-TX -> null, TX throws P2028, post-catch -> null (transaction did not commit)
    mocks.paymentFindUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    mocks.withTransaction.mockRejectedValueOnce(makeP2028Error());

    await expect(
      recordPaymentWithStatus(
        "bill_1",
        {
          amountPaise: 50_000,
          mode: "CASH",
          idempotencyKey: key,
        },
        receptionActor
      )
    ).rejects.toMatchObject({ code: "P2028" });

    // Attempt 2 (client retries same key): pre-TX -> null, TX commits cleanly
    const txQueryRaw = vi.fn(async (strings: TemplateStringsArray) => {
      const sql = Array.isArray(strings) ? strings.join("?") : String(strings);
      if (sql.includes('INSERT INTO "Payment"')) {
        return [{ id: "pay_3" }];
      }
      return [{ id: "bill_1" }];
    });
    const txPaymentCreate = vi.fn().mockResolvedValue({ id: "pay_3" });
    const txAuditCreate = vi.fn().mockResolvedValue({ id: "aud_3" });
    const txBillUpdate = vi.fn().mockResolvedValue({ id: "bill_1" });
    mocks.paymentFindUnique.mockResolvedValueOnce(null);
    mocks.withTransaction.mockImplementationOnce(async (cb) =>
      cb({
        $queryRaw: txQueryRaw,
        payment: {
          findUnique: vi.fn().mockResolvedValue(null),
          create: txPaymentCreate,
        },
        bill: {
          findUnique: vi
            .fn()
            .mockResolvedValueOnce({
              id: "bill_1",
              balancePaise: 150_000,
              grandTotalPaise: 150_000,
              discountPaise: 0,
              taxRateBps: 0,
              items: [{ totalPaise: 150_000 }],
              payments: [],
            })
            .mockResolvedValueOnce(freshBillAfterRetry),
          update: txBillUpdate,
        },
        auditLog: {
          create: txAuditCreate,
        },
      })
    );

    const retryOutcome = await recordPaymentWithStatus(
      "bill_1",
      {
        amountPaise: 50_000,
        mode: "CASH",
        idempotencyKey: key,
      },
      receptionActor
    );

    expect(retryOutcome.replayed).toBe(false);
    expect(txQueryRaw).toHaveBeenCalledTimes(2);
    expect(txPaymentCreate).not.toHaveBeenCalled();
    expect(txBillUpdate).toHaveBeenCalledTimes(1);
    expect(mocks.billFindUnique).not.toHaveBeenCalled();
    expect(retryOutcome.bill.amountPaidPaise).toBe(50_000);
  });
});
