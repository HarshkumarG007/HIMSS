import { prisma, withTransaction } from "@/lib/prisma";
import { lockBillForUpdate } from "@/lib/db-locks";
import { calculateBillTotals, computeLineTotalPaise } from "@/lib/money";
import { getIstYear } from "@/lib/ist";
import { formatBillNumber } from "@/lib/uhid";
import { conflict, notFound, unprocessable } from "@/lib/errors";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { normalizePagination } from "@/validators/common";
import {
  Prisma,
  type BillItemCategory,
  type PaymentMode,
  type PaymentStatus,
} from "@prisma/client";

async function recalculateBillInTx(
  tx: Prisma.TransactionClient,
  billId: string,
  overrides?: { discountPaise?: number; taxRateBps?: number }
) {
  const bill = await tx.bill.findUnique({
    where: { id: billId },
    include: {
      items: { select: { totalPaise: true } },
      payments: { select: { amountPaise: true } },
    },
  });

  if (!bill) {
    throw notFound("Bill not found");
  }

  const computed = calculateBillTotals({
    itemTotalsPaise: bill.items.map((i) => i.totalPaise),
    discountPaise: overrides?.discountPaise ?? bill.discountPaise,
    taxRateBps: overrides?.taxRateBps ?? bill.taxRateBps,
    paymentAmountsPaise: bill.payments.map((p) => p.amountPaise),
  });

  return tx.bill.update({
    where: { id: billId },
    data: {
      subtotalPaise: computed.subtotalPaise,
      discountPaise: computed.discountPaise,
      taxRateBps: computed.taxRateBps,
      taxPaise: computed.taxPaise,
      grandTotalPaise: computed.grandTotalPaise,
      amountPaidPaise: computed.amountPaidPaise,
      balancePaise: computed.balancePaise,
      paymentStatus: computed.paymentStatus,
    },
    include: {
      patient: { select: { id: true, uhid: true, fullName: true, phone: true } },
      admission: {
        select: {
          id: true,
          status: true,
          admissionAt: true,
          department: true,
          bed: { select: { bedNumber: true, ward: { select: { name: true } } } },
        },
      },
      items: { orderBy: { createdAt: "asc" } },
      payments: {
        orderBy: { paidAt: "desc" },
        include: { recordedBy: { select: { id: true, name: true, role: true } } },
      },
    },
  });
}

async function assertBillMutable(tx: Prisma.TransactionClient, billId: string) {
  await lockBillForUpdate(tx, billId);

  const bill = await tx.bill.findUnique({
    where: { id: billId },
    include: { admission: { select: { status: true } } },
  });

  if (!bill) {
    throw notFound("Bill not found");
  }

  if (bill.admission?.status === "DISCHARGED") {
    throw conflict(
      "Cannot modify bill items or adjustments after the admission has been discharged",
      "BILL_LOCKED_AFTER_DISCHARGE"
    );
  }

  return bill;
}

export async function listBills(
  params: {
    paymentStatus?: PaymentStatus;
    q?: string;
    page?: number;
    limit?: number;
  },
  actor: AuthenticatedUser
) {
  assertPermission(actor, "billing:read");
  const q = (params.q ?? "").trim();
  const { limit, skip } = normalizePagination(params, 100);

  return prisma.bill.findMany({
    where: {
      ...(params.paymentStatus ? { paymentStatus: params.paymentStatus } : {}),
      ...(q
        ? {
            OR: [
              { billNumber: { contains: q, mode: "insensitive" } },
              { patient: { fullName: { contains: q, mode: "insensitive" } } },
              { patient: { uhid: { contains: q, mode: "insensitive" } } },
            ],
          }
        : {}),
    },
    include: {
      patient: { select: { id: true, uhid: true, fullName: true } },
      admission: {
        select: {
          id: true,
          status: true,
          bed: { select: { bedNumber: true } },
        },
      },
      _count: { select: { items: true, payments: true } },
    },
    take: limit,
    skip,
    orderBy: { createdAt: "desc" },
  });
}

export async function getBillById(id: string, actor: AuthenticatedUser) {
  assertPermission(actor, "billing:read");
  const bill = await prisma.bill.findUnique({
    where: { id },
    include: {
      patient: {
        select: {
          id: true,
          uhid: true,
          fullName: true,
          ageYears: true,
          gender: true,
          phone: true,
        },
      },
      admission: {
        include: {
          bed: { include: { ward: true } },
          attendingDoctor: { select: { id: true, name: true, department: true } },
          discharge: {
            select: {
              id: true,
              dischargeAt: true,
              adminOverrideUsed: true,
            },
          },
        },
      },
      items: { orderBy: { createdAt: "asc" } },
      payments: {
        orderBy: { paidAt: "desc" },
        include: { recordedBy: { select: { id: true, name: true, role: true } } },
      },
    },
  });

  if (!bill) {
    throw notFound("Bill not found");
  }

  return bill;
}

