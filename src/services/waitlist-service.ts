import { Prisma, type VisitType, type WaitlistStatus } from "@/generated/prisma/client";
import { withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { lockSlotInstanceForUpdate } from "@/lib/db-locks";
import { conflict, notFound } from "@/lib/errors";
import { getNotificationProvider } from "@/lib/notification-provider";
import { generateOpaqueTokenAndHash } from "@/lib/queue-policy";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import { issueTokenForSlot } from "./queue-service";

export async function listWaitlistEntries(
  params: { status?: WaitlistStatus; date?: string },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "waitlist:manage");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, (tx) =>
    tx.waitlistEntry.findMany({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        ...(params.status ? { status: params.status } : {}),
        ...(params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date) ? { preferredDateLocal: params.date } : {}),
      },
      orderBy: [{ status: "asc" }, { visitType: "desc" }, { createdAt: "asc" }],
      take: 100,
      include: {
        department: { select: { id: true, code: true, name: true } },
        doctor: { select: { id: true, name: true } },
        patient: { select: { id: true, uhid: true, fullName: true } },
        offeredSlot: { select: { id: true, serviceDateLocal: true, startAt: true, endAt: true } },
      },
    })
  );
}

export async function createWaitlistEntry(
  input: {
    departmentId: string;
    doctorId?: string | null;
    patientId: string;
    visitType: VisitType;
    preferredDateLocal: string;
    idempotencyKey?: string;
  },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "waitlist:manage");
  const tenant = requireTenantContext(verified);

  try {
    return await withTenantTransaction(tenant, async (tx) => {
      if (input.idempotencyKey) {
        const existing = await tx.waitlistEntry.findUnique({
          where: {
            facilityId_idempotencyKey: {
              facilityId: tenant.facilityId,
              idempotencyKey: input.idempotencyKey,
            },
          },
        });
        if (existing) return existing;
      }

      const dep = await tx.department.findFirst({ where: { id: input.departmentId, organizationId: tenant.organizationId, facilityId: tenant.facilityId }, select: { id: true } });
      if (!dep) throw notFound("Department not found in active facility");
      if (input.doctorId) {
        const doc = await tx.doctor.findFirst({ where: { id: input.doctorId, organizationId: tenant.organizationId, facilityId: tenant.facilityId }, select: { id: true } });
        if (!doc) throw notFound("Doctor not found in active facility");
      }
      const pat = await tx.patient.findFirst({
        where: { id: input.patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
        select: { id: true, mergedIntoPatientId: true },
      });
      if (!pat) throw notFound("Patient not found in active facility");
      if (pat.mergedIntoPatientId) {
        throw conflict("Cannot waitlist a merged patient record", "PATIENT_MERGED");
      }

      const entry = await tx.waitlistEntry.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          departmentId: input.departmentId,
          doctorId: input.doctorId ?? null,
          patientId: input.patientId,
          visitType: input.visitType,
          preferredDateLocal: input.preferredDateLocal,
          status: "ACTIVE",
          idempotencyKey: input.idempotencyKey ?? null,
          createdById: verified.id,
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId: verified.id,
          action: "WAITLIST_ENTRY_CREATED",
          entityType: "WaitlistEntry",
          entityId: entry.id,
          details: { patientId: entry.patientId, departmentId: entry.departmentId, visitType: entry.visitType },
        },
      });
      return entry;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw conflict("Duplicate waitlist entry idempotency key", "DUPLICATE_WAITLIST_ENTRY");
    }
    throw error;
  }
}

