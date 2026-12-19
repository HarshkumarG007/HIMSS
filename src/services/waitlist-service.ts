import { randomUUID } from "node:crypto";
import { Prisma, type VisitType, type WaitlistStatus } from "@/generated/prisma/client";
import { prisma, withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { lockSlotInstanceForUpdate } from "@/lib/db-locks";
import { conflict, notFound } from "@/lib/errors";
import { getNotificationProvider } from "@/lib/notification-provider";
import { generateOpaqueTokenAndHash } from "@/lib/queue-policy";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext, type TenantContext } from "@/lib/tenant";
import { issueTokenForSlot } from "./queue-service";

export const WAITLIST_MAX_EXPIRE_ATTEMPTS = 5;
const WAITLIST_RETRY_BASE_MS = 30_000;
const WAITLIST_RETRY_MAX_MS = 15 * 60_000;

export function computeWaitlistBackoffMs(attempts: number): number {
  const exp = Math.max(0, Math.min(attempts - 1, 10));
  return Math.min(WAITLIST_RETRY_BASE_MS * 2 ** exp, WAITLIST_RETRY_MAX_MS);
}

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
    const deliveryKey = `wl-offer-${offered.entry.id}-${offered.entry.offerExpiresAt?.getTime() ?? Date.now()}`;
    await dispatchIdempotentWaitlistNotification(tenant, {
      waitlistEntryId: offered.entry.id,
      facilityCode: offered.entry.facility.code,
      idempotencyKey: deliveryKey,
      channel: "IN_APP",
    });
  }
  return offered;
}

/**
 * Claim-first idempotent notification dispatch (Phase 17.1 Safeguard):
 *  - Atomically inserts a `PENDING` row keyed by `(facilityId, idempotencyKey)` via
 *    `ON CONFLICT DO NOTHING` BEFORE calling the external notification provider.
 *  - Only the single winning worker calls `provider.enqueue(...)` (passing the same
 *    idempotency key upstream for end-to-end provider deduplication).
 *  - Transitions explicitly via compare-and-set (`WHERE status = 'PENDING'`) so
 *    concurrent workers never double-send or corrupt terminal states.
 *  - Strictly decoupled from offer commit & expiry: delivery failure NEVER rolls back
 *    a waitlist offer or blocks slot capacity release.
 */
