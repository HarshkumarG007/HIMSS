import { randomUUID, timingSafeEqual } from "node:crypto";
import { Prisma, type VisitType, type WaitlistStatus } from "@/generated/prisma/client";
import { prisma, withTenantRead, withTenantTransaction } from "@/lib/prisma";
import { lockPatientForShare, lockSlotInstanceForUpdate } from "@/lib/db-locks";
import { AppError, conflict, notFound } from "@/lib/errors";
import {
  getNotificationProvider,
  type NotificationChannel,
  type NotificationTemplate,
} from "@/lib/notification-provider";
import { hashPhoneHmac, maskPhoneNumber } from "@/lib/otp-crypto";
import { normalizeCanonicalPhone } from "@/lib/patient-identity";
import { generateOpaqueTokenAndHash, hashOpaqueToken } from "@/lib/queue-policy";
import { enqueueWithConsent } from "@/services/notification-consent-service";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext, type TenantContext } from "@/lib/tenant";
import { issueTokenForSlotInTx, sweepStaleCalledTokens, withRetryableQueueTx } from "./queue-service";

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
      await lockPatientForShare(tx, tenant, input.patientId);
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
    const slot = await tx.slotInstance.findFirst({
      where: { id: slotId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      include: { doctor: { select: { active: true } } },
    });
    if (!slot) throw notFound("Slot not found");
    if (!slot.doctor.active) {
      throw conflict("Cannot offer vacancy for an inactive doctor", "DOCTOR_INACTIVE");
    }
    if (slot.status !== "OPEN") {
      throw conflict("Cannot offer vacancy for a non-OPEN slot", "SLOT_NOT_OPEN");
    }
    const [{ db_now: now }] = await tx.$queryRaw<Array<{ db_now: Date }>>`
      SELECT CURRENT_TIMESTAMP AS db_now
    `;
    const used = slot.onsiteBooked + slot.followupBooked + slot.remoteBooked + slot.sharedBooked;
    const activeOffers = await tx.waitlistEntry.count({
      where: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        offeredSlotId: slot.id,
        status: "OFFERED",
        offerExpiresAt: { gt: now },
      },
    });
    if (used + activeOffers >= slot.effectiveCapacity) {
      throw conflict("Slot has no remaining vacancy to offer", "SLOT_FULL");
    }

    // Atomically claim highest-priority ACTIVE candidate (FOLLOW_UP before NEW, FIFO) with SKIP LOCKED.
    // Serialize per (org, fac, patient, dept, preferredDateLocal) via advisory xact lock and re-check
    // under the lock to prevent READ COMMITTED cross-slot double-offering.
    const skippedIds: string[] = [];
    let winner: { id: string; visitType: VisitType; patientId: string } | null = null;
    for (let attempt = 0; attempt < 20; attempt++) {
      const excludeClause =
        skippedIds.length > 0
          ? Prisma.sql`AND NOT (w."id" = ANY(${skippedIds}::text[]))`
          : Prisma.empty;
      const lockedWinners = await tx.$queryRaw<
        Array<{ id: string; visitType: VisitType; patientId: string }>
      >`
        SELECT w."id", w."visitType"::text AS "visitType", w."patientId"
        FROM "WaitlistEntry" w
        JOIN "Patient" p ON p."id" = w."patientId"
          AND p."organizationId" = w."organizationId"
          AND p."facilityId" = w."facilityId"
          AND p."mergedIntoPatientId" IS NULL
        WHERE w."organizationId" = ${tenant.organizationId}
          AND w."facilityId" = ${tenant.facilityId}
          AND w."status" = 'ACTIVE'
          AND w."departmentId" = ${slot.departmentId}
          AND w."preferredDateLocal" = ${slot.serviceDateLocal}
          AND (w."doctorId" IS NULL OR w."doctorId" = ${slot.doctorId})
          ${excludeClause}
          AND NOT EXISTS (
            SELECT 1 FROM "WaitlistEntry" w2
            WHERE w2."organizationId" = w."organizationId"
              AND w2."facilityId" = w."facilityId"
              AND w2."patientId" = w."patientId"
              AND w2."departmentId" = w."departmentId"
              AND w2."preferredDateLocal" = w."preferredDateLocal"
              AND w2."status" = 'OFFERED'
              AND w2."offerExpiresAt" > (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
          )
        ORDER BY w."visitType" DESC, w."createdAt" ASC
        LIMIT 1
        FOR UPDATE OF w SKIP LOCKED
      `;
      const candidate = lockedWinners[0];
      if (!candidate) break;

      const offerLockKey = `waitlist_offer:${tenant.organizationId}:${tenant.facilityId}:${candidate.patientId}:${slot.departmentId}:${slot.serviceDateLocal}`;
      await tx.$queryRaw`
        SELECT 1 AS locked
        FROM (SELECT pg_advisory_xact_lock(hashtextextended(${offerLockKey}, 0))) AS _advisory_lock
      `;

      const existingOffer = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT w2."id"
        FROM "WaitlistEntry" w2
        WHERE w2."organizationId" = ${tenant.organizationId}
          AND w2."facilityId" = ${tenant.facilityId}
          AND w2."patientId" = ${candidate.patientId}
          AND w2."departmentId" = ${slot.departmentId}
          AND w2."preferredDateLocal" = ${slot.serviceDateLocal}
          AND w2."status" = 'OFFERED'
          AND w2."offerExpiresAt" > (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
        LIMIT 1
      `;
      if (existingOffer.length > 0) {
        skippedIds.push(candidate.id);
        continue;
      }
      winner = candidate;
      break;
    }
    if (!winner) return null;

    await lockPatientForShare(tx, tenant, winner.patientId);
    const winnerPat = await tx.patient.findFirst({
      where: { id: winner.patientId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { mergedIntoPatientId: true, phone: true },
    });
    if (!winnerPat || winnerPat.mergedIntoPatientId) {
      throw conflict("Waitlist candidate patient record was merged concurrently", "PATIENT_MERGED");
    }

    const { rawToken, tokenHash } = generateOpaqueTokenAndHash(24);
    const expiresAt = new Date(now.getTime() + ttlMinutes * 60_000);
    const cas = await tx.waitlistEntry.updateMany({
      where: {
        id: winner.id,
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        status: "ACTIVE",
      },
      data: {
        status: "OFFERED",
        offeredSlotId: slot.id,
        offerTokenHash: tokenHash,
        offerExpiresAt: expiresAt,
      },
    });
    if (cas.count !== 1) return null;

    const updated = await tx.waitlistEntry.findFirstOrThrow({
      where: { id: winner.id, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      include: { facility: { select: { code: true } } },
    });

    // E-H07: Choose consented external channel (SMS -> WHATSAPP -> IN_APP fallback) without storing raw phone.
    const winnerCanonicalPhone = normalizeCanonicalPhone(winnerPat.phone);
    const winnerPhoneHash = winnerCanonicalPhone ? hashPhoneHmac(winnerCanonicalPhone) : null;
    const consents = winnerPhoneHash
      ? await tx.notificationConsent.findMany({
          where: {
            organizationId: tenant.organizationId,
            facilityId: tenant.facilityId,
            phoneHash: winnerPhoneHash,
            channel: { in: ["SMS", "WHATSAPP"] },
            optedIn: true,
          },
          select: { channel: true },
        })
      : [];
    const optedSet = new Set(consents.map((c) => c.channel));
    const chosenChannel: NotificationChannel = optedSet.has("SMS")
      ? "SMS"
      : optedSet.has("WHATSAPP")
        ? "WHATSAPP"
        : "IN_APP";
    const recipientMasked =
      chosenChannel === "IN_APP" ? "in-app" : maskPhoneNumber(winnerCanonicalPhone);

    // Transactional outbox row: guarantees a worker crash right after commit NEVER loses the offer notification.
    const deliveryKey = `wl-offer-${updated.id}-${expiresAt.getTime()}`;
    await tx.notificationDelivery.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        waitlistEntryId: updated.id,
        channel: chosenChannel,
        template: "WAITLIST_OFFER",
        recipientMasked,
        provider: getNotificationProvider().name,
        status: "PENDING",
        attempts: 0,
        maxAttempts: 5,
        nextRetryAt: now,
        idempotencyKey: deliveryKey,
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

    return { entry: updated, offerCodeOnce: rawToken, deliveryKey };
  });

  if (offered) {
    // Immediate best-effort claim attempt; decoupled from offer commit & expiry.
    // On transient failure or crash, `recoverAndRetryNotifications` retries with backoff -> DEAD_LETTER.
    await recoverAndRetryNotifications(tenant, 10, offered.deliveryKey).catch(() => undefined);
  }
  return offered ? { entry: offered.entry, offerCodeOnce: offered.offerCodeOnce } : null;
}

/**
 * Recovers stale `PENDING` notification claims (crash safety) and retries due `FAILED`
 * deliveries with exponential backoff, transitioning to `DEAD_LETTER` at `maxAttempts`.
 * Uses `FOR UPDATE SKIP LOCKED` + atomic attempt increment before invoking the provider.
 */
export async function recoverAndRetryNotifications(
  tenant: TenantContext,
  batchSize = 50,
  onlyIdempotencyKey?: string,
  deadlineAt?: number
): Promise<{ processed: number; sent: number; demoNoop: number; failed: number; deadLettered: number }> {
  const provider = getNotificationProvider();
  const safeLimit = Math.max(1, Math.min(200, Math.floor(batchSize)));
  const staleCutoff = new Date(Date.now() - 5 * 60_000);
  const now = new Date();

  let processed = 0;
  let sent = 0;
  let demoNoop = 0;
  let failed = 0;
  let deadLettered = 0;

  // E-H12a: Dead-letter stale PENDING rows that have already exhausted maxAttempts (eliminates infinite retry).
  if (!onlyIdempotencyKey) {
    await withTenantTransaction(tenant, (tx) =>
      tx.$executeRaw`
        UPDATE "NotificationDelivery"
        SET "status" = 'DEAD_LETTER',
            "deadLetteredAt" = ${now},
            "lastError" = COALESCE("lastError", 'Exceeded maximum delivery attempts after worker crash'),
            "updatedAt" = ${now}
        WHERE "organizationId" = ${tenant.organizationId}
          AND "facilityId" = ${tenant.facilityId}
          AND "status" = 'PENDING'
          AND "updatedAt" <= ${staleCutoff}
          AND "attempts" >= "maxAttempts"
      `
    );
  }

  for (let i = 0; i < safeLimit; i++) {
    if (deadlineAt !== undefined && Date.now() >= deadlineAt) break;
    const claimed = await withTenantTransaction(tenant, async (tx) => {
      const rows = onlyIdempotencyKey
        ? await tx.$queryRaw<
            Array<{
              id: string;
              attempts: number;
              maxAttempts: number;
              channel: string;
              recipientMasked: string;
              template: string;
              idempotencyKey: string | null;
              waitlistEntryId: string | null;
              facilityCode: string;
            }>
          >`
            SELECT nd."id", nd."attempts", nd."maxAttempts", nd."channel", nd."recipientMasked",
                   nd."template", nd."idempotencyKey", nd."waitlistEntryId", f."code" AS "facilityCode"
            FROM "NotificationDelivery" nd
            JOIN "Facility" f ON f."id" = nd."facilityId"
              AND f."organizationId" = nd."organizationId"
            WHERE nd."organizationId" = ${tenant.organizationId}
              AND nd."facilityId" = ${tenant.facilityId}
              AND nd."idempotencyKey" = ${onlyIdempotencyKey}
              AND nd."status" = 'PENDING'
              AND nd."attempts" = 0
            LIMIT 1
            FOR UPDATE OF nd SKIP LOCKED
          `
        : await tx.$queryRaw<
            Array<{
              id: string;
              attempts: number;
              maxAttempts: number;
              channel: string;
              recipientMasked: string;
              template: string;
              idempotencyKey: string | null;
              waitlistEntryId: string | null;
              facilityCode: string;
            }>
          >`
            SELECT nd."id", nd."attempts", nd."maxAttempts", nd."channel", nd."recipientMasked",
                   nd."template", nd."idempotencyKey", nd."waitlistEntryId", f."code" AS "facilityCode"
            FROM "NotificationDelivery" nd
            JOIN "Facility" f ON f."id" = nd."facilityId"
              AND f."organizationId" = nd."organizationId"
            WHERE nd."organizationId" = ${tenant.organizationId}
              AND nd."facilityId" = ${tenant.facilityId}
              AND (
                (nd."status" = 'PENDING' AND (
                  (nd."attempts" = 0 AND (nd."nextRetryAt" IS NULL OR nd."nextRetryAt" <= ${now}))
                  OR (nd."updatedAt" <= ${staleCutoff} AND nd."attempts" < nd."maxAttempts")
                ))
                OR (nd."status" = 'FAILED' AND nd."attempts" < nd."maxAttempts" AND (nd."nextRetryAt" IS NULL OR nd."nextRetryAt" <= ${now}))
              )
            ORDER BY nd."createdAt" ASC
            LIMIT 1
            FOR UPDATE OF nd SKIP LOCKED
          `;
      const row = rows[0];
      if (!row) return null;

      const nextAttempts = row.attempts + 1;
      await tx.notificationDelivery.update({
        where: { id: row.id },
        data: {
          status: "PENDING",
          attempts: nextAttempts,
          provider: provider.name,
          updatedAt: new Date(),
        },
      });
      return { ...row, nextAttempts };
    });

    if (!claimed) break;
    processed += 1;

    const channel: NotificationChannel =
      claimed.channel === "SMS" || claimed.channel === "WHATSAPP" ? claimed.channel : "IN_APP";
    const template: NotificationTemplate =
      claimed.template === "BOOKING_CONFIRMED" ||
      claimed.template === "TOKEN_CALLED" ||
      claimed.template === "BOOKING_CANCELLED" ||
      claimed.template === "WAITLIST_OFFER"
        ? claimed.template
        : "WAITLIST_OFFER";

    // Resolve recipientPhone & display label strictly in memory (never stored plaintext in NotificationDelivery).
    let recipientPhone: string | undefined;
    let tokenDisplay = template === "WAITLIST_OFFER" ? "OFFER" : "TOKEN";
    if (channel === "SMS" || channel === "WHATSAPP") {
      const resolved = await withTenantRead(tenant, async (tx) => {
        if (claimed.waitlistEntryId) {
          const wl = await tx.waitlistEntry.findFirst({
            where: {
              id: claimed.waitlistEntryId,
              organizationId: tenant.organizationId,
              facilityId: tenant.facilityId,
            },
            select: {
              preferredDateLocal: true,
              patient: { select: { phone: true } },
              department: { select: { code: true } },
            },
          });
          if (!wl) return null;
          return {
            phone: wl.patient.phone,
            tokenDisplay: `WL-${wl.department.code}-${wl.preferredDateLocal}`,
          };
        }
        const match = claimed.idempotencyKey?.match(/^booking-confirm-(?:sms|wa)-(.+)$/);
        if (match) {
          const qt = await tx.queueToken.findFirst({
            where: {
              id: match[1],
              organizationId: tenant.organizationId,
              facilityId: tenant.facilityId,
            },
            select: {
              tokenDisplay: true,
              patient: { select: { phone: true } },
            },
          });
          if (!qt) return null;
          return { phone: qt.patient.phone, tokenDisplay: qt.tokenDisplay };
        }
        return null;
      });
      if (resolved) {
        recipientPhone = normalizeCanonicalPhone(resolved.phone);
        tokenDisplay = resolved.tokenDisplay;
      }
    }

    const attemptKey = claimed.idempotencyKey
      ? claimed.nextAttempts > 1
        ? `${claimed.idempotencyKey}-att-${claimed.nextAttempts}`
        : claimed.idempotencyKey
      : undefined;

    let status: "SENT" | "DEMO_NOOP" | "FAILED" | "DEAD_LETTER" = "FAILED";
    let lastError: string | null = null;
    let externalMessageId: string | null = null;
    let dltTemplateId: string | null = null;
    try {
      const res = await enqueueWithConsent(tenant, provider, {
        channel,
        recipientMasked: claimed.recipientMasked,
        recipientPhone,
        template,
        tokenDisplay,
        facilityCode: claimed.facilityCode,
        idempotencyKey: attemptKey,
      });
      externalMessageId = res.externalMessageId ?? null;
      dltTemplateId = res.dltTemplateId ?? null;
      if (res.providerStatus === "CONSENT_REQUIRED") {
        lastError = res.error ?? "No active recipient consent at dispatch time";
        status = "DEAD_LETTER";
      } else if (res.isDemoStub) {
        status = "DEMO_NOOP";
        demoNoop += 1;
      } else if (res.queued) {
        status = "SENT";
        sent += 1;
      } else {
        lastError = res.error ?? "Notification provider rejected delivery";
        status = claimed.nextAttempts >= claimed.maxAttempts ? "DEAD_LETTER" : "FAILED";
      }
    } catch (err) {
      const errCode =
        err && typeof err === "object" && "code" in err && typeof err.code === "string" && /^[A-Z0-9_.-]{1,40}$/i.test(err.code)
          ? err.code
          : undefined;
      const errName = err instanceof Error ? err.name : "Error";
      lastError = errCode ? `DISPATCH_${errName}:${errCode}` : `DISPATCH_${errName}`;
      status = claimed.nextAttempts >= claimed.maxAttempts ? "DEAD_LETTER" : "FAILED";
    }
    if (status === "FAILED") failed += 1;
    if (status === "DEAD_LETTER") deadLettered += 1;

    await withTenantTransaction(tenant, (tx) =>
      tx.notificationDelivery.updateMany({
        where: {
          id: claimed.id,
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          status: "PENDING",
          attempts: claimed.nextAttempts,
        },
        data: {
          status,
          sentAt: status === "SENT" ? new Date() : null,
          deadLetteredAt: status === "DEAD_LETTER" ? new Date() : null,
          nextRetryAt:
            status === "FAILED"
              ? new Date(Date.now() + computeWaitlistBackoffMs(claimed.nextAttempts))
              : null,
          externalMessageId,
          dltTemplateId,
          lastError,
        },
      })
    );
    if (onlyIdempotencyKey) break;
  }

  return { processed, sent, demoNoop, failed, deadLettered };
}

/**
 * Reconciles external SMS/WhatsApp provider delivery status for sent rows that have
 * an `externalMessageId` and no `reconciledAt` yet (crash/webhook-gap recovery).
 */
export async function reconcileExternalNotificationDeliveries(
  tenant: TenantContext,
  batchSize = 50,
  maxDurationMs = 20_000,
  deadlineAt?: number
): Promise<{ checked: number; confirmed: number; failed: number }> {
  const provider = getNotificationProvider();
  if (!provider.reconcileStatus) {
    return { checked: 0, confirmed: 0, failed: 0 };
  }
  const safeLimit = Math.max(1, Math.min(200, Math.floor(batchSize)));
  const ownDeadline = Date.now() + Math.max(1_000, maxDurationMs);
  const deadline = deadlineAt !== undefined ? Math.min(ownDeadline, deadlineAt) : ownDeadline;
  const pollCooldownCutoff = new Date(Date.now() - 30_000);

  let checked = 0;
  let confirmed = 0;
  let failed = 0;
  for (let i = 0; i < safeLimit; i++) {
    if (Date.now() >= deadline) break;

    // E-H12a: Claim one SENT row at a time with SKIP LOCKED and bump updatedAt lease to prevent overlapping double-polls.
    const row = await withTenantTransaction(tenant, async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{
          id: string;
          channel: string;
          externalMessageId: string | null;
          attempts: number;
          maxAttempts: number;
        }>
      >`
        SELECT nd."id", nd."channel", nd."externalMessageId", nd."attempts", nd."maxAttempts"
        FROM "NotificationDelivery" nd
        WHERE nd."organizationId" = ${tenant.organizationId}
          AND nd."facilityId" = ${tenant.facilityId}
          AND nd."status" = 'SENT'
          AND nd."externalMessageId" IS NOT NULL
          AND nd."reconciledAt" IS NULL
          AND nd."updatedAt" <= ${pollCooldownCutoff}
        ORDER BY nd."sentAt" ASC
        LIMIT 1
        FOR UPDATE OF nd SKIP LOCKED
      `;
      const found = rows[0];
      if (!found) return null;
      await tx.notificationDelivery.update({
        where: { id: found.id },
        data: { updatedAt: new Date() },
      });
      return found;
    });
    if (!row || !row.externalMessageId) break;

    checked += 1;
    const channel: NotificationChannel =
      row.channel === "SMS" || row.channel === "WHATSAPP" ? row.channel : "IN_APP";
    const res = await provider
      .reconcileStatus(row.externalMessageId, channel)
      .catch(() => null);
    if (!res || res.status === "PENDING") continue;

    const now = new Date();
    if (res.status === "DELIVERED" || res.status === "SENT") {
      confirmed += 1;
      await withTenantTransaction(tenant, (tx) =>
        tx.notificationDelivery.updateMany({
          where: {
            id: row.id,
            organizationId: tenant.organizationId,
            facilityId: tenant.facilityId,
            status: "SENT",
          },
          data: { reconciledAt: now, lastError: null },
        })
      );
    } else if (res.status === "FAILED") {
      failed += 1;
      const isDead = row.attempts >= row.maxAttempts;
      await withTenantTransaction(tenant, (tx) =>
        tx.notificationDelivery.updateMany({
          where: {
            id: row.id,
            organizationId: tenant.organizationId,
            facilityId: tenant.facilityId,
            status: "SENT",
          },
          data: {
            status: isDead ? "DEAD_LETTER" : "FAILED",
            sentAt: null,
            deadLetteredAt: isDead ? now : null,
            // E-H12a: Clear reconciledAt + externalMessageId on retryable FAILED so re-dispatch reconciles cleanly.
            reconciledAt: isDead ? now : null,
            externalMessageId: isDead ? row.externalMessageId : null,
            nextRetryAt: isDead
              ? null
              : new Date(now.getTime() + computeWaitlistBackoffMs(Math.max(1, row.attempts))),
            lastError: res.lastError ?? "External provider reported failure",
          },
        })
      );
    }
  }
  return { checked, confirmed, failed };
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
  if (channel === "SMS" || channel === "WHATSAPP") {
    throw new Error(
      "External notification channels must use the transactional outbox + enqueueWithConsent"
    );
  }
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
  );

  if (claimedRows.length === 0) {
    return { claimed: false, status: "SKIPPED_DUPLICATE", deliveryId: null };
  }
  const deliveryId = claimedRows[0].id;

  let nextStatus: "DEMO_NOOP" | "SENT" | "FAILED" = "FAILED";
  let lastError: string | null = null;
  let externalMessageId: string | null = null;
  let dltTemplateId: string | null = null;
  try {
    const res = await provider.enqueue({
      channel,
      recipientMasked: "waitlist",
      template: "WAITLIST_OFFER",
      tokenDisplay: "OFFER",
      facilityCode: input.facilityCode,
      idempotencyKey: input.idempotencyKey,
    });
    externalMessageId = res.externalMessageId ?? null;
    dltTemplateId = res.dltTemplateId ?? null;
    nextStatus = res.isDemoStub ? "DEMO_NOOP" : res.queued ? "SENT" : "FAILED";
    if (nextStatus === "FAILED") {
      lastError = res.error ?? "Notification provider did not accept message";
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
        externalMessageId,
        dltTemplateId,
        lastError,
      },
    })
  ).catch(() => undefined);

  return { claimed: true, status: nextStatus, deliveryId };
}

/**
 * Atomic single-transaction waitlist acceptance (Phase 17.3-A):
 *  - Executes SlotInstance lock -> WaitlistEntry lock -> QueueSession lock ->
 *    Appointment + QueueToken issuance -> WaitlistEntry ACCEPTED -> AuditLog
 *    inside ONE PostgreSQL transaction (zero orphan appointments/tokens on fault).
 *  - Expired offers commit EXPIRED + WAITLIST_OFFER_EXPIRED cleanly before throwing 409.
 */
export async function acceptWaitlistOffer(
  entryId: string,
  idempotencyKey: string | undefined,
  actor: AuthenticatedUser,
  offerCode?: string
) {
  const verified = assertPermission(actor, "waitlist:manage");
  const tenant = requireTenantContext(verified);

  // Unlocked peek to discover candidate SlotInstance so canonical lock order holds:
  // SlotInstance -> WaitlistEntry -> QueueSession -> Appointment/QueueToken
  const peek = await withTenantRead(tenant, (rtx) =>
    rtx.waitlistEntry.findFirst({
      where: {
        id: entryId,
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
      },
      select: {
        id: true,
        status: true,
        offeredSlotId: true,
        offerExpiresAt: true,
        acceptedAppointmentId: true,
      },
    })
  );
  if (!peek) throw notFound("Waitlist entry not found");
  if (peek.status === "ACCEPTED" && peek.acceptedAppointmentId) {
    const entry = await withTenantRead(tenant, (rtx) =>
      rtx.waitlistEntry.findFirstOrThrow({
        where: { id: entryId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      })
    );
    return { replayed: true, entry, token: null };
  }
  if (peek.status !== "OFFERED" || !peek.offeredSlotId || !peek.offerExpiresAt) {
    throw conflict(`Waitlist entry is ${peek.status}, not OFFERED`, "WAITLIST_NOT_OFFERED");
  }

  let candidateSlotId = peek.offeredSlotId;
  for (let slotAttempt = 0; slotAttempt < 2; slotAttempt++) {
    let outcome;
    try {
      outcome = await withRetryableQueueTx(() =>
        withTenantTransaction(tenant, async (tx) => {
          // Canonical Lock Order #1: SlotInstance (tenant-scoped)
          await tx.$queryRaw`
            SELECT "id" FROM "SlotInstance"
            WHERE "id" = ${candidateSlotId}
              AND "organizationId" = ${tenant.organizationId}
              AND "facilityId" = ${tenant.facilityId}
            FOR UPDATE
          `;

          // Canonical Lock Order #2: WaitlistEntry
          await tx.$queryRaw`
            SELECT "id" FROM "WaitlistEntry"
            WHERE "id" = ${entryId}
              AND "organizationId" = ${tenant.organizationId}
              AND "facilityId" = ${tenant.facilityId}
            FOR UPDATE
          `;

          const entry = await tx.waitlistEntry.findFirst({
            where: {
              id: entryId,
              organizationId: tenant.organizationId,
              facilityId: tenant.facilityId,
            },
          });
          if (!entry) throw notFound("Waitlist entry not found");
          if (entry.status === "ACCEPTED" && entry.acceptedAppointmentId) {
            return { kind: "ALREADY_ACCEPTED" as const, entry };
          }
          if (entry.status !== "OFFERED" || !entry.offeredSlotId || !entry.offerExpiresAt) {
            throw conflict(`Waitlist entry is ${entry.status}, not OFFERED`, "WAITLIST_NOT_OFFERED");
          }
          if (entry.offeredSlotId !== candidateSlotId) {
            return { kind: "SLOT_CHANGED" as const, nextSlotId: entry.offeredSlotId };
          }

          const [{ db_now: dbNow }] = await tx.$queryRaw<Array<{ db_now: Date }>>`
            SELECT CURRENT_TIMESTAMP AS db_now
          `;
          if (entry.offerExpiresAt.getTime() <= dbNow.getTime()) {
            const expiredSlotId = entry.offeredSlotId;
            await tx.waitlistEntry.update({
              where: { id: entry.id },
              data: { status: "EXPIRED", offeredSlotId: null, offerTokenHash: null, nextRetryAt: null },
            });
            await tx.auditLog.create({
              data: {
                organizationId: tenant.organizationId,
                facilityId: tenant.facilityId,
                actorUserId: verified.id,
                action: "WAITLIST_OFFER_EXPIRED",
                entityType: "WaitlistEntry",
                entityId: entry.id,
                details: { slotId: expiredSlotId },
              },
            });
            return { kind: "EXPIRED" as const };
          }

          // E3-B (#16): Verify opaque offerCode when provided (timing-safe SHA-256 digest match).
          // Reception/Admin desk acceptance without offerCode remains allowed but explicitly audited.
          // Reject explicit empty/whitespace offerCode instead of silently treating it as omitted.
          const trimmedOfferCode = offerCode?.trim();
          if (offerCode !== undefined) {
            if (!trimmedOfferCode || !entry.offerTokenHash) {
              throw new AppError(403, "INVALID_OFFER_TOKEN", "Waitlist offer token is no longer valid");
            }
            const providedBuf = Buffer.from(hashOpaqueToken(trimmedOfferCode), "hex");
            const storedBuf = Buffer.from(entry.offerTokenHash, "hex");
            if (
              providedBuf.length !== storedBuf.length ||
              !timingSafeEqual(providedBuf, storedBuf)
            ) {
              throw new AppError(403, "INVALID_OFFER_TOKEN", "Invalid waitlist offer verification code");
            }
          }

          // Canonical Lock Order #3+: QueueSession -> Appointment & QueueToken (same tx!)
          const issued = await issueTokenForSlotInTx(
            tx,
            {
              slotId: entry.offeredSlotId,
              patientId: entry.patientId,
              visitType: entry.visitType,
              channel: "RECEPTION",
              reason: "Waitlist offer accepted",
              autoCheckIn: false,
              idempotencyKey: idempotencyKey ?? `wl-accept-${entry.id}`,
            },
            {
              organizationId: tenant.organizationId,
              facilityId: tenant.facilityId,
              effectiveChannel: "RECEPTION",
              staffUserId: verified.id,
              kioskDeviceId: null,
              guestRefHash: null,
              autoCheckIn: false,
              verifiedWaitlistOfferAcceptance: true,
            }
          );

          const transitioned = await tx.waitlistEntry.updateMany({
            where: {
              id: entry.id,
              organizationId: tenant.organizationId,
              facilityId: tenant.facilityId,
              status: "OFFERED",
            },
            data: {
              status: "ACCEPTED",
              acceptedAppointmentId: issued.appointment.id,
              offerTokenHash: null,
              nextRetryAt: null,
            },
          });
          if (transitioned.count !== 1) {
            throw conflict("Waitlist entry state changed concurrently", "WAITLIST_NOT_OFFERED");
          }

          const updated = await tx.waitlistEntry.findFirstOrThrow({
            where: {
              id: entry.id,
              organizationId: tenant.organizationId,
              facilityId: tenant.facilityId,
            },
          });
          await tx.auditLog.create({
            data: {
              organizationId: tenant.organizationId,
              facilityId: tenant.facilityId,
              actorUserId: verified.id,
              action: "WAITLIST_ACCEPTED",
              entityType: "WaitlistEntry",
              entityId: updated.id,
              details: {
                slotId: entry.offeredSlotId,
                appointmentId: issued.appointment.id,
                tokenDisplay: issued.token.tokenDisplay,
                acceptedWithoutOfferCode: !trimmedOfferCode,
              },
            },
          });

          return {
            kind: "ACCEPTED" as const,
            replayed: issued.replayed,
            entry: updated,
            token: {
              id: issued.token.id,
              tokenDisplay: issued.token.tokenDisplay,
              status: issued.token.status,
              accessCodeOnce: issued.accessCodeOnce,
            },
          };
        })
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002" &&
        (JSON.stringify(error.meta ?? "") + " " + error.message).includes("Waitlist_acceptedApptId_key")
      ) {
        throw conflict(
          "This idempotency key is already linked to another accepted waitlist entry",
          "WAITLIST_ALREADY_LINKED"
        );
      }
      throw error;
    }

    if (outcome.kind === "SLOT_CHANGED") {
      candidateSlotId = outcome.nextSlotId;
      continue;
    }
    if (outcome.kind === "EXPIRED") {
      throw conflict("Waitlist offer has expired", "WAITLIST_OFFER_EXPIRED");
    }
    if (outcome.kind === "ALREADY_ACCEPTED") {
      return { replayed: true, entry: outcome.entry, token: null };
    }
    return {
      replayed: outcome.replayed,
      entry: outcome.entry,
      token: outcome.token,
    };
  }

  throw conflict("Waitlist offer changed concurrently; please retry", "WAITLIST_OFFER_CHANGED");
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
  batchSize = 50,
  deadlineAt?: number
): Promise<WaitlistExpirySweepResult> {
  const safeLimit = Math.max(1, Math.min(200, Math.floor(batchSize)));
  let expiredCount = 0;
  let failedCount = 0;
  let deadLetteredCount = 0;
  const skippedLocked = 0;

  // Single-query claim via FOR UPDATE SKIP LOCKED (prevents overlapping cron workers from fighting
  // over the exact same pre-selected batch) with bounded loop iteration.
  for (let i = 0; i < safeLimit; i++) {
    if (deadlineAt !== undefined && Date.now() >= deadlineAt) break;
    const now = new Date();
    let candidateId: string | null = null;
    try {
      const outcome = await withTenantTransaction(tenant, async (tx) => {
        const locked = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id"
          FROM "WaitlistEntry"
          WHERE "organizationId" = ${tenant.organizationId}
            AND "facilityId" = ${tenant.facilityId}
            AND "status" = 'OFFERED'
            AND "offerExpiresAt" <= ${now}
            AND "deadLetteredAt" IS NULL
            AND ("nextRetryAt" IS NULL OR "nextRetryAt" <= ${now})
          ORDER BY "offerExpiresAt" ASC
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        `;
        if (locked.length === 0) return "EMPTY" as const;
        candidateId = locked[0].id;

        await tx.waitlistEntry.update({
          where: { id: candidateId },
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
            entityId: candidateId,
            details: { source: actorUserId ? "STAFF_SWEEP" : "SCHEDULED_CRON" },
          },
        });
        return "EXPIRED" as const;
      });
      if (outcome === "EMPTY") break;
      expiredCount += 1;
    } catch (err) {
      if (!candidateId) {
        failedCount += 1;
        break;
      }
      const msg = err instanceof Error ? err.message.slice(0, 300) : "Unknown expiry error";
      // Isolate DLQ state update from AuditLog insert so an audit-log failure can never loop forever!
      const dlq = await withTenantTransaction(tenant, async (tx) => {
        const row = await tx.waitlistEntry.findFirst({
          where: { id: candidateId!, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
          select: { expireAttempts: true },
        });
        const nextAttempts = (row?.expireAttempts ?? 0) + 1;
        const isDead = nextAttempts >= WAITLIST_MAX_EXPIRE_ATTEMPTS;
        await tx.waitlistEntry.update({
          where: { id: candidateId! },
          data: {
            expireAttempts: nextAttempts,
            lastExpireError: msg,
            nextRetryAt: isDead ? null : new Date(Date.now() + computeWaitlistBackoffMs(nextAttempts)),
            deadLetteredAt: isDead ? new Date() : null,
          },
        });
        return { isDead, nextAttempts };
      }).catch(() => ({ isDead: false, nextAttempts: 0 }));

      if (dlq.isDead) {
        deadLetteredCount += 1;
        await withTenantTransaction(tenant, (tx) =>
          tx.auditLog.create({
            data: {
              organizationId: tenant.organizationId,
              facilityId: tenant.facilityId,
              actorUserId,
              action: "WAITLIST_EXPIRE_DEAD_LETTER",
              entityType: "WaitlistEntry",
              entityId: candidateId!,
              details: { attempts: dlq.nextAttempts, lastError: msg },
            },
          })
        ).catch(() => undefined);
      }
      failedCount += 1;
    }
  }

  if (expiredCount > 0 || failedCount > 0 || deadLetteredCount > 0) {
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
    }).catch(() => undefined);
  }

  return { expiredCount, failedCount, deadLetteredCount, skippedLocked };
}

