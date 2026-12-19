import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@/generated/prisma/client";

const { lockCalls, txState, txMock, prismaMock } = vi.hoisted(() => {
  const lockCalls: string[] = [];
  const txState = {
    bedStatus: "AVAILABLE" as "AVAILABLE" | "OCCUPIED" | "CLEANING" | "MAINTENANCE",
    billPaidTotal: 0,
    billBalance: 10000,
    billGrandTotal: 10000,
    billItemCount: 1,
    admissionStatus: "ADMITTED" as "ADMITTED" | "DISCHARGED",
    simulateDischargeFailure: false,
  };

  // Simple in-process mutex per lock key so concurrent Promise.all tests serialize cleanly like SELECT ... FOR UPDATE
  const lockQueues = new Map<string, Promise<void>>();
  async function acquireRowLock(key: string) {
    const prev = lockQueues.get(key) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((res) => {
      release = res;
    });
    lockQueues.set(
      key,
      prev.then(() => next)
    );
    await prev;
    return release;
  }

  const activeReleases: Array<() => void> = [];

  const txMock = {
    $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...vals: unknown[]) => {
      const sql = strings.join("?");
      if (
        sql.includes("nextval") ||
        sql.includes("next_uhid_seq") ||
        sql.includes("next_bill_seq")
      ) {
        return [{ seq: 9 }];
      }
      if (sql.includes('INSERT INTO "Admission"')) {
        return [{ id: String(vals[0] ?? "adm_new") }];
      }
      lockCalls.push(`${sql} :: ${String(vals[0] ?? "")}`);
      const key = `${sql.includes('"Bill"') ? "Bill" : sql.includes('"Admission"') ? "Admission" : "Bed"}:${String(vals[0] ?? "")}`;
      const release = await acquireRowLock(key);
      activeReleases.push(release);
      return [{ id: String(vals[0] ?? "") }];
    }),
    patient: {
      findUnique: vi.fn(),
      findFirst: vi.fn((...args: unknown[]) => (txMock.patient.findUnique as (...a: unknown[]) => unknown)(...args)),
    },
    doctor: {
      findUnique: vi.fn(),
      findFirst: vi.fn((...args: unknown[]) => (txMock.doctor.findUnique as (...a: unknown[]) => unknown)(...args)),
    },
    admission: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    bed: {
      findUnique: vi.fn(),
      findFirst: vi.fn((...args: unknown[]) => (txMock.bed.findUnique as (...a: unknown[]) => unknown)(...args)),
      updateMany: vi.fn(),
      update: vi.fn(),
    },
    bill: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    billItem: {
      create: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    payment: {
      create: vi.fn(),
    },
    discharge: {
      create: vi.fn(),
    },
    auditLog: { create: vi.fn() },
    appointment: {
      findFirst: vi.fn(),
      create: vi.fn(),
    },
  };

  const prismaMock = {
    ...txMock,
    $transaction: vi.fn(async (cb: (tx: typeof txMock) => Promise<unknown>) => {
      const localReleases: Array<() => void> = [];
      const prevLen = activeReleases.length;
      try {
        return await cb(txMock);
      } finally {
        localReleases.push(...activeReleases.splice(prevLen));
        for (const rel of localReleases) rel();
      }
    }),
  };

  return { lockCalls, txState, txMock, prismaMock };
});

vi.mock("@/lib/prisma", () => ({
  prisma: prismaMock,
  withTransaction: prismaMock.$transaction,
  withTenantRead: vi.fn(async (_tenant: unknown, cb: (tx: typeof txMock) => Promise<unknown>) =>
    cb(txMock)
  ),
  withTenantTransaction: vi.fn(
    async (_tenant: unknown, cb: (tx: typeof txMock) => Promise<unknown>) =>
      prismaMock.$transaction(cb)
  ),
}));

import {
  addBillItem,
  recordPayment,
  updateBillAdjustments,
} from "@/services/billing-service";
import { processDischarge } from "@/services/discharge-service";
import { createAdmission } from "@/services/ward-admission-service";
import { createAppointment } from "@/services/appointment-service";
import { normalizeCanonicalName, normalizeCanonicalPhone } from "@/services/patient-service";
import type { AuthenticatedUser } from "@/lib/rbac";