export async function offerWaitlistVacancy(
  slotId: string,
  ttlMinutes: number,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "waitlist:manage");
  const tenant = requireTenantContext(verified);

  const offered = await withTenantTransaction(tenant, async (tx) => {
    await lockSlotInstanceForUpdate(tx, slotId);
    const slot = await tx.slotInstance.findFirst({ where: { id: slotId, organizationId: tenant.organizationId, facilityId: tenant.facilityId } });
    if (!slot) throw notFound("Slot not found");
    if (slot.status !== "OPEN") {
      throw conflict("Cannot offer vacancy for a non-OPEN slot", "SLOT_NOT_OPEN");
    }
    const used = slot.onsiteBooked + slot.followupBooked + slot.remoteBooked + slot.sharedBooked;
    if (used >= slot.effectiveCapacity) {
      throw conflict("Slot has no remaining vacancy to offer", "SLOT_FULL");
    }

    // Prioritize FOLLOW_UP over NEW, then FIFO by createdAt
    const candidates = await tx.waitlistEntry.findMany({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        status: "ACTIVE",
        departmentId: slot.departmentId,
        preferredDateLocal: slot.serviceDateLocal,
        OR: [{ doctorId: null }, { doctorId: slot.doctorId }],
      },
      orderBy: [{ visitType: "desc" }, { createdAt: "asc" }],
      take: 1,
    });
    const winner = candidates[0];
    if (!winner) return null;

    await tx.$queryRaw`SELECT "id" FROM "WaitlistEntry" WHERE "id" = ${winner.id} AND "organizationId" = ${tenant.organizationId} AND "facilityId" = ${tenant.facilityId} FOR UPDATE`;
    const { rawToken, tokenHash } = generateOpaqueTokenAndHash(24);
    const expiresAt = new Date(Date.now() + ttlMinutes * 60_000);

    const updated = await tx.waitlistEntry.update({
      where: { id: winner.id },
      data: {
        status: "OFFERED",
        offeredSlotId: slot.id,
        offerTokenHash: tokenHash,
        offerExpiresAt: expiresAt,
      },
      include: {
        facility: { select: { code: true } },
      },
    });

    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "WAITLIST_OFFERED",
        entityType: "WaitlistEntry",
        entityId: winner.id,
        details: { slotId: slot.id, expiresAt: expiresAt.toISOString(), visitType: winner.visitType },
      },
    });

    return { entry: updated, offerCodeOnce: rawToken };
  });

  if (offered) {
    void getNotificationProvider().enqueue({
      channel: "IN_APP",
      recipientMasked: "waitlist",
      template: "BOOKING_CONFIRMED",
      tokenDisplay: "OFFER",
      facilityCode: offered.entry.facility.code,
    });
  }
  return offered;
}

/**
 * Atomic first-accept waitlist acceptance:
 *  - Verifies OFFERED status and non-expiry under WaitlistEntry row lock.
 *  - Invokes the canonical `issueTokenForSlot` engine (which locks SlotInstance -> QueueSession -> Appointment -> QueueToken)
 *    so concurrent waitlist offers can NEVER oversell the last remaining seat!
 */