export async function expireStaleWaitlistOffers(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "waitlist:manage");
  const tenant = requireTenantContext(verified);
  return runWaitlistExpirySweep(tenant, verified.id);
}

export async function runScheduledWaitlistExpiryAllFacilities(maxDurationMs = 40_000) {
  const deadlineAt = Date.now() + Math.max(5_000, maxDurationMs);
  const contexts = await prisma.$queryRaw<
    Array<{ organization_id: string; facility_id: string }>
  >`SELECT organization_id, facility_id FROM public.list_active_facility_contexts()`;

  let totalExpired = 0;
  let totalFailed = 0;
  let totalDeadLettered = 0;
  let totalSkippedLocked = 0;
  let facilitiesFailed = 0;
  let notificationsProcessed = 0;
  let notificationsReconciled = 0;
  let calledTokensHeld = 0;
  let deadlineExceeded = false;

  for (const ctx of contexts) {
    if (Date.now() >= deadlineAt) {
      deadlineExceeded = true;
      break;
    }
    const tenant = { organizationId: ctx.organization_id, facilityId: ctx.facility_id };
    try {
      const res = await runWaitlistExpirySweep(tenant, null, 200, deadlineAt);
      totalExpired += res.expiredCount;
      totalFailed += res.failedCount;
      totalDeadLettered += res.deadLetteredCount;
      totalSkippedLocked += res.skippedLocked;
      if (Date.now() >= deadlineAt) {
        deadlineExceeded = true;
        break;
      }
      const calledRes = await sweepStaleCalledTokens(tenant, null, undefined, 50, deadlineAt);
      calledTokensHeld += calledRes.heldCount;
      if (Date.now() >= deadlineAt) {
        deadlineExceeded = true;
        break;
      }
      const notif = await recoverAndRetryNotifications(tenant, 50, undefined, deadlineAt);
      notificationsProcessed += notif.processed;
      if (Date.now() >= deadlineAt) {
        deadlineExceeded = true;
        break;
      }
      const rec = await reconcileExternalNotificationDeliveries(tenant, 50, 20_000, deadlineAt);
      notificationsReconciled += rec.checked;
    } catch (err) {
      facilitiesFailed += 1;
      const code =
        err && typeof err === "object" && "code" in err && typeof err.code === "string"
          ? err.code
          : "FACILITY_SWEEP_ERROR";
      console.error(
        "[WAITLIST_CRON_FACILITY_FAILED]",
        JSON.stringify({
          facilityId: ctx.facility_id,
          code,
          timestamp: new Date().toISOString(),
        })
      );
    }
  }

  return {
    facilitiesScanned: contexts.length,
    facilitiesFailed,
    deadlineExceeded,
    expiredCount: totalExpired,
    failedCount: totalFailed,
    deadLetteredCount: totalDeadLettered,
    skippedLocked: totalSkippedLocked,
    calledTokensHeld,
    notificationsProcessed,
    notificationsReconciled,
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
    await tx.$queryRaw`
      SELECT "id" FROM "WaitlistEntry"
      WHERE "id" = ${entryId}
        AND "organizationId" = ${tenant.organizationId}
        AND "facilityId" = ${tenant.facilityId}
      FOR UPDATE
    `;
    const entry = await tx.waitlistEntry.findFirst({
      where: { id: entryId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
    });
    if (!entry) throw notFound("Waitlist entry not found");
    const cas = await tx.waitlistEntry.updateMany({
      where: {
        id: entryId,
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        status: { notIn: ["ACCEPTED", "CANCELLED"] },
      },
      data: { status: "CANCELLED", offeredSlotId: null, offerTokenHash: null, nextRetryAt: null },
    });
    if (cas.count !== 1) {
      throw conflict(`Waitlist entry already finalized as ${entry.status}`, "WAITLIST_ALREADY_FINALIZED");
    }
    const updated = await tx.waitlistEntry.findFirstOrThrow({
      where: { id: entryId, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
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
