import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import {
  lockAdmissionForUpdate,
  lockBedForUpdate,
  lockBillByAdmissionForUpdate,
  lockPatientForShare,
} from "@/lib/db-locks";
import {
  badRequest,
  conflict,
  forbidden,
  notFound,
  unprocessable,
} from "@/lib/errors";
import { formatPaiseToInr } from "@/lib/money";
import { assertPermission, hasPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import { normalizePagination } from "@/validators/common";

export async function listDischarges(
  params:
    | {
        q?: string;
        page?: number;
        limit?: number;
      }
    | undefined,
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "discharge:process");
  const tenant = requireTenantContext(verifiedActor);
  const q = (params?.q ?? "").trim();
  const { limit, skip } = normalizePagination(params, 100);

  return withTenantRead(tenant, (tx) =>
    tx.discharge.findMany({
    where: q
      ? {
          OR: [
            {
              admission: {
                patient: { fullName: { contains: q, mode: "insensitive" } },
              },
            },
            {
              admission: {
                patient: { uhid: { contains: q, mode: "insensitive" } },
              },
            },
            { diagnosis: { contains: q, mode: "insensitive" } },
          ],
        }
      : {},
    include: {
      dischargedBy: { select: { id: true, name: true, role: true } },
      overrideBy: { select: { id: true, name: true, role: true } },
      admission: {
        include: {
          patient: { select: { id: true, uhid: true, fullName: true, phone: true } },
          attendingDoctor: { select: { id: true, name: true, department: true } },
          bed: { include: { ward: { select: { name: true } } } },
          bill: {
            select: {
              id: true,
              billNumber: true,
              grandTotalPaise: true,
              amountPaidPaise: true,
              balancePaise: true,
              paymentStatus: true,
            },
          },
        },
      },
    },
    take: limit,
    skip,
    orderBy: { dischargeAt: "desc" },
  })
  );
}

export async function processDischarge(
  input: {
    admissionId: string;
    dischargeAt?: string;
    diagnosis: string;
    summary: string;
    advice: string;
    followUp?: string | null;
    allowPendingDuesOverride?: boolean;
    overrideReason?: string | null;
  },
  actor: AuthenticatedUser
) {
  const verifiedActor = assertPermission(actor, "discharge:process");
  const tenant = requireTenantContext(verifiedActor);
  const dischargeAt = input.dischargeAt ? new Date(input.dischargeAt) : new Date();
  if (Number.isNaN(dischargeAt.getTime())) {
    throw unprocessable("Invalid discharge date/time");
  }
  if (dischargeAt.getTime() > Date.now() + 5 * 60 * 1000) {
    throw unprocessable(
      "Discharge date and time cannot be in the future",
      "FUTURE_DISCHARGE_DATE"
    );
  }

  return withTenantTransaction(tenant, async (tx) => {
    // Enforce canonical row lock order: Bill -> Admission -> Bed
    await lockBillByAdmissionForUpdate(tx, input.admissionId);
    await lockAdmissionForUpdate(tx, input.admissionId);

    const admission = await tx.admission.findUnique({
      where: { id: input.admissionId },
      include: {
        bed: true,
        bill: {
          include: {
            items: { select: { id: true }, take: 1 },
          },
        },
        discharge: { select: { id: true } },
      },
    });

    if (!admission) {
      throw notFound("Admission record not found");
    }

    if (admission.status === "DISCHARGED" || admission.discharge) {
      throw conflict("This admission has already been discharged", "ALREADY_DISCHARGED");
    }

    if (
      admission.admissionAt &&
      dischargeAt.getTime() < new Date(admission.admissionAt).getTime()
    ) {
      throw unprocessable(
        "Discharge date and time cannot precede admission date and time",
        "DISCHARGE_BEFORE_ADMISSION"
      );
    }

    const bill = admission.bill;
    const hasNoBillItems = Boolean(
      bill && bill.items.length === 0 && bill.grandTotalPaise === 0
    );
    const hasUnpaidBalance =
      !bill || bill.balancePaise > 0 || bill.amountPaidPaise < bill.grandTotalPaise;
    const dischargeBlocked = !bill || hasNoBillItems || hasUnpaidBalance;

    let adminOverrideUsed = false;
    let cleanOverrideReason: string | null = null;

    if (dischargeBlocked) {
      if (!input.allowPendingDuesOverride) {
        if (!bill) {
          throw conflict(
            "Discharge blocked: no final bill has been created for this admission. Generate and settle the bill first, or request an Admin override.",
            "OUTSTANDING_DUES_BLOCKED"
          );
        }
        if (hasNoBillItems) {
          throw conflict(
            `Discharge blocked: ${bill.billNumber} has no itemized charges recorded. Record at least one bill item or request an Admin override before discharge.`,
            "NO_BILL_ITEMS"
          );
        }
        throw conflict(
          `Discharge blocked: outstanding balance of ${formatPaiseToInr(bill.balancePaise)} remains on ${bill.billNumber}. Settle all dues before discharge.`,
          "OUTSTANDING_DUES_BLOCKED"
        );
      }

      if (!hasPermission(verifiedActor.role, "discharge:override_dues")) {
        throw forbidden(
          "Only an authorized Admin can override pending dues at discharge"
        );
      }

      cleanOverrideReason = (input.overrideReason ?? "").trim();
      if (cleanOverrideReason.length < 10) {
        throw badRequest(
          "An override reason of at least 10 characters is required for Admin dues override",
          { overrideReason: ["Provide a clear reason (at least 10 characters)"] }
        );
      }

      adminOverrideUsed = true;
    }

    await lockBedForUpdate(tx, admission.bedId);
    // Serialize against concurrent unmerge/merge checks on Patient (E-M12).
    await lockPatientForShare(tx, tenant, admission.patientId);

    const discharge = await tx.discharge.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        admissionId: admission.id,
        dischargedById: verifiedActor.id,
        dischargeAt,
        diagnosis: input.diagnosis,
        summary: input.summary,
        advice: input.advice,
        followUp: input.followUp ?? null,
        finalStatus: "DISCHARGED",
        adminOverrideUsed,
        overrideReason: cleanOverrideReason,
        overrideById: adminOverrideUsed ? verifiedActor.id : null,
      },
    });

    const updatedAdmission = await tx.admission.update({
      where: { id: admission.id },
      data: { status: "DISCHARGED" },
    });

    const releasedBed = await tx.bed.update({
      where: { id: admission.bedId },
      data: { status: "AVAILABLE" },
    });

    if (adminOverrideUsed) {
      await tx.auditLog.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId: verifiedActor.id,
          action: "DISCHARGE_DUES_OVERRIDE",
          entityType: "Discharge",
          entityId: discharge.id,
          details: {
            admissionId: admission.id,
            billId: bill?.id ?? null,
            billNumber: bill?.billNumber ?? null,
            outstandingPaise: bill?.balancePaise ?? null,
            noBillItemsOverride: hasNoBillItems,
            overrideReason: cleanOverrideReason,
          },
        },
      });
    }

    return {
      discharge,
      admission: updatedAdmission,
      bed: releasedBed,
      bill,
    };
  });
}
