import { createHash, randomUUID } from "node:crypto";
import { withTenantRead, withTenantTransaction, type prisma as PrismaInstance } from "@/lib/prisma";
import { extractP2002TargetString } from "@/lib/prisma-factory";
import { lockBillForUpdate, lockPatientForShare } from "@/lib/db-locks";
import {
  calculateBillTotals,
  computeLineTotalPaise,
  derivePaymentCreditSummary,
} from "@/lib/money";
import { getIstYear } from "@/lib/ist";
import { formatBillNumber, nextBillSequence } from "@/lib/uhid";
import { conflict, notFound, unprocessable } from "@/lib/errors";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { assertValidTenantContext, requireTenantContext, type TenantContext } from "@/lib/tenant";
import { normalizePagination } from "@/validators/common";
import { idempotencyKeySchema } from "@/validators/billing";
import {
  Prisma,
  type BillItemCategory,
  type PaymentKind,
  type PaymentMode,
  type PaymentStatus,
} from "@/generated/prisma/client";

const FULL_BILL_INCLUDE = {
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
} satisfies Prisma.BillInclude;

export function computePaymentRequestHash(input: {
  billId: string;
  kind?: PaymentKind;
  amountPaise: number;
  mode: PaymentMode;
  reference?: string | null;
  reason?: string | null;
}): string {
  const kind: PaymentKind = input.kind ?? "PAYMENT";
  const canonical =
    kind === "PAYMENT" && !input.reason
      ? JSON.stringify([
          input.billId,
          input.amountPaise,
          input.mode,
          (input.reference ?? "").trim(),
        ])
      : JSON.stringify([
          input.billId,
          kind,
          input.amountPaise,
          input.mode,
          (input.reference ?? "").trim(),
          (input.reason ?? "").trim(),
        ]);
  return createHash("sha256").update(canonical).digest("hex");
}

async function fetchFullBill(
  client: Prisma.TransactionClient | typeof PrismaInstance,
  billId: string
) {
  const bill = await client.bill.findUnique({
    where: { id: billId },
    include: FULL_BILL_INCLUDE,
    relationLoadStrategy: "join",
  });
  if (!bill) {
    throw notFound("Bill not found");
  }
  return bill;
}

async function findIdempotentPayment(
  client: Prisma.TransactionClient | typeof PrismaInstance,
  billId: string,
  idempotencyKey: string | null
) {
  if (
    !idempotencyKey ||
    typeof (client.payment as { findUnique?: unknown }).findUnique !== "function"
  ) {
    return null;
  }
  return client.payment.findUnique({
    where: {
      billId_idempotencyKey: {
        billId,
        idempotencyKey,
      },
    },
    select: { id: true, requestHash: true },
  });
}

function assertMatchingRequestHash(
  existingRequestHash: string | null,
  expectedRequestHash: string | null
) {
  if (existingRequestHash !== expectedRequestHash) {
    throw conflict(
      "This Idempotency-Key was already used for a different payment request on this bill",
      "IDEMPOTENCY_CONFLICT"
    );
  }
}

function isTxTimeoutError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2028"
  );
}

