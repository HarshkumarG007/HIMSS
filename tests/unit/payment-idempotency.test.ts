import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/lib/errors";
import { computePaymentRequestHash } from "@/services/billing-service";
import { idempotencyKeySchema, recordPaymentSchema } from "@/validators/billing";

const mocks = vi.hoisted(() => ({
  requirePermission: vi.fn(),
  recordPaymentWithStatus: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  requirePermission: mocks.requirePermission,
  getCurrentUser: vi.fn(),
  requireAuth: vi.fn(),
  requireRole: vi.fn(),
}));

vi.mock("@/services/billing-service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/billing-service")>();
  return {
    ...actual,
    recordPaymentWithStatus: mocks.recordPaymentWithStatus,
  };
});

import { POST as recordPaymentRoute } from "@/app/api/bills/[id]/payments/route";

describe("Milestone 01 — Payment Idempotency Key & Route Contract", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePermission.mockResolvedValue({
      id: "user_rec_1",
      name: "Reception Desk",
      email: "reception@hims.demo",
      role: "RECEPTION",
      active: true,
      doctorId: null,
    });
  });

  it("validates idempotency keys and rejects whitespace, short, or unsafe keys", () => {
    expect(idempotencyKeySchema.safeParse("pay_12345678-abcd").success).toBe(true);
    expect(idempotencyKeySchema.safeParse("  pay_valid_key_01  ").success).toBe(true);
    expect(idempotencyKeySchema.safeParse("short").success).toBe(false);
    expect(idempotencyKeySchema.safeParse("bad key with space").success).toBe(false);
    expect(idempotencyKeySchema.safeParse("").success).toBe(false);
    expect(idempotencyKeySchema.safeParse("k".repeat(129)).success).toBe(false);

    expect(
      recordPaymentSchema.safeParse({
        amountPaise: 50000,
        mode: "CASH",
        idempotencyKey: "pay_uuid_12345678",
      }).success
    ).toBe(true);
  });

  it("produces deterministic SHA-256 request fingerprints across trimmed references and sensitive fields", () => {
    const base = computePaymentRequestHash({
      billId: "bill_1",
      amountPaise: 50000,
      mode: "UPI",
      reference: "  UPI-TXN-100  ",
    });
    const trimmedEqual = computePaymentRequestHash({
      billId: "bill_1",
      amountPaise: 50000,
      mode: "UPI",
      reference: "UPI-TXN-100",
    });
    const diffAmount = computePaymentRequestHash({
      billId: "bill_1",
      amountPaise: 60000,
      mode: "UPI",
      reference: "UPI-TXN-100",
    });
    const diffBill = computePaymentRequestHash({
      billId: "bill_2",
      amountPaise: 50000,
      mode: "UPI",
      reference: "UPI-TXN-100",
    });
    const diffMode = computePaymentRequestHash({
      billId: "bill_1",
      amountPaise: 50000,
      mode: "CARD",
      reference: "UPI-TXN-100",
    });

    expect(base).toHaveLength(64);
    expect(base).toBe(trimmedEqual);
    expect(diffAmount).not.toBe(base);
    expect(diffBill).not.toBe(base);
    expect(diffMode).not.toBe(base);
  });

  it("returns 201 Created on first payment and 200 OK with Idempotency-Replayed header on retry", async () => {
    const sampleBill = { id: "bill_1", billNumber: "BILL-2026-00001", balancePaise: 100000 };
    mocks.recordPaymentWithStatus
      .mockResolvedValueOnce({ bill: sampleBill, replayed: false })
      .mockResolvedValueOnce({ bill: sampleBill, replayed: true });

    const req1 = new NextRequest("http://localhost:3000/api/bills/bill_1/payments", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "pay_retry_test_001",
      },
      body: JSON.stringify({ amountPaise: 50000, mode: "UPI", reference: "UPI-001" }),
    });
    const res1 = await recordPaymentRoute(req1, { params: Promise.resolve({ id: "bill_1" }) });
    expect(res1.status).toBe(201);
    expect(res1.headers.get("Idempotency-Replayed")).toBeNull();
    expect(mocks.recordPaymentWithStatus).toHaveBeenCalledWith(
      "bill_1",
      expect.objectContaining({ idempotencyKey: "pay_retry_test_001" }),
      expect.objectContaining({ role: "RECEPTION" })
    );

    const req2 = new NextRequest("http://localhost:3000/api/bills/bill_1/payments", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "pay_retry_test_001",
      },
      body: JSON.stringify({ amountPaise: 50000, mode: "UPI", reference: "UPI-001" }),
    });
    const res2 = await recordPaymentRoute(req2, { params: Promise.resolve({ id: "bill_1" }) });
    const body2 = await res2.json();
    expect(res2.status).toBe(200);
    expect(res2.headers.get("Idempotency-Replayed")).toBe("true");
    expect(body2.data.idempotentReplay).toBe(true);
    expect(body2.data.bill.id).toBe("bill_1");
  });

  it("rejects mismatched header vs body Idempotency-Key (400) and invalid header format (400)", async () => {
    const reqMismatch = new NextRequest("http://localhost:3000/api/bills/bill_1/payments", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "pay_header_key_001",
      },
      body: JSON.stringify({
        amountPaise: 50000,
        mode: "CASH",
        idempotencyKey: "pay_body_key_999",
      }),
    });
    const resMismatch = await recordPaymentRoute(reqMismatch, {
      params: Promise.resolve({ id: "bill_1" }),
    });
    expect(resMismatch.status).toBe(400);
    expect(mocks.recordPaymentWithStatus).not.toHaveBeenCalled();

    const reqInvalidHeader = new NextRequest("http://localhost:3000/api/bills/bill_1/payments", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "bad",
      },
      body: JSON.stringify({ amountPaise: 50000, mode: "CASH" }),
    });
    const resInvalid = await recordPaymentRoute(reqInvalidHeader, {
      params: Promise.resolve({ id: "bill_1" }),
    });
    expect(resInvalid.status).toBe(400);
  });

  it("propagates 409 IDEMPOTENCY_CONFLICT when reused key carries differing payload", async () => {
    mocks.recordPaymentWithStatus.mockRejectedValueOnce(
      new AppError(
        409,
        "IDEMPOTENCY_CONFLICT",
        "This Idempotency-Key was already used for a different payment request on this bill"
      )
    );

    const req = new NextRequest("http://localhost:3000/api/bills/bill_1/payments", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": "pay_reused_key_001",
      },
      body: JSON.stringify({ amountPaise: 90000, mode: "CASH" }),
    });
    const res = await recordPaymentRoute(req, { params: Promise.resolve({ id: "bill_1" }) });
    const body = await res.json();
    expect(res.status).toBe(409);
    expect(body.error.code).toBe("IDEMPOTENCY_CONFLICT");
  });
});