export async function acceptWaitlistOffer(
  entryId: string,
  idempotencyKey: string | undefined,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "waitlist:manage");
  const tenant = requireTenantContext(verified);

  // First check & lock status cleanly
  const prep = await withTenantTransaction(tenant, async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "WaitlistEntry" WHERE "id" = ${entryId} AND "organizationId" = ${tenant.organizationId} AND "facilityId" = ${tenant.facilityId} FOR UPDATE`;
    const entry = await tx.waitlistEntry.findFirst({ where: { id: entryId, organizationId: tenant.organizationId, facilityId: tenant.facilityId } });
    if (!entry) throw notFound("Waitlist entry not found");
    if (entry.status === "ACCEPTED" && entry.acceptedAppointmentId) {
      return { alreadyAccepted: true as const, entry };
    }
    if (entry.status !== "OFFERED" || !entry.offeredSlotId || !entry.offerExpiresAt) {
      throw conflict(`Waitlist entry is ${entry.status}, not OFFERED`, "WAITLIST_NOT_OFFERED");
    }
    if (entry.offerExpiresAt.getTime() <= Date.now()) {
      await tx.waitlistEntry.update({
        where: { id: entry.id },
        data: { status: "EXPIRED", offeredSlotId: null, offerTokenHash: null },
      });
      await tx.auditLog.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId: verified.id,
          action: "WAITLIST_OFFER_EXPIRED",
          entityType: "WaitlistEntry",
          entityId: entry.id,
          details: { slotId: entry.offeredSlotId },
        },
      });
      return { expired: true as const };
    }
    return { ready: true as const, entry };
  });

  if ("expired" in prep) {
    throw conflict("Waitlist offer has expired", "WAITLIST_OFFER_EXPIRED");
  }
  if ("alreadyAccepted" in prep) {
    return { replayed: true, entry: prep.entry, token: null };
  }

  // Delegate atomically to the canonical token engine (prevents oversell under concurrent accepts!)
  const issued = await issueTokenForSlot(
    {
      slotId: prep.entry.offeredSlotId!,
      patientId: prep.entry.patientId,
      visitType: prep.entry.visitType,
      channel: "RECEPTION",
      reason: "Waitlist offer accepted",
      autoCheckIn: false,
      idempotencyKey: idempotencyKey ?? `wl-accept-${prep.entry.id}`,
    },
    { kind: "STAFF", actor: verified }
  );

  const finalized = await withTenantTransaction(tenant, async (tx) => {
    const transitioned = await tx.waitlistEntry.updateMany({
      where: { id: prep.entry.id, status: "OFFERED" },
      data: {
        status: "ACCEPTED",
        acceptedAppointmentId: issued.appointment.id,
      },
    });
    const updated = await tx.waitlistEntry.findUnique({ where: { id: prep.entry.id } });
    if (!updated) throw notFound("Waitlist entry not found");
    if (transitioned.count === 1) {
      await tx.auditLog.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId: verified.id,
          action: "WAITLIST_ACCEPTED",
          entityType: "WaitlistEntry",
          entityId: updated.id,
          details: {
            slotId: prep.entry.offeredSlotId,
            appointmentId: issued.appointment.id,
            tokenDisplay: issued.token.tokenDisplay,
          },
        },
      });
    }
    return updated;
  });

  return {
    replayed: issued.replayed,
    entry: finalized,
    token: {
      id: issued.token.id,
      tokenDisplay: issued.token.tokenDisplay,
      status: issued.token.status,
      accessCodeOnce: issued.accessCodeOnce,
    },
  };
}

export async function expireStaleWaitlistOffers(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "waitlist:manage");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    const now = new Date();
    const res = await tx.waitlistEntry.updateMany({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        status: "OFFERED",
        offerExpiresAt: { lte: now },
      },
      data: {
        status: "EXPIRED",
        offeredSlotId: null,
        offerTokenHash: null,
      },
    });
    if (res.count > 0) {
      await tx.auditLog.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId: verified.id,
          action: "WAITLIST_OFFERS_EXPIRED_BATCH",
          entityType: "Facility",
          entityId: tenant.facilityId,
          details: { expiredCount: res.count },
        },
      });
    }
    return { expiredCount: res.count };
  });
}

export async function cancelWaitlistEntry(entryId: string, actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "waitlist:manage");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    const entry = await tx.waitlistEntry.findFirst({ where: { id: entryId, organizationId: tenant.organizationId, facilityId: tenant.facilityId } });
    if (!entry) throw notFound("Waitlist entry not found");
    if (entry.status === "ACCEPTED" || entry.status === "CANCELLED") {
      throw conflict(`Waitlist entry already finalized as ${entry.status}`, "WAITLIST_ALREADY_FINALIZED");
    }
    const updated = await tx.waitlistEntry.update({
      where: { id: entryId },
      data: { status: "CANCELLED", offeredSlotId: null, offerTokenHash: null },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "WAITLIST_CANCELLED",
        entityType: "WaitlistEntry",
        entityId: entryId,
        details: { fromStatus: entry.status },
      },
    });
    return updated;
  });
}