export interface CreateBillInput {
  patientId: string;
  admissionId?: string | null;
  appointmentId?: string | null;
  discountPaise?: number;
  taxRateBps?: number;
  items: Array<{
    category: BillItemCategory;
    description: string;
    quantity: number;
    unitPricePaise: number;
  }>;
}

export async function createBillInTx(
  tx: Prisma.TransactionClient,
  input: CreateBillInput
) {
  const computedItems = input.items.map((item) => ({
    category: item.category,
    description: item.description,
    quantity: item.quantity,
    unitPricePaise: item.unitPricePaise,
    totalPaise: computeLineTotalPaise(item.quantity, item.unitPricePaise),
  }));

  const totals = calculateBillTotals({
    itemTotalsPaise: computedItems.map((i) => i.totalPaise),
    discountPaise: input.discountPaise ?? 0,
    taxRateBps: input.taxRateBps ?? 0,
    paymentAmountsPaise: [],
  });

  const year = getIstYear();
  const counter = await tx.billCounter.upsert({
    where: { year },
    update: { lastNumber: { increment: 1 } },
    create: { year, lastNumber: 1 },
  });

  const billNumber = formatBillNumber(year, counter.lastNumber);

  try {
    return await tx.bill.create({
      data: {
        billNumber,
        patientId: input.patientId,
        admissionId: input.admissionId ?? null,
        appointmentId: input.appointmentId ?? null,
        subtotalPaise: totals.subtotalPaise,
        discountPaise: totals.discountPaise,
        taxRateBps: totals.taxRateBps,
        taxPaise: totals.taxPaise,
        grandTotalPaise: totals.grandTotalPaise,
        amountPaidPaise: totals.amountPaidPaise,
        balancePaise: totals.balancePaise,
        paymentStatus: totals.paymentStatus,
        items: { create: computedItems },
      },
      include: {
        patient: { select: { id: true, uhid: true, fullName: true } },
        items: true,
        payments: true,
      },
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const target = String(error.meta?.target ?? "");
      if (target.includes("admissionId")) {
        throw conflict(
          "A bill already exists for this IPD admission",
          "DUPLICATE_ADMISSION_BILL"
        );
      }
      if (target.includes("appointmentId")) {
        throw conflict(
          "A bill already exists for this appointment",
          "DUPLICATE_APPOINTMENT_BILL"
        );
      }
      throw conflict("Duplicate bill reference conflict", "DUPLICATE_BILL");
    }
    throw error;
  }
}

export async function createBill(
  input: CreateBillInput,
  actor: AuthenticatedUser
) {
  assertPermission(actor, "billing:write");
  return withTransaction(async (tx) => {
    const patient = await tx.patient.findUnique({
      where: { id: input.patientId },
      select: { id: true },
    });
    if (!patient) {
      throw notFound("Selected patient not found");
    }

    if (input.admissionId) {
      const admission = await tx.admission.findUnique({
        where: { id: input.admissionId },
        include: { bill: { select: { id: true } } },
      });
      if (!admission) {
        throw notFound("Selected admission not found");
      }
      if (admission.patientId !== input.patientId) {
        throw unprocessable("Admission does not belong to the selected patient");
      }
      if (admission.bill) {
        throw conflict(
          "A bill already exists for this IPD admission",
          "DUPLICATE_ADMISSION_BILL"
        );
      }
    }

    if (input.appointmentId) {
      const appointment = await tx.appointment.findUnique({
        where: { id: input.appointmentId },
        include: { bill: { select: { id: true } } },
      });
      if (!appointment) {
        throw notFound("Selected appointment not found");
      }
      if (appointment.patientId !== input.patientId) {
        throw unprocessable("Appointment does not belong to the selected patient");
      }
      if (appointment.bill) {
        throw conflict(
          "A bill already exists for this appointment",
          "DUPLICATE_APPOINTMENT_BILL"
        );
      }
    }

    return createBillInTx(tx, input);
  });
}

export async function addBillItem(
  billId: string,
  item: {
    category: BillItemCategory;
    description: string;
    quantity: number;
    unitPricePaise: number;
  },
  actor: AuthenticatedUser
) {
  assertPermission(actor, "billing:write");
  return withTransaction(async (tx) => {
    await assertBillMutable(tx, billId);

    const totalPaise = computeLineTotalPaise(item.quantity, item.unitPricePaise);
    await tx.billItem.create({
      data: {
        billId,
        category: item.category,
        description: item.description,
        quantity: item.quantity,
        unitPricePaise: item.unitPricePaise,
        totalPaise,
      },
    });

    return recalculateBillInTx(tx, billId);
  });
}

export async function updateBillItem(
  billId: string,
  itemId: string,
  patch: Partial<{
    category: BillItemCategory;
    description: string;
    quantity: number;
    unitPricePaise: number;
  }>,
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "billing:write");
  const actorUserId = verifiedActor.id;
  return withTransaction(async (tx) => {
    await assertBillMutable(tx, billId);

    const existing = await tx.billItem.findFirst({
      where: { id: itemId, billId },
    });
    if (!existing) {
      throw notFound("Bill item not found");
    }

    const quantity = patch.quantity ?? existing.quantity;
    const unitPricePaise = patch.unitPricePaise ?? existing.unitPricePaise;
    const totalPaise = computeLineTotalPaise(quantity, unitPricePaise);

    await tx.billItem.update({
      where: { id: itemId },
      data: {
        ...(patch.category !== undefined ? { category: patch.category } : {}),
        ...(patch.description !== undefined
          ? { description: patch.description }
          : {}),
        quantity,
        unitPricePaise,
        totalPaise,
      },
    });

    if (actorUserId) {
      await tx.auditLog.create({
        data: {
          actorUserId,
          action: "BILL_ITEM_UPDATED",
          entityType: "Bill",
          entityId: billId,
          details: {
            itemId,
            previousTotalPaise: existing.totalPaise,
            newTotalPaise: totalPaise,
          },
        },
      });
    }

    return recalculateBillInTx(tx, billId);
  });
}