const recActor: AuthenticatedUser = {
  id: "rec_1",
  name: "Reception 1",
  email: "rec1@hims.demo",
  role: "RECEPTION",
  active: true,
  organizationId: "org_default",
  facilityId: "fac_default",
};
const recActor2: AuthenticatedUser = {
  id: "rec_2",
  name: "Reception 2",
  email: "rec2@hims.demo",
  role: "RECEPTION",
  active: true,
  organizationId: "org_default",
  facilityId: "fac_default",
};

describe("Batch B: Canonical row locking, concurrency safety, and rollback integrity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    lockCalls.length = 0;
    txState.bedStatus = "AVAILABLE";
    txState.billPaidTotal = 0;
    txState.billBalance = 10000;
    txState.billGrandTotal = 10000;
    txState.admissionStatus = "ADMITTED";
    txState.simulateDischargeFailure = false;
  });

  it("acquires row locks in canonical Bill -> Admission -> Bed order during discharge", async () => {
    txMock.admission.findUnique.mockResolvedValueOnce({
      id: "adm_1",
      bedId: "bed_1",
      admissionAt: new Date("2026-12-15T10:00:00.000Z"),
      status: "ADMITTED",
      discharge: null,
      bed: { id: "bed_1", bedNumber: "GW-101" },
      bill: {
        id: "bill_1",
        billNumber: "BILL-2026-00001",
        grandTotalPaise: 10000,
        amountPaidPaise: 10000,
        balancePaise: 0,
        items: [{ id: "bi_1" }],
      },
    });
    txMock.discharge.create.mockResolvedValueOnce({ id: "dis_1", adminOverrideUsed: false });
    txMock.admission.update.mockResolvedValueOnce({ id: "adm_1", status: "DISCHARGED" });
    txMock.bed.update.mockResolvedValueOnce({ id: "bed_1", status: "AVAILABLE" });

    const res = await processDischarge(
      {
        admissionId: "adm_1",
        diagnosis: "Recovered",
        summary: "Afebrile and stable",
        advice: "Continue fluids",
      },
      {
        id: "rec_1",
        name: "Reception",
        email: "rec@hims.demo",
        role: "RECEPTION",
        active: true,
        organizationId: "org_default",
        facilityId: "fac_default",
      }
    );

    expect(res.admission.status).toBe("DISCHARGED");
    expect(lockCalls).toHaveLength(4);
    expect(lockCalls[0]).toContain('FROM "Bill" WHERE "admissionId"');
    expect(lockCalls[1]).toContain('FROM "Admission" WHERE "id"');
    expect(lockCalls[2]).toContain('FROM "Bed" WHERE "id"');
    expect(lockCalls[3]).toContain('FROM "Patient"');
    expect(lockCalls[3]).toContain("FOR SHARE");
  });

  it("locks Bill row before mutating bill items or recording concurrent payments (no double payment)", async () => {
    txMock.bill.findUnique.mockImplementation(async () => ({
      id: "bill_1",
      billNumber: "BILL-2026-00001",
      discountPaise: 0,
      taxRateBps: 0,
      grandTotalPaise: txState.billGrandTotal,
      amountPaidPaise: txState.billPaidTotal,
      balancePaise: txState.billBalance,
      admission: { status: "ADMITTED" },
      items: [{ totalPaise: txState.billGrandTotal }],
      payments: txState.billPaidTotal > 0 ? [{ amountPaise: txState.billPaidTotal }] : [],
    }));
    txMock.payment.create.mockImplementation(async ({ data }: { data: { amountPaise: number } }) => {
      txState.billPaidTotal += data.amountPaise;
      txState.billBalance = txState.billGrandTotal - txState.billPaidTotal;
      return { id: "pay_1", amountPaise: data.amountPaise };
    });
    txMock.bill.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      id: "bill_1",
      ...data,
    }));

    const [p1, p2] = await Promise.allSettled([
      recordPayment("bill_1", { amountPaise: 10000, mode: "CASH" }, recActor),
      recordPayment("bill_1", { amountPaise: 10000, mode: "UPI", reference: "UPI-RACE-1" }, recActor),
    ]);

    const fulfilled = [p1, p2].filter((r) => r.status === "fulfilled");
    const rejected = [p1, p2].filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(txState.billPaidTotal).toBe(10000);
    expect(lockCalls.every((c) => c.includes('FROM "Bill" WHERE "id"'))).toBe(true);
  });

  it("locks Bill row before adding bill item", async () => {
    txMock.bill.findUnique.mockResolvedValue({
      id: "bill_1",
      discountPaise: 0,
      taxRateBps: 500,
      admission: { status: "ADMITTED" },
      items: [{ totalPaise: 100000 }],
      payments: [],
    });
    txMock.billItem.create.mockResolvedValueOnce({ id: "item_1" });
    txMock.bill.update.mockResolvedValueOnce({ id: "bill_1", subtotalPaise: 100000 });

    await addBillItem(
      "bill_1",
      {
        category: "LABORATORY",
        description: "CBC",
        quantity: 1,
        unitPricePaise: 50000,
      },
      recActor
    );

    expect(lockCalls[0]).toContain('FROM "Bill" WHERE "id"');
  });

  it("allows only one concurrent bed allocation via row lock + CAS update", async () => {
    prismaMock.patient.findUnique.mockResolvedValue({ id: "pat_1" });
    prismaMock.doctor.findUnique.mockResolvedValue({ id: "doc_1", active: true });
    txMock.admission.findFirst.mockResolvedValue(null);
    txMock.bed.findUnique.mockImplementation(async () => ({
      id: "bed_1",
      bedNumber: "GW-101",
      status: txState.bedStatus,
    }));
    txMock.bed.updateMany.mockImplementation(async () => {
      if (txState.bedStatus === "AVAILABLE") {
        txState.bedStatus = "OCCUPIED";
        return { count: 1 };
      }
      return { count: 0 };
    });
    txMock.admission.findUniqueOrThrow.mockResolvedValue({
      id: "adm_new",
      patient: { id: "pat_1", uhid: "HIMS-2026-00001", fullName: "Patient One" },
      attendingDoctor: { id: "doc_1", name: "Dr. Sharma", department: "General" },
      bed: { id: "bed_1", bedNumber: "GW-101", ward: { name: "General" } },
    });
    txMock.bill.create.mockResolvedValue({
      id: "bill_new",
      billNumber: "BILL-2026-00009",
      taxRateBps: 500,
      grandTotalPaise: 0,
      amountPaidPaise: 0,
      balancePaise: 0,
      paymentStatus: "NO_CHARGE",
    });

    const [a1, a2] = await Promise.allSettled([
      createAdmission(
        {
          patientId: "pat_1",
          attendingDoctorId: "doc_1",
          bedId: "bed_1",
          department: "General Medicine",
          reason: "Observation race 1",
        },
        recActor
      ),
      createAdmission(
        {
          patientId: "pat_2",
          attendingDoctorId: "doc_1",
          bedId: "bed_1",
          department: "General Medicine",
          reason: "Observation race 2",
        },
        recActor2
      ),
    ]);

    expect([a1, a2].filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect([a1, a2].filter((r) => r.status === "rejected")).toHaveLength(1);
    expect(txState.bedStatus).toBe("OCCUPIED");
  });

  it("maps concurrent DB unique slot conflict (P2002) to 409 SLOT_ALREADY_BOOKED", async () => {
    prismaMock.patient.findUnique.mockResolvedValueOnce({ id: "pat_1" });
    prismaMock.doctor.findUnique.mockResolvedValueOnce({
      id: "doc_1",
      active: true,
      department: "Cardiology",
    });
    prismaMock.appointment.findFirst.mockResolvedValueOnce(null);
    prismaMock.appointment.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
        code: "P2002",
        clientVersion: "6.19.3",
      })
    );

    await expect(
      createAppointment(
        {
          patientId: "pat_1",
          doctorId: "doc_1",
          department: "Cardiology",
          scheduledAt: new Date(Date.now() + 3600_000).toISOString(),
          reason: "Concurrent slot race",
        },
        recActor
      )
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "SLOT_ALREADY_BOOKED",
    });
  });

  it("propagates transaction failure in discharge without calling bed release", async () => {
    txMock.admission.findUnique.mockResolvedValueOnce({
      id: "adm_rollback",
      bedId: "bed_1",
      admissionAt: new Date("2026-12-15T10:00:00.000Z"),
      status: "ADMITTED",
      discharge: null,
      bed: { id: "bed_1", bedNumber: "GW-101" },
      bill: {
        id: "bill_1",
        billNumber: "BILL-2026-00001",
        grandTotalPaise: 10000,
        amountPaidPaise: 10000,
        balancePaise: 0,
        items: [{ id: "bi_1" }],
      },
    });
    txMock.discharge.create.mockResolvedValueOnce({ id: "dis_rollback" });
    txMock.admission.update.mockRejectedValueOnce(new Error("Simulated DB failure"));

    await expect(
      processDischarge(
        {
          admissionId: "adm_rollback",
          diagnosis: "Recovered",
          summary: "Rollback test",
          advice: "Rest",
        },
        {
          id: "rec_1",
          name: "Reception",
          email: "rec@hims.demo",
          role: "RECEPTION",
          active: true,
          organizationId: "org_default",
          facilityId: "fac_default",
        }
      )
    ).rejects.toThrow("Simulated DB failure");

    expect(txMock.bed.update).not.toHaveBeenCalled();
  });

  it("fails fast with 409 BED_NOT_AVAILABLE when NOWAIT lock contention (55P03) occurs", async () => {
    prismaMock.patient.findUnique.mockResolvedValueOnce({ id: "pat_1" });
    prismaMock.doctor.findUnique.mockResolvedValueOnce({ id: "doc_1", active: true });
    prismaMock.bed.findUnique.mockResolvedValueOnce({
      id: "bed_busy",
      bedNumber: "GW-101",
      status: "AVAILABLE",
    });
    txMock.$queryRaw
      .mockResolvedValueOnce([{ id: "pat_1" }])
      .mockRejectedValueOnce(
        Object.assign(new Error("could not obtain lock on row in relation \"Bed\""), {
          code: "55P03",
        })
      );

    await expect(
      createAdmission(
        {
          patientId: "pat_1",
          attendingDoctorId: "doc_1",
          bedId: "bed_busy",
          department: "General Medicine",
          reason: "NOWAIT contention test",
        },
        recActor
      )
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "BED_NOT_AVAILABLE",
    });
  });

  it("rejects discount exceeding subtotal (422) before writing intermediate invalid state to Bill", async () => {
    txMock.bill.findUnique.mockResolvedValue({
      id: "bill_adj",
      discountPaise: 0,
      taxRateBps: 500,
      admission: { status: "ADMITTED" },
      items: [{ totalPaise: 50000 }],
      payments: [],
    });

    await expect(
      updateBillAdjustments("bill_adj", { discountPaise: 100000 }, recActor)
    ).rejects.toMatchObject({
      statusCode: 422,
      code: "DISCOUNT_EXCEEDS_SUBTOTAL",
    });

    expect(txMock.bill.update).not.toHaveBeenCalled();
  });

  it("canonicalizes +91 and leading-zero Indian mobile numbers plus Unicode NFKC names consistently", () => {
    expect(normalizeCanonicalPhone("+91-95123-45678")).toBe("9512345678");
    expect(normalizeCanonicalPhone("09512345678")).toBe("9512345678");
    expect(normalizeCanonicalPhone("9512345678")).toBe("9512345678");
    expect(normalizeCanonicalPhone("＋９１-９５１２３-４５６７８")).toBe("9512345678");

    expect(normalizeCanonicalName("  \uFF21sha\u3000e\u0301  ")).toBe("asha é");
    expect(normalizeCanonicalName("ASHA \u00e9")).toBe("asha é");
    expect(normalizeCanonicalName("\uFB01ona  Rao")).toBe("fiona rao");
  });
});