export async function dispatchIdempotentWaitlistNotification(
  tenant: TenantContext,
  input: {
    waitlistEntryId: string;
    facilityCode: string;
    idempotencyKey: string;
    channel?: "SMS" | "WHATSAPP" | "IN_APP";
  }
): Promise<{
  claimed: boolean;
  status: "PENDING" | "DEMO_NOOP" | "SENT" | "FAILED" | "DEAD_LETTER" | "SKIPPED_DUPLICATE";
  deliveryId: string | null;
}> {
  const provider = getNotificationProvider();
  const channel = input.channel ?? "IN_APP";
  const newId = `nd_${randomUUID().replace(/-/g, "").slice(0, 22)}`;

  const claimedRows = await withTenantTransaction(tenant, (tx) =>
    tx.$queryRaw<Array<{ id: string }>>`
      INSERT INTO "NotificationDelivery" (
        "id", "organizationId", "facilityId", "waitlistEntryId",
        "channel", "template", "recipientMasked", "provider",
        "status", "attempts", "maxAttempts", "idempotencyKey", "updatedAt"
      )
      VALUES (
        ${newId}, ${tenant.organizationId}, ${tenant.facilityId}, ${input.waitlistEntryId},
        ${channel}, 'WAITLIST_OFFER', 'waitlist', ${provider.name},
        'PENDING', 1, 5, ${input.idempotencyKey}, now()
      )
      ON CONFLICT ("facilityId", "idempotencyKey") DO NOTHING
      RETURNING "id"
    `
  ).catch(() => [] as Array<{ id: string }>);

  if (claimedRows.length === 0) {
    return { claimed: false, status: "SKIPPED_DUPLICATE", deliveryId: null };
  }
  const deliveryId = claimedRows[0].id;

  let nextStatus: "DEMO_NOOP" | "SENT" | "FAILED" = "FAILED";
  let lastError: string | null = null;
  try {
    const res = await provider.enqueue({
      channel,
      recipientMasked: "waitlist",
      template: "BOOKING_CONFIRMED",
      tokenDisplay: "OFFER",
      facilityCode: input.facilityCode,
      idempotencyKey: input.idempotencyKey,
    });
    nextStatus = res.isDemoStub ? "DEMO_NOOP" : res.queued ? "SENT" : "FAILED";
    if (nextStatus === "FAILED") {
      lastError = "Notification provider did not accept message";
    }
  } catch (err) {
    nextStatus = "FAILED";
    lastError = err instanceof Error ? err.message.slice(0, 300) : "Notification enqueue error";
  }

  await withTenantTransaction(tenant, (tx) =>
    tx.notificationDelivery.updateMany({
      where: {
        id: deliveryId,
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        status: "PENDING",
      },
      data: {
        status: nextStatus,
        sentAt: nextStatus === "SENT" ? new Date() : null,
        nextRetryAt:
          nextStatus === "FAILED"
            ? new Date(Date.now() + computeWaitlistBackoffMs(1))
            : null,
        lastError,
      },
    })
  ).catch(() => undefined);

  return { claimed: true, status: nextStatus, deliveryId };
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
        nextRetryAt: null,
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

export interface WaitlistExpirySweepResult {
  expiredCount: number;
  failedCount: number;
  deadLetteredCount: number;
  skippedLocked: number;
}

/**
 * Idempotent per-facility expiry sweep (Phase 17.1 P0.4):
 *  - Uses `FOR UPDATE SKIP LOCKED` so concurrent cron runs never collide.
 *  - Completely decoupled from SMS/notification delivery status.
 *  - Records exponential backoff (`nextRetryAt`) and dead-letters entries at 5 attempts.
 */
export async function runWaitlistExpirySweep(
  tenant: TenantContext,
  actorUserId: string | null,
  batchSize = 50
): Promise<WaitlistExpirySweepResult> {
  const now = new Date();
  const safeLimit = Math.max(1, Math.min(200, Math.floor(batchSize)));

  const candidateIds = await withTenantRead(tenant, (tx) =>
    tx.waitlistEntry.findMany({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        status: "OFFERED",
        offerExpiresAt: { lte: now },
        deadLetteredAt: null,
        OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }],
      },
      orderBy: { offerExpiresAt: "asc" },
      take: safeLimit,
      select: { id: true },
    })
  );

  let expiredCount = 0;
  let failedCount = 0;
  let deadLetteredCount = 0;
  let skippedLocked = 0;

  for (const { id } of candidateIds) {
    try {
      const outcome = await withTenantTransaction(tenant, async (tx) => {
        const locked = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id"
          FROM "WaitlistEntry"
          WHERE "id" = ${id}
            AND "organizationId" = ${tenant.organizationId}
            AND "facilityId" = ${tenant.facilityId}
            AND "status" = 'OFFERED'
            AND "offerExpiresAt" <= ${now}
            AND "deadLetteredAt" IS NULL
          FOR UPDATE SKIP LOCKED
        `;
        if (locked.length === 0) return "SKIPPED" as const;

        await tx.waitlistEntry.update({
          where: { id },
          data: {
            status: "EXPIRED",
            offeredSlotId: null,
            offerTokenHash: null,
            nextRetryAt: null,
            lastExpireError: null,
          },
        });
        await tx.auditLog.create({
          data: {
            organizationId: tenant.organizationId,
            facilityId: tenant.facilityId,
            actorUserId,
            action: "WAITLIST_OFFER_EXPIRED",
            entityType: "WaitlistEntry",
            entityId: id,
            details: { source: actorUserId ? "STAFF_SWEEP" : "SCHEDULED_CRON" },
          },
        });
        return "EXPIRED" as const;
      });
      if (outcome === "EXPIRED") expiredCount += 1;
      else skippedLocked += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message.slice(0, 300) : "Unknown expiry error";
      const dlq = await withTenantTransaction(tenant, async (tx) => {
        const row = await tx.waitlistEntry.findFirst({
          where: { id, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
          select: { expireAttempts: true },
        });
        const nextAttempts = (row?.expireAttempts ?? 0) + 1;
        const isDead = nextAttempts >= WAITLIST_MAX_EXPIRE_ATTEMPTS;
        await tx.waitlistEntry.update({
          where: { id },
          data: {
            expireAttempts: nextAttempts,
            lastExpireError: msg,
            nextRetryAt: isDead ? null : new Date(Date.now() + computeWaitlistBackoffMs(nextAttempts)),
            deadLetteredAt: isDead ? new Date() : null,
          },
        });
        if (isDead) {
          await tx.auditLog.create({
            data: {
              organizationId: tenant.organizationId,
              facilityId: tenant.facilityId,
              actorUserId,
              action: "WAITLIST_EXPIRE_DEAD_LETTER",
              entityType: "WaitlistEntry",
              entityId: id,
              details: { attempts: nextAttempts, lastError: msg },
            },
          });
        }
        return isDead;
      }).catch(() => false);
      failedCount += 1;
      if (dlq) deadLetteredCount += 1;
    }
  }

  if (expiredCount > 0) {
    await withTenantTransaction(tenant, async (tx) => {
      await tx.auditLog.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId,
          action: "WAITLIST_OFFERS_EXPIRED_BATCH",
          entityType: "Facility",
          entityId: tenant.facilityId,
          details: { expiredCount, failedCount, deadLetteredCount, skippedLocked },
        },
      });
    });
  }

  return { expiredCount, failedCount, deadLetteredCount, skippedLocked };
}

export async function expireStaleWaitlistOffers(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "waitlist:manage");
  const tenant = requireTenantContext(verified);
  return runWaitlistExpirySweep(tenant, verified.id);
}

export async function runScheduledWaitlistExpiryAllFacilities() {
  const contexts = await prisma.$queryRaw<
    Array<{ organization_id: string; facility_id: string }>
  >`SELECT organization_id, facility_id FROM public.list_active_facility_contexts()`;

  let totalExpired = 0;
  let totalFailed = 0;
  let totalDeadLettered = 0;
  let totalSkippedLocked = 0;

  for (const ctx of contexts) {
    const res = await runWaitlistExpirySweep(
      { organizationId: ctx.organization_id, facilityId: ctx.facility_id },
      null
    );
    totalExpired += res.expiredCount;
    totalFailed += res.failedCount;
    totalDeadLettered += res.deadLetteredCount;
    totalSkippedLocked += res.skippedLocked;
  }

  return {
    facilitiesScanned: contexts.length,
    expiredCount: totalExpired,
    failedCount: totalFailed,
    deadLetteredCount: totalDeadLettered,
    skippedLocked: totalSkippedLocked,
  };
}

export async function getWaitlistAutomationHealth(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "waitlist:manage");
  const tenant = requireTenantContext(verified);
  const now = new Date();

  return withTenantRead(tenant, async (tx) => {
    const overdueUnprocessedOffers = await tx.waitlistEntry.count({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        status: "OFFERED",
        offerExpiresAt: { lte: now },
        deadLetteredAt: null,
      },
    });
    const retryScheduledOffers = await tx.waitlistEntry.count({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        status: "OFFERED",
        deadLetteredAt: null,
        nextRetryAt: { not: null },
      },
    });
    const deadLetteredOffers = await tx.waitlistEntry.count({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        deadLetteredAt: { not: null },
      },
    });
    const oldest = await tx.waitlistEntry.findFirst({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        status: "OFFERED",
        offerExpiresAt: { lte: now },
        deadLetteredAt: null,
      },
      orderBy: { offerExpiresAt: "asc" },
      select: { offerExpiresAt: true },
    });

    const grouped = await tx.notificationDelivery.groupBy({
      by: ["status"],
      where: { organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      _count: { _all: true },
    });
    const notificationCounts = {
      PENDING: 0,
      SENT: 0,
      FAILED: 0,
      DEAD_LETTER: 0,
      DEMO_NOOP: 0,
    };
    for (const row of grouped) {
      notificationCounts[row.status] = row._count._all;
    }

    return {
      overdueUnprocessedOffers,
      retryScheduledOffers,
      deadLetteredOffers,
      oldestOverdueAt: oldest?.offerExpiresAt?.toISOString() ?? null,
      notificationCounts,
    };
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
      data: { status: "CANCELLED", offeredSlotId: null, offerTokenHash: null, nextRetryAt: null },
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