export async function deleteBillItem(
  billId: string,
  itemId: string,
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "billing:write");
  const actorUserId = verifiedActor.id;
  return withTransaction(async (tx) => {
    await assertBillMutable(tx, billId);

    const existing = await tx.billItem.findFirst({
      where: { id: itemId, billId },
      select: { id: true, description: true, totalPaise: true },
    });
    if (!existing) {
      throw notFound("Bill item not found");
    }

    await tx.billItem.delete({ where: { id: itemId } });

    if (actorUserId) {
      await tx.auditLog.create({
        data: {
          actorUserId,
          action: "BILL_ITEM_DELETED",
          entityType: "Bill",
          entityId: billId,
          details: {
            itemId,
            description: existing.description,
            totalPaise: existing.totalPaise,
          },
        },
      });
    }

    return recalculateBillInTx(tx, billId);
  });
}

export async function updateBillAdjustments(
  billId: string,
  patch: { discountPaise?: number; taxRateBps?: number },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "billing:write");
  const actorUserId = verifiedActor.id;
  return withTransaction(async (tx) => {
    const previous = await assertBillMutable(tx, billId);

    const updatedBill = await recalculateBillInTx(tx, billId, {
      ...(patch.discountPaise !== undefined
        ? { discountPaise: patch.discountPaise }
        : {}),
      ...(patch.taxRateBps !== undefined
        ? { taxRateBps: patch.taxRateBps }
        : {}),
    });

    if (actorUserId) {
      await tx.auditLog.create({
        data: {
          actorUserId,
          action: "BILL_ADJUSTMENTS_UPDATED",
          entityType: "Bill",
          entityId: billId,
          details: {
            previousDiscountPaise: previous.discountPaise,
            newDiscountPaise: updatedBill.discountPaise,
            previousTaxRateBps: previous.taxRateBps,
            newTaxRateBps: updatedBill.taxRateBps,
          },
        },
      });
    }

    return updatedBill;
  });
}

export async function recordPayment(
  billId: string,
  input: {
    amountPaise: number;
    mode: PaymentMode;
    reference?: string | null;
    paidAt?: string;
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "payments:record");
  const actorUserId = verifiedActor.id;
  const paidAt = input.paidAt ? new Date(input.paidAt) : new Date();
  if (Number.isNaN(paidAt.getTime())) {
    throw unprocessable("Invalid payment timestamp");
  }
  if (paidAt.getTime() > Date.now() + 5 * 60 * 1000) {
    throw unprocessable(
      "Payment date and time cannot be in the future",
      "FUTURE_PAYMENT_DATE"
    );
  }

  return withTransaction(async (tx) => {
    await lockBillForUpdate(tx, billId);

    const bill = await tx.bill.findUnique({
      where: { id: billId },
      select: { id: true, balancePaise: true, grandTotalPaise: true },
    });

    if (!bill) {
      throw notFound("Bill not found");
    }

    if (bill.grandTotalPaise <= 0 || bill.balancePaise <= 0) {
      throw conflict("This bill has no outstanding balance remaining");
    }

    if (input.amountPaise > bill.balancePaise) {
      throw unprocessable(
        "Payment amount cannot exceed the remaining outstanding balance",
        "OVERPAYMENT_NOT_ALLOWED"
      );
    }

    await tx.payment.create({
      data: {
        billId,
        amountPaise: input.amountPaise,
        mode: input.mode,
        reference: input.reference ?? null,
        paidAt,
        recordedById: actorUserId,
      },
    });

    await tx.auditLog.create({
      data: {
        actorUserId,
        action: "PAYMENT_RECORDED",
        entityType: "Bill",
        entityId: billId,
        details: {
          amountPaise: input.amountPaise,
          mode: input.mode,
          reference: input.reference ?? null,
        },
      },
    });

    return recalculateBillInTx(tx, billId);
  });
}