async function recalculateBillInTx(
  tx: Prisma.TransactionClient,
  billId: string,
  overrides?: { discountPaise?: number; taxRateBps?: number }
) {
  const bill = await tx.bill.findUnique({
    where: { id: billId },
    include: {
      items: { select: { totalPaise: true } },
      payments: { select: { amountPaise: true, kind: true } },
    },
  });

  if (!bill) {
    throw notFound("Bill not found");
  }

  const computed = calculateBillTotals({
    itemTotalsPaise: bill.items.map((i) => i.totalPaise),
    discountPaise: overrides?.discountPaise ?? bill.discountPaise,
    taxRateBps: overrides?.taxRateBps ?? bill.taxRateBps,
    paymentEntries: bill.payments.map((p) => ({
      amountPaise: p.amountPaise,
      kind: p.kind ?? "PAYMENT",
    })),
    onExistingPaidExceedsGrandTotal: "REFUND_REQUIRED",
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
    include: FULL_BILL_INCLUDE,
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
  const verifiedActor = assertPermission(actor, "billing:read");
  const tenant = requireTenantContext(verifiedActor);
  const q = (params.q ?? "").trim();
  const { limit, skip } = normalizePagination(params, 100);

  return withTenantRead(tenant, (tx) =>
    tx.bill.findMany({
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
    },
    take: limit,
    skip,
    orderBy: { createdAt: "desc" },
  })
  );
}

export async function getBillById(id: string, actor: AuthenticatedUser) {
  const verifiedActor = assertPermission(actor, "billing:read");
  const tenant = requireTenantContext(verifiedActor);
  const bill = await withTenantRead(tenant, (tx) =>
    tx.bill.findUnique({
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
  })
  );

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
  input: CreateBillInput,
  tenant: TenantContext
) {
  const validTenant = assertValidTenantContext(tenant);
  const computedItems = input.items.map((item) => ({
    organizationId: validTenant.organizationId,
    facilityId: validTenant.facilityId,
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
  const seqNum = await nextBillSequence(tx, year);
  const billNumber = formatBillNumber(year, seqNum);

  try {
    return await tx.bill.create({
      data: {
        organizationId: validTenant.organizationId,
        facilityId: validTenant.facilityId,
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
      const target = extractP2002TargetString(error);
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
  const verifiedActor = assertPermission(actor, "billing:write");
  const tenant = requireTenantContext(verifiedActor);
  return withTenantTransaction(tenant, async (tx) => {
    await lockPatientForShare(tx, tenant, input.patientId);
    const patient = await tx.patient.findFirst({
      where: { id: input.patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true, mergedIntoPatientId: true },
    });
    if (!patient) {
      throw notFound("Selected patient not found");
    }
    if (patient.mergedIntoPatientId) {
      throw conflict("Cannot create bill on a merged patient record", "PATIENT_MERGED");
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

    return createBillInTx(tx, input, tenant);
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
  const verifiedActor = assertPermission(actor, "billing:write");
  const tenant = requireTenantContext(verifiedActor);
  return withTenantTransaction(tenant, async (tx) => {
    await assertBillMutable(tx, billId);

    const totalPaise = computeLineTotalPaise(item.quantity, item.unitPricePaise);
    await tx.billItem.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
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
  const tenant = requireTenantContext(verifiedActor);
  const actorUserId = verifiedActor.id;
  return withTenantTransaction(tenant, async (tx) => {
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
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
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
  const tenant = requireTenantContext(verifiedActor);
  const actorUserId = verifiedActor.id;
  return withTenantTransaction(tenant, async (tx) => {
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
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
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
  const tenant = requireTenantContext(verifiedActor);
  const actorUserId = verifiedActor.id;
  return withTenantTransaction(tenant, async (tx) => {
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
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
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

export async function recordPaymentWithStatus(
  billId: string,
  input: {
    kind?: PaymentKind;
    amountPaise: number;
    mode: PaymentMode;
    reference?: string | null;
    reason?: string | null;
    idempotencyKey?: string | null;
    paidAt?: string;
  },
  actor: AuthenticatedUser
) {
  const kind: PaymentKind = input.kind ?? "PAYMENT";
  const verifiedActor = assertPermission(
    actor,
    kind === "REFUND" ? "payments:refund" : "payments:record"
  );
  const tenant = requireTenantContext(verifiedActor);
  const actorUserId = verifiedActor.id;
  const cleanReason = kind === "REFUND" ? (input.reason?.trim() || null) : null;
  if (kind === "REFUND" && (!cleanReason || cleanReason.length < 5)) {
    throw unprocessable(
      "Refund reason must be at least 5 characters",
      "REFUND_REASON_REQUIRED"
    );
  }
  const cleanIdempotencyKey =
    input.idempotencyKey !== undefined && input.idempotencyKey !== null
      ? idempotencyKeySchema.parse(input.idempotencyKey)
      : null;
  const requestHash = cleanIdempotencyKey
    ? computePaymentRequestHash({
        billId,
        kind,
        amountPaise: input.amountPaise,
        mode: input.mode,
        reference: input.reference ?? null,
        reason: cleanReason,
      })
    : null;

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

  // Fast-path lock-free read for already-committed idempotent retries (strictly RLS-scoped)
  const preExisting = cleanIdempotencyKey
    ? await withTenantRead(tenant, async (tx) => {
        if (typeof (tx.payment as { findUnique?: unknown }).findUnique !== "function") {
          return null;
        }
        return tx.payment.findUnique({
          where: {
            billId_idempotencyKey: {
              billId,
              idempotencyKey: cleanIdempotencyKey,
            },
          },
          select: {
            id: true,
            requestHash: true,
            bill: { include: FULL_BILL_INCLUDE },
          },
          relationLoadStrategy: "join",
        });
      })
    : null;
  if (preExisting) {
    assertMatchingRequestHash(preExisting.requestHash, requestHash);
    const immutablePayment =
      preExisting.bill.payments.find((p) => p.id === preExisting.id) ?? null;
    return {
      bill: preExisting.bill,
      payment: immutablePayment,
      replaySemantics: "IMMUTABLE_PAYMENT_LIVE_BILL" as const,
      replayed: true as const,
    };
  }

  try {
    return await withTenantTransaction(tenant, async (tx) => {
      await lockBillForUpdate(tx, billId);

      // Single joined read inside lock checks idempotent replay and supplies calculation inputs
      const bill = await fetchFullBill(tx, billId);

      if (cleanIdempotencyKey) {
        const existingIdempotent = bill.payments.find(
          (p) => p.idempotencyKey === cleanIdempotencyKey
        );
        if (existingIdempotent) {
          assertMatchingRequestHash(
            existingIdempotent.requestHash ?? null,
            requestHash
          );
          return {
            replayed: true as const,
            bill,
            payment: existingIdempotent,
            replaySemantics: "IMMUTABLE_PAYMENT_LIVE_BILL" as const,
          };
        }
      }

      const existingEntries = bill.payments.map((p) => ({
        amountPaise: p.amountPaise,
        kind: (p.kind ?? "PAYMENT") as PaymentKind,
      }));
      const creditSummary = derivePaymentCreditSummary(existingEntries);

      if (kind === "REFUND") {
        if (creditSummary.refundablePaise <= 0) {
          throw conflict(
            "This bill has no net collected payments available to refund",
            "NO_REFUNDABLE_CREDIT"
          );
        }
        if (input.amountPaise > creditSummary.refundablePaise) {
          throw unprocessable(
            "Refund amount cannot exceed total net collected payments",
            "REFUND_EXCEEDS_PAID"
          );
        }
      } else {
        if (bill.grandTotalPaise <= 0 || bill.balancePaise <= 0) {
          throw conflict("This bill has no outstanding balance remaining");
        }

        if (input.amountPaise > bill.balancePaise) {
          throw unprocessable(
            "Payment amount cannot exceed the remaining outstanding balance",
            "OVERPAYMENT_NOT_ALLOWED"
          );
        }
      }

      const cleanReference = input.reference?.trim() || null;
      let createdPaymentId: string | null = null;

      if (cleanIdempotencyKey) {
        const paymentId = `c${randomUUID().replace(/-/g, "").slice(0, 24)}`;
        const inserted = await tx.$queryRaw<Array<{ id: string }>>`
          INSERT INTO "Payment" (
            "id",
            "organizationId",
            "facilityId",
            "billId",
            "kind",
            "amountPaise",
            "mode",
            "reference",
            "reason",
            "idempotencyKey",
            "requestHash",
            "paidAt",
            "recordedById",
            "createdAt"
          )
          VALUES (
            ${paymentId},
            ${tenant.organizationId},
            ${tenant.facilityId},
            ${billId},
            ${kind}::"PaymentKind",
            ${input.amountPaise}::integer,
            ${input.mode}::"PaymentMode",
            ${cleanReference}::text,
            ${cleanReason}::text,
            ${cleanIdempotencyKey}::varchar(128),
            ${requestHash}::varchar(64),
            ${paidAt}::timestamp(3),
            ${actorUserId},
            NOW()
          )
          ON CONFLICT DO NOTHING
          RETURNING "id"
        `;

        if (inserted.length === 0) {
          const racedExisting = await findIdempotentPayment(
            tx,
            billId,
            cleanIdempotencyKey
          );
          if (racedExisting) {
            assertMatchingRequestHash(racedExisting.requestHash, requestHash);
            const replayBill = await fetchFullBill(tx, billId);
            const replayPayment =
              replayBill.payments.find((p) => p.id === racedExisting.id) ?? null;
            return {
              replayed: true as const,
              bill: replayBill,
              payment: replayPayment,
              replaySemantics: "IMMUTABLE_PAYMENT_LIVE_BILL" as const,
            };
          }
          throw conflict(
            "Duplicate payment idempotency key conflict occurred",
            "IDEMPOTENCY_CONFLICT"
          );
        }
        createdPaymentId = inserted[0]?.id ?? paymentId;
      } else {
        const createdPay = await tx.payment.create({
          data: {
            organizationId: tenant.organizationId,
            facilityId: tenant.facilityId,
            billId,
            kind,
            amountPaise: input.amountPaise,
            mode: input.mode,
            reference: cleanReference,
            reason: cleanReason,
            paidAt,
            recordedById: actorUserId,
          },
          select: { id: true },
        });
        createdPaymentId = createdPay.id;
      }

      const computed = calculateBillTotals({
        itemTotalsPaise: bill.items.map((i) => i.totalPaise),
        discountPaise: bill.discountPaise,
        taxRateBps: bill.taxRateBps,
        paymentEntries: [
          ...existingEntries,
          { amountPaise: input.amountPaise, kind },
        ],
      });

      await tx.bill.update({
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
        select: { id: true },
      });

      await tx.auditLog.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId,
          action: kind === "REFUND" ? "PAYMENT_REFUNDED" : "PAYMENT_RECORDED",
          entityType: "Bill",
          entityId: billId,
          details: {
            kind,
            amountPaise: input.amountPaise,
            mode: input.mode,
            reference: cleanReference,
            ...(cleanReason ? { reason: cleanReason } : {}),
            ...(cleanIdempotencyKey ? { idempotencyKey: cleanIdempotencyKey } : {}),
          },
        },
      });

      // Read full bill inside the same TX connection to avoid post-commit pool contention bursts
      const updatedBill = await fetchFullBill(tx, billId);
      const createdPayment =
        (createdPaymentId
          ? updatedBill.payments.find((p) => p.id === createdPaymentId)
          : undefined) ?? null;
      return {
        replayed: false as const,
        bill: updatedBill,
        payment: createdPayment,
        replaySemantics: "IMMUTABLE_PAYMENT_LIVE_BILL" as const,
      };
    });
  } catch (error) {
    if (cleanIdempotencyKey && isTxTimeoutError(error)) {
      const recovered = await withTenantRead(tenant, async (tx) => {
        const committedDuringWait = await findIdempotentPayment(
          tx,
          billId,
          cleanIdempotencyKey
        );
        if (!committedDuringWait) return null;
        assertMatchingRequestHash(committedDuringWait.requestHash, requestHash);
        const recoveredBill = await fetchFullBill(tx, billId);
        const recoveredPayment =
          recoveredBill.payments.find((p) => p.id === committedDuringWait.id) ?? null;
        return {
          bill: recoveredBill,
          payment: recoveredPayment,
          replaySemantics: "IMMUTABLE_PAYMENT_LIVE_BILL" as const,
          replayed: true as const,
        };
      });
      if (recovered) {
        return recovered;
      }
    }
    throw error;
  }
}

export async function recordPayment(
  billId: string,
  input: {
    amountPaise: number;
    mode: PaymentMode;
    reference?: string | null;
    idempotencyKey?: string | null;
    paidAt?: string;
  },
  actor: AuthenticatedUser
) {
  const { bill } = await recordPaymentWithStatus(billId, input, actor);
  return bill;
}
