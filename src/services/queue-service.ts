import { Prisma, type AppointmentChannel, type QueueEventType, type QueuePriorityBand, type QueueTokenStatus, type VisitType } from "@/generated/prisma/client";
import { prisma, withTenantRead, withTenantTransaction } from "@/lib/prisma";
import {
  lockAppointmentForUpdate,
  lockPatientForShare,
  lockQueueSessionForUpdate,
  lockQueueTokenForUpdate,
  lockSlotInstanceForUpdate,
} from "@/lib/db-locks";
import { conflict, forbidden, notFound, unprocessable } from "@/lib/errors";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { requireTenantContext } from "@/lib/tenant";
import type { AuthenticatedKioskDevice } from "@/lib/kiosk-auth";
import {
  DEFAULT_MAX_CONSECUTIVE_ONSITE,
  assertTokenTransitionAllowed,
  buildQueueEtag,
  computeEtaRangeMinutes,
  computeNextConsecutiveOnsite,
  formatTokenDisplay,
  generateOpaqueTokenAndHash,
  hashOpaqueToken,
  hashRequestPayload,
  isReleasableTerminalStatus,
  rankWaitingQueue,
  resolvePriorityBand,
  selectQuotaBucket,
  type QuotaBucket,
} from "@/lib/queue-policy";
import { deriveDepartmentPrefix, getLocalDateKey, assertIanaTimezone } from "@/lib/timezone";

export type TokenIssuerPrincipal =
  | { kind: "STAFF"; actor: AuthenticatedUser }
  | { kind: "KIOSK"; device: AuthenticatedKioskDevice }
  | { kind: "GUEST"; organizationId: string; facilityId: string; guestRefHash: string };

const RETRYABLE_PG_CODES = new Set(["40001", "40P01", "55P03"]);

function isRetryableContentionError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2034") return true;
    const meta = error.meta as { code?: unknown; driverAdapterError?: { cause?: { originalCode?: unknown } } } | undefined;
    const pgCode =
      typeof meta?.code === "string"
        ? meta.code
        : typeof meta?.driverAdapterError?.cause?.originalCode === "string"
          ? meta.driverAdapterError.cause.originalCode
          : null;
    if (pgCode && RETRYABLE_PG_CODES.has(pgCode)) return true;
  }
  const msg = error instanceof Error ? error.message : "";
  return /40001|40P01|55P03|deadlock detected|could not serialize|lock not available/i.test(msg);
}

function getUniqueConstraintTarget(error: unknown): string {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    return JSON.stringify(error.meta ?? "") + " " + error.message;
  }
  return "";
}

export async function withRetryableQueueTx<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let attempt = 0;
  for (;;) {
    attempt += 1;
    try {
      return await fn();
    } catch (error) {
      if (attempt >= maxAttempts || !isRetryableContentionError(error)) {
        throw error;
      }
      const jitterMs = 20 + Math.floor(Math.random() * 60);
      await new Promise((resolve) => setTimeout(resolve, jitterMs * attempt));
    }
  }
}

export function mapQueueUniqueError(error: unknown): never {
  const target = getUniqueConstraintTarget(error);
  if (target.includes("uniq_active_patient_slot")) {
    throw conflict("Patient already holds an active token in this slot", "DUPLICATE_PATIENT_SLOT_BOOKING");
  }
  if (target.includes("QueueTok_sess_seq_key")) {
    throw conflict("Concurrent token allocation conflict; please retry", "TOKEN_SEQ_CONFLICT");
  }
  throw error;
}

export interface IssueTokenInTxContext {
  organizationId: string;
  facilityId: string;
  effectiveChannel: AppointmentChannel;
  staffUserId: string | null;
  kioskDeviceId: string | null;
  kioskDepartmentId?: string | null;
  guestRefHash: string | null;
  autoCheckIn: boolean;
  preSessionId?: string | null;
  /** True ONLY when invoked by `acceptWaitlistOffer` after locking a valid unexpired OFFERED row (E-H06). */
  verifiedWaitlistOfferAcceptance?: boolean;
}

/**
 * Canonical single-transaction token issuance primitive (Phase 17.3-A).
 * Caller MUST execute inside `withTenantTransaction` and honor lock order:
 *   SlotInstance (optionally already locked by caller) -> [WaitlistEntry] -> QueueSession -> Appointment/QueueToken.
 * Throws domain/constraint errors so the enclosing transaction rolls back atomically.
 */
export async function issueTokenForSlotInTx(
  tx: Prisma.TransactionClient,
  input: IssueTokenInput,
  ctx: IssueTokenInTxContext
) {
  const idemKey = input.idempotencyKey?.trim() || null;
  const reqHash = idemKey
    ? hashRequestPayload({
        slotId: input.slotId,
        patientId: input.patientId,
        visitType: input.visitType,
        channel: ctx.effectiveChannel,
        reason: input.reason.trim(),
      })
    : null;

  try {
    // Canonical Lock Order #1: single RTT SELECT ... FOR UPDATE JOIN Doctor & Department
    const lockedSlots = await tx.$queryRaw<
      Array<{
        id: string;
        departmentId: string;
        doctorId: string;
        roomId: string | null;
        serviceDateLocal: string;
        timezone: string;
        doctorActive: boolean;
        departmentCode: string;
        departmentName: string;
        startAt: Date;
        endAt: Date;
        status: string;
        effectiveCapacity: number;
        onsiteQuota: number;
        followupQuota: number;
        remoteQuota: number;
        onsiteBooked: number;
        followupBooked: number;
        remoteBooked: number;
        sharedBooked: number;
        releaseAt: Date;
      }>
    >`
      SELECT
        s."id", s."departmentId", s."doctorId", s."roomId",
        s."serviceDateLocal", s."timezone",
        d."active" AS "doctorActive",
        dep."code" AS "departmentCode", dep."name" AS "departmentName",
        s."startAt", s."endAt", s."status"::text AS "status",
        s."effectiveCapacity", s."onsiteQuota", s."followupQuota", s."remoteQuota",
        s."onsiteBooked", s."followupBooked", s."remoteBooked", s."sharedBooked", s."releaseAt"
      FROM "SlotInstance" s
      JOIN "Doctor" d ON d."id" = s."doctorId"
        AND d."organizationId" = s."organizationId"
        AND d."facilityId" = s."facilityId"
      JOIN "Department" dep ON dep."id" = s."departmentId"
        AND dep."organizationId" = s."organizationId"
        AND dep."facilityId" = s."facilityId"
      WHERE s."id" = ${input.slotId}
        AND s."organizationId" = ${ctx.organizationId}
        AND s."facilityId" = ${ctx.facilityId}
      FOR UPDATE OF s
    `;
    const slot = lockedSlots[0];
    if (!slot) throw notFound("Selected slot not found");
    if (ctx.kioskDeviceId && ctx.kioskDepartmentId && slot.departmentId !== ctx.kioskDepartmentId) {
      throw forbidden("Kiosk device is not authorized for this department");
    }
    if (!slot.doctorActive) {
      throw unprocessable("Cannot issue token for an inactive doctor", "DOCTOR_INACTIVE");
    }

    // Re-check idempotency inside the SlotInstance lock (handles simultaneous identical keys)
    if (idemKey && reqHash) {
      const priorAfterLock = await tx.appointment.findUnique({
        where: {
          facilityId_idempotencyKey: {
            facilityId: ctx.facilityId,
            idempotencyKey: idemKey,
          },
        },
        include: { queueToken: true },
      });
      if (priorAfterLock) {
        if (priorAfterLock.requestHash !== reqHash) {
          throw conflict(
            "Idempotency key was already used for a different token request",
            "IDEMPOTENCY_KEY_MISMATCH"
          );
        }
        if (!priorAfterLock.queueToken) {
          throw conflict("Prior appointment exists without queue token", "INCOMPLETE_PRIOR_TOKEN");
        }
        return {
          replayed: true as const,
          appointment: priorAfterLock,
          token: priorAfterLock.queueToken,
          accessCodeOnce: null as string | null,
        };
      }
    }

    await lockPatientForShare(
      tx,
      { organizationId: ctx.organizationId, facilityId: ctx.facilityId },
      input.patientId
    );
    const patient = await tx.patient.findFirst({
      where: {
        id: input.patientId,
        organizationId: ctx.organizationId,
        facilityId: ctx.facilityId,
      },
      select: { id: true, mergedIntoPatientId: true },
    });
    if (!patient) throw notFound("Selected patient not found");
    if (patient.mergedIntoPatientId) {
      throw conflict("Cannot issue queue token for a merged patient record", "PATIENT_MERGED");
    }

    if (slot.status !== "OPEN") {
      throw conflict(`Selected slot is ${slot.status.toLowerCase()} and not accepting tokens`, "SLOT_NOT_OPEN");
    }

    // Fast-fail full slots (including active unexpired waitlist offers — E-H06) before QueueSession/Appointment writes.
    // Non-waitlist callers cannot steal offered seats; a valid OFFERED waitlist acceptor competes only on booked capacity
    // so concurrent/anomalous multi-offer states never livelock both acceptors.
    const now = new Date();
    const activeWaitlistOffers = ctx.verifiedWaitlistOfferAcceptance
      ? 0
      : await tx.waitlistEntry.count({
          where: {
            organizationId: ctx.organizationId,
            facilityId: ctx.facilityId,
            offeredSlotId: slot.id,
            status: "OFFERED",
            offerExpiresAt: { gt: now },
          },
        });
    const bucket = selectQuotaBucket(
      slot,
      ctx.effectiveChannel,
      input.visitType,
      now,
      activeWaitlistOffers
    );

    // Ensure QueueSession exists inside this tx when caller did not pre-provision it
    let sessionId = ctx.preSessionId ?? null;
    if (!sessionId) {
      await tx.queueSession.createMany({
        data: [
          {
            organizationId: ctx.organizationId,
            facilityId: ctx.facilityId,
            departmentId: slot.departmentId,
            doctorId: slot.doctorId,
            roomId: slot.roomId,
            serviceDateLocal: slot.serviceDateLocal,
            timezone: slot.timezone,
            tokenPrefix: deriveDepartmentPrefix(slot.departmentCode),
          },
        ],
        skipDuplicates: true,
      });
      const found = await tx.queueSession.findUniqueOrThrow({
        where: {
          facilityId_doctorId_serviceDateLocal: {
            facilityId: ctx.facilityId,
            doctorId: slot.doctorId,
            serviceDateLocal: slot.serviceDateLocal,
          },
        },
        select: { id: true },
      });
      sessionId = found.id;
    }

    // Canonical Lock Order #2: single RTT SELECT ... FOR UPDATE on QueueSession
    const lockedSessions = await tx.$queryRaw<
      Array<{
        id: string;
        status: string;
        tokenPrefix: string;
        lastTokenSeq: number;
      }>
    >`
      SELECT "id", "status"::text AS "status", "tokenPrefix", "lastTokenSeq"
      FROM "QueueSession"
      WHERE "id" = ${sessionId}
        AND "organizationId" = ${ctx.organizationId}
        AND "facilityId" = ${ctx.facilityId}
      FOR UPDATE
    `;
    const lockedSession = lockedSessions[0];
    if (!lockedSession) throw notFound("Queue session not found");
    if (lockedSession.status === "CLOSED") {
      throw conflict("Queue session for this doctor/date is closed", "QUEUE_SESSION_CLOSED");
    }

    const nextSeq = lockedSession.lastTokenSeq + 1;
    const tokenDisplay = formatTokenDisplay(lockedSession.tokenPrefix, nextSeq);
    const priorityBand = resolvePriorityBand(ctx.effectiveChannel, input.visitType);
    const { rawToken: rawAccessCode, tokenHash: accessCodeHash } = generateOpaqueTokenAndHash(24);
    const initialTokenStatus: QueueTokenStatus = ctx.autoCheckIn ? "WAITING" : "ISSUED";

    const appointment = await tx.appointment.create({
      data: {
        organizationId: ctx.organizationId,
        facilityId: ctx.facilityId,
        departmentId: slot.departmentId,
        patientId: input.patientId,
        doctorId: slot.doctorId,
        slotId: slot.id,
        kioskDeviceId: ctx.kioskDeviceId,
        department: slot.departmentName,
        scheduledAt: slot.startAt,
        reason: input.reason.trim(),
        channel: ctx.effectiveChannel,
        visitType: input.visitType,
        guestRefHash: ctx.guestRefHash,
        idempotencyKey: idemKey,
        requestHash: reqHash,
        status: ctx.autoCheckIn ? "CHECKED_IN" : "BOOKED",
        createdById: ctx.staffUserId,
      },
    });

    await tx.slotInstance.update({
      where: { id: slot.id },
      data: bucketIncrementData(bucket),
    });
    await tx.queueSession.update({
      where: { id: lockedSession.id },
      data: { lastTokenSeq: nextSeq, version: { increment: 1 } },
    });
    if (ctx.kioskDeviceId) {
      await tx.kioskDevice.update({
        where: { id: ctx.kioskDeviceId },
        data: { lastSeenAt: now },
      });
    }

    const accessCodeExpiresAt = new Date(slot.endAt.getTime() + 24 * 60 * 60 * 1000);
    const token = await tx.queueToken.create({
      data: {
        organizationId: ctx.organizationId,
        facilityId: ctx.facilityId,
        departmentId: slot.departmentId,
        doctorId: slot.doctorId,
        queueSessionId: lockedSession.id,
        slotId: slot.id,
        appointmentId: appointment.id,
        patientId: input.patientId,
        tokenSeq: nextSeq,
        tokenDisplay,
        accessCodeHash,
        accessCodeExpiresAt,
        channel: ctx.effectiveChannel,
        visitType: input.visitType,
        priorityBand,
        effectiveQuotaBucket: bucket,
        status: initialTokenStatus,
        checkedInAt: ctx.autoCheckIn ? now : null,
      },
    });

    await tx.queueEvent.create({
      data: {
        organizationId: ctx.organizationId,
        facilityId: ctx.facilityId,
        queueSessionId: lockedSession.id,
        tokenId: token.id,
        eventType: ctx.autoCheckIn ? "CHECKED_IN" : "TOKEN_ISSUED",
        fromStatus: null,
        toStatus: initialTokenStatus,
        actorUserId: ctx.staffUserId,
        actorKioskId: ctx.kioskDeviceId,
        metadata: {
          channel: ctx.effectiveChannel,
          visitType: input.visitType,
          priorityBand,
          bucket,
          tokenDisplay,
        },
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: ctx.organizationId,
        facilityId: ctx.facilityId,
        actorUserId: ctx.staffUserId,
        action: "QUEUE_TOKEN_ISSUED",
        entityType: "QueueToken",
        entityId: token.id,
        details: {
          queueSessionId: lockedSession.id,
          slotId: slot.id,
          tokenSeq: nextSeq,
          tokenDisplay,
          channel: ctx.effectiveChannel,
          visitType: input.visitType,
          priorityBand,
          bucket,
          kioskDeviceId: ctx.kioskDeviceId,
          autoCheckIn: ctx.autoCheckIn,
        },
      },
    });

    return {
      replayed: false as const,
      appointment,
      token,
      accessCodeOnce: rawAccessCode,
    };
  } catch (error) {
    mapQueueUniqueError(error);
  }
}

/**
 * Shared atomic queue-token completion primitive (Phase 17.3-A).
 * Caller MUST hold locks in canonical order: QueueSession -> Appointment -> QueueToken.
 * Synchronizes QueueToken status, QueueSession.currentTokenId/version/avgConsultSeconds, and QueueEvent.
 */
export async function completeQueueTokenInTx(
  tx: Prisma.TransactionClient,
  params: {
    tenant: { organizationId: string; facilityId: string };
    token: {
      id: string;
      queueSessionId: string;
      status: QueueTokenStatus;
      consultStartedAt: Date | null;
    };
    session: {
      id: string;
      currentTokenId: string | null;
      avgConsultSeconds: number;
    };
    actorUserId: string;
    reason?: string | null;
    metadata?: Prisma.InputJsonValue;
    now?: Date;
  }
) {
  const now = params.now ?? new Date();
  const sessionPatch: Prisma.QueueSessionUpdateInput = { version: { increment: 1 } };
  if (params.session.currentTokenId === params.token.id) {
    sessionPatch.currentTokenId = null;
  }
  if (params.token.consultStartedAt) {
    const elapsed = Math.round((now.getTime() - params.token.consultStartedAt.getTime()) / 1000);
    if (elapsed >= 60 && elapsed <= 7200) {
      const smoothed = Math.round(params.session.avgConsultSeconds * 0.7 + elapsed * 0.3);
      sessionPatch.avgConsultSeconds = Math.max(60, Math.min(7200, smoothed));
    }
  }

  const updatedToken = await tx.queueToken.update({
    where: { id: params.token.id },
    data: {
      status: "COMPLETED",
      completedAt: now,
    },
  });
  const updatedSession = await tx.queueSession.update({
    where: { id: params.session.id },
    data: sessionPatch,
  });
  await tx.queueEvent.create({
    data: {
      organizationId: params.tenant.organizationId,
      facilityId: params.tenant.facilityId,
      queueSessionId: params.session.id,
      tokenId: params.token.id,
      eventType: "COMPLETED",
      fromStatus: params.token.status,
      toStatus: "COMPLETED",
      actorUserId: params.actorUserId,
      reason: params.reason?.trim() || null,
      ...(params.metadata !== undefined ? { metadata: params.metadata } : {}),
    },
  });

  return { token: updatedToken, session: updatedSession };
}

/**
 * Shared atomic queue-token cancellation / no-show primitive (Phase 17.3-C).
 * Caller MUST hold locks in canonical order: SlotInstance -> QueueSession -> Appointment -> QueueToken.
 * Releases slot capacity exact-once (guarded by releasedAt IS NULL), clears QueueSession.currentTokenId,
 * bumps QueueSession.version, and appends immutable QueueEvent history.
 */
export async function cancelQueueTokenInTx(
  tx: Prisma.TransactionClient,
  params: {
    tenant: { organizationId: string; facilityId: string };
    token: {
      id: string;
      slotId: string;
      queueSessionId: string;
      status: QueueTokenStatus;
      effectiveQuotaBucket: string;
      releasedAt: Date | null;
    };
    session: {
      id: string;
      currentTokenId: string | null;
    };
    targetStatus: "CANCELLED" | "NO_SHOW";
    actorUserId: string;
    reason?: string | null;
    metadata?: Prisma.InputJsonValue;
    now?: Date;
  }
) {
  const now = params.now ?? new Date();
  if (
    params.token.status === "NO_SHOW" ||
    params.token.status === "CANCELLED" ||
    params.token.status === "COMPLETED"
  ) {
    throw conflict(
      `Token is already finalized as ${params.token.status}`,
      "TOKEN_ALREADY_FINALIZED"
    );
  }
  assertTokenTransitionAllowed(params.token.status, params.targetStatus);

  const tokenPatch: Prisma.QueueTokenUpdateInput = {
    status: params.targetStatus,
    cancelledAt: now,
  };
  let releasedCapacity = false;
  if (!params.token.releasedAt && isReleasableTerminalStatus(params.targetStatus)) {
    const slot = await tx.slotInstance.findFirstOrThrow({
      where: {
        id: params.token.slotId,
        organizationId: params.tenant.organizationId,
        facilityId: params.tenant.facilityId,
      },
    });
    await tx.slotInstance.update({
      where: { id: slot.id },
      data: bucketDecrementData(params.token.effectiveQuotaBucket, slot),
    });
    tokenPatch.releasedAt = now;
    releasedCapacity = true;
  }

  const sessionPatch: Prisma.QueueSessionUpdateInput = { version: { increment: 1 } };
  if (params.session.currentTokenId === params.token.id) {
    sessionPatch.currentTokenId = null;
  }

  const updatedToken = await tx.queueToken.update({
    where: { id: params.token.id },
    data: tokenPatch,
  });
  const updatedSession = await tx.queueSession.update({
    where: { id: params.session.id },
    data: sessionPatch,
  });
  await tx.queueEvent.create({
    data: {
      organizationId: params.tenant.organizationId,
      facilityId: params.tenant.facilityId,
      queueSessionId: params.session.id,
      tokenId: params.token.id,
      eventType: params.targetStatus === "NO_SHOW" ? "NO_SHOW" : "CANCELLED",
      fromStatus: params.token.status,
      toStatus: params.targetStatus,
      actorUserId: params.actorUserId,
      reason: params.reason?.trim() || null,
      ...(params.metadata !== undefined ? { metadata: params.metadata } : {}),
    },
  });

  return { token: updatedToken, session: updatedSession, releasedCapacity };
}

async function resolveMaxConsecutiveOnsite(
  tx: Prisma.TransactionClient,
  departmentId: string
): Promise<number> {
  const deptPolicy = await tx.priorityPolicy.findFirst({
    where: { departmentId, active: true },
    select: { maxConsecutiveOnsite: true },
  });
  if (deptPolicy) return deptPolicy.maxConsecutiveOnsite;

  const facPolicy = await tx.priorityPolicy.findFirst({
    where: { departmentId: null, active: true },
    select: { maxConsecutiveOnsite: true },
  });
  return facPolicy?.maxConsecutiveOnsite ?? DEFAULT_MAX_CONSECUTIVE_ONSITE;
}

function bucketIncrementData(bucket: QuotaBucket): Prisma.SlotInstanceUpdateInput {
  switch (bucket) {
    case "ONSITE":
      return { onsiteBooked: { increment: 1 } };
    case "FOLLOWUP":
      return { followupBooked: { increment: 1 } };
    case "REMOTE":
      return { remoteBooked: { increment: 1 } };
    case "SHARED":
      return { sharedBooked: { increment: 1 } };
  }
}

function bucketDecrementData(
  bucket: string,
  slot: {
    onsiteBooked: number;
    followupBooked: number;
    remoteBooked: number;
    sharedBooked: number;
  }
): Prisma.SlotInstanceUpdateInput {
  switch (bucket) {
    case "ONSITE":
      return { onsiteBooked: Math.max(0, slot.onsiteBooked - 1) };
    case "FOLLOWUP":
      return { followupBooked: Math.max(0, slot.followupBooked - 1) };
    case "REMOTE":
      return { remoteBooked: Math.max(0, slot.remoteBooked - 1) };
    case "SHARED":
    default:
      return { sharedBooked: Math.max(0, slot.sharedBooked - 1) };
  }
}

export async function createKioskDevice(
  input: { deviceCode: string; label: string; departmentId?: string | null },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "kiosks:manage");
  const tenant = requireTenantContext(verified);
  const { rawToken, tokenHash } = generateOpaqueTokenAndHash(32);

  try {
    return await withTenantTransaction(tenant, async (tx) => {
      if (input.departmentId) {
        const dep = await tx.department.findUnique({
          where: { id: input.departmentId },
          select: { id: true },
        });
        if (!dep) throw notFound("Department not found in active facility");
      }

      const device = await tx.kioskDevice.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          departmentId: input.departmentId ?? null,
          deviceCode: input.deviceCode.toUpperCase(),
          label: input.label,
          tokenHash,
          active: true,
          createdById: verified.id,
        },
        select: {
          id: true,
          organizationId: true,
          facilityId: true,
          departmentId: true,
          deviceCode: true,
          label: true,
          active: true,
          createdAt: true,
        },
      });

      await tx.auditLog.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          actorUserId: verified.id,
          action: "KIOSK_DEVICE_CREATED",
          entityType: "KioskDevice",
          entityId: device.id,
          details: {
            deviceCode: device.deviceCode,
            label: device.label,
            departmentId: device.departmentId,
          },
        },
      });

      return { device, plainTokenOnce: rawToken };
    });
  } catch (error) {
    if (getUniqueConstraintTarget(error).includes("KioskDevice_fac_code_key")) {
      throw conflict("A kiosk device with this code already exists in this facility", "DUPLICATE_KIOSK_CODE");
    }
    throw error;
  }
}

export async function listKioskDevices(actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "schedules:read");
  const tenant = requireTenantContext(verified);
  return withTenantRead(tenant, (tx) =>
    tx.kioskDevice.findMany({
      orderBy: [{ active: "desc" }, { deviceCode: "asc" }],
      select: {
        id: true,
        organizationId: true,
        facilityId: true,
        departmentId: true,
        deviceCode: true,
        label: true,
        active: true,
        lastSeenAt: true,
        revokedAt: true,
        createdAt: true,
        department: { select: { id: true, code: true, name: true } },
      },
    })
  );
}

export async function revokeKioskDevice(deviceId: string, actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "kiosks:manage");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    const existing = await tx.kioskDevice.findUnique({
      where: { id: deviceId },
      select: { id: true, deviceCode: true, active: true },
    });
    if (!existing) throw notFound("Kiosk device not found");
    const updated = await tx.kioskDevice.update({
      where: { id: deviceId },
      data: { active: false, revokedAt: new Date() },
      select: {
        id: true,
        deviceCode: true,
        label: true,
        active: true,
        revokedAt: true,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "KIOSK_DEVICE_REVOKED",
        entityType: "KioskDevice",
        entityId: deviceId,
        details: { deviceCode: existing.deviceCode },
      },
    });
    return updated;
  });
}

export interface IssueTokenInput {
  slotId: string;
  patientId: string;
  visitType: VisitType;
  channel: AppointmentChannel;
  reason: string;
  autoCheckIn?: boolean;
  idempotencyKey?: string;
}

export async function issueTokenForSlot(
  input: IssueTokenInput,
  principal: TokenIssuerPrincipal
) {
  let tenant: { organizationId: string; facilityId: string; userId?: string | null };
  let effectiveChannel: AppointmentChannel;
  let staffUserId: string | null = null;
  let kioskDeviceId: string | null = null;
  let guestRefHash: string | null = null;

  if (principal.kind === "STAFF") {
    const verified = assertPermission(principal.actor, "appointments:write");
    tenant = requireTenantContext(verified);
    staffUserId = verified.id;
    effectiveChannel =
      input.channel === "KIOSK" || input.channel === "REMOTE_GUEST"
        ? "RECEPTION"
        : input.channel;
  } else if (principal.kind === "KIOSK") {
    tenant = {
      organizationId: principal.device.organizationId,
      facilityId: principal.device.facilityId,
      userId: null,
    };
    kioskDeviceId = principal.device.id;
    effectiveChannel = "KIOSK";
  } else {
    tenant = {
      organizationId: principal.organizationId,
      facilityId: principal.facilityId,
      userId: null,
    };
    guestRefHash = principal.guestRefHash;
    effectiveChannel = "REMOTE_GUEST";
  }

  const autoCheckIn =
    principal.kind === "GUEST"
      ? false
      : (input.autoCheckIn ?? (effectiveChannel === "KIOSK" || effectiveChannel === "RECEPTION"));

  return withRetryableQueueTx(async () => {
    // Pre-validate read-only metadata outside the write lock to keep lock hold time minimal
    const slotRef = await withTenantRead(tenant, (rtx) =>
      rtx.slotInstance.findUnique({
        where: { id: input.slotId },
        select: {
          id: true,
          departmentId: true,
          doctorId: true,
          roomId: true,
          serviceDateLocal: true,
          timezone: true,
          status: true,
          department: { select: { code: true, name: true } },
          doctor: { select: { active: true } },
        },
      })
    );
    const patientRef = await withTenantRead(tenant, (rtx) =>
      rtx.patient.findUnique({
        where: { id: input.patientId },
        select: { id: true, mergedIntoPatientId: true },
      })
    );

    if (!slotRef) throw notFound("Selected slot not found");
    if (principal.kind === "KIOSK" && principal.device.departmentId && slotRef.departmentId !== principal.device.departmentId) {
      throw forbidden("Kiosk device is not authorized for this department");
    }
    if (!slotRef.doctor.active) {
      throw unprocessable("Cannot issue token for an inactive doctor", "DOCTOR_INACTIVE");
    }
    if (!patientRef) throw notFound("Selected patient not found");
    if (patientRef.mergedIntoPatientId) {
      throw conflict("Cannot issue queue token for a merged patient record", "PATIENT_MERGED");
    }

    // Ensure QueueSession exists BEFORE acquiring the SlotInstance row lock
    let sessionId: string;
    const preSession = await withTenantRead(tenant, (rtx) =>
      rtx.queueSession.findUnique({
        where: {
          facilityId_doctorId_serviceDateLocal: {
            facilityId: tenant.facilityId,
            doctorId: slotRef.doctorId,
            serviceDateLocal: slotRef.serviceDateLocal,
          },
        },
        select: { id: true },
      })
    );
    if (preSession) {
      sessionId = preSession.id;
    } else {
      sessionId = await withTenantTransaction(tenant, async (stx) => {
        await stx.queueSession.createMany({
          data: [
            {
              organizationId: tenant.organizationId,
              facilityId: tenant.facilityId,
              departmentId: slotRef.departmentId,
              doctorId: slotRef.doctorId,
              roomId: slotRef.roomId,
              serviceDateLocal: slotRef.serviceDateLocal,
              timezone: slotRef.timezone,
              tokenPrefix: deriveDepartmentPrefix(slotRef.department.code),
            },
          ],
          skipDuplicates: true,
        });
        const found = await stx.queueSession.findUniqueOrThrow({
          where: {
            facilityId_doctorId_serviceDateLocal: {
              facilityId: tenant.facilityId,
              doctorId: slotRef.doctorId,
              serviceDateLocal: slotRef.serviceDateLocal,
            },
          },
          select: { id: true },
        });
        return found.id;
      });
    }

    return withTenantTransaction(tenant, (tx) =>
      issueTokenForSlotInTx(tx, input, {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        effectiveChannel,
        staffUserId,
        kioskDeviceId,
        kioskDepartmentId: principal.kind === "KIOSK" ? principal.device.departmentId : null,
        guestRefHash,
        autoCheckIn,
        preSessionId: sessionId,
      })
    );
  });
}

export async function checkInToken(tokenId: string, actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "queue:operate");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const ref = await tx.queueToken.findUnique({
      where: { id: tokenId },
      select: { id: true, queueSessionId: true, appointmentId: true, doctorId: true },
    });
    if (!ref) throw notFound("Queue token not found");
    if (verified.role === "DOCTOR" && ref.doctorId !== verified.doctorId) {
      throw forbidden("Doctors may only check in tokens assigned to their own queue");
    }

    // Canonical Lock Order: QueueSession -> Appointment -> QueueToken
    await lockQueueSessionForUpdate(tx, ref.queueSessionId);
    await lockAppointmentForUpdate(tx, ref.appointmentId);
    await lockQueueTokenForUpdate(tx, ref.id);

    const token = await tx.queueToken.findUniqueOrThrow({ where: { id: ref.id } });
    assertTokenTransitionAllowed(token.status, "WAITING");

    const now = new Date();
    const updated = await tx.queueToken.update({
      where: { id: token.id },
      data: {
        status: "WAITING",
        checkedInAt: token.checkedInAt ?? now,
      },
    });
    await tx.appointment.update({
      where: { id: token.appointmentId },
      data: { status: "CHECKED_IN" },
    });
    await tx.queueSession.update({
      where: { id: token.queueSessionId },
      data: { version: { increment: 1 } },
    });
    await tx.queueEvent.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        queueSessionId: token.queueSessionId,
        tokenId: token.id,
        eventType: "CHECKED_IN",
        fromStatus: token.status,
        toStatus: "WAITING",
        actorUserId: verified.id,
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "QUEUE_TOKEN_CHECKED_IN",
        entityType: "QueueToken",
        entityId: token.id,
        details: { fromStatus: token.status, toStatus: "WAITING" },
      },
    });
    return updated;
  });
}

export async function callNextToken(queueSessionId: string, actor: AuthenticatedUser) {
  const verified = assertPermission(actor, "queue:operate");
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const ref = await tx.queueSession.findUnique({
      where: { id: queueSessionId },
      select: { id: true, doctorId: true, departmentId: true },
    });
    if (!ref) throw notFound("Queue session not found");
    if (verified.role === "DOCTOR" && ref.doctorId !== verified.doctorId) {
      throw forbidden("Doctors may only call next inside their own queue session");
    }

    await lockQueueSessionForUpdate(tx, ref.id);
    const session = await tx.queueSession.findUniqueOrThrow({ where: { id: ref.id } });
    if (session.status !== "OPEN") {
      throw conflict(`Queue session is ${session.status.toLowerCase()}`, "QUEUE_SESSION_NOT_OPEN");
    }

    // Prevent stranding an already CALLED or IN_CONSULTATION token (E-H12b).
    const activeToken = await tx.queueToken.findFirst({
      where: {
        queueSessionId: session.id,
        status: { in: ["CALLED", "IN_CONSULTATION"] },
      },
      select: { id: true, tokenDisplay: true, status: true },
    });
    if (activeToken) {
      const allowedSteps =
        activeToken.status === "IN_CONSULTATION"
          ? "Complete or hold it"
          : "Complete, hold, or mark it no-show";
      throw conflict(
        `Token ${activeToken.tokenDisplay} is currently ${activeToken.status}. ${allowedSteps} before calling the next token.`,
        "ACTIVE_TOKEN_EXISTS"
      );
    }

    const waiting = await tx.queueToken.findMany({
      where: { queueSessionId: session.id, status: "WAITING" },
    });
    if (waiting.length === 0) {
      return { called: null, sessionVersion: session.version, consecutiveOnsiteServed: session.consecutiveOnsiteServed };
    }

    const maxConsecutiveOnsite = await resolveMaxConsecutiveOnsite(tx, session.departmentId);
    const ranked = rankWaitingQueue(
      waiting,
      maxConsecutiveOnsite,
      session.consecutiveOnsiteServed
    );
    const winner = ranked[0];
    await lockQueueTokenForUpdate(tx, winner.id);

    const now = new Date();
    const nextStreak = computeNextConsecutiveOnsite(
      session.consecutiveOnsiteServed,
      winner
    );

    const updatedToken = await tx.queueToken.update({
      where: { id: winner.id },
      data: {
        status: "CALLED",
        calledAt: now,
        callCount: { increment: 1 },
      },
    });
    const updatedSession = await tx.queueSession.update({
      where: { id: session.id },
      data: {
        currentTokenId: winner.id,
        consecutiveOnsiteServed: nextStreak,
        version: { increment: 1 },
      },
    });
    await tx.queueEvent.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        queueSessionId: session.id,
        tokenId: winner.id,
        eventType: "CALLED",
        fromStatus: "WAITING",
        toStatus: "CALLED",
        actorUserId: verified.id,
        metadata: {
          priorityBand: winner.priorityBand,
          isEmergency: winner.isEmergency,
          maxConsecutiveOnsite,
          prevStreak: session.consecutiveOnsiteServed,
          nextStreak,
        },
      },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "QUEUE_TOKEN_CALLED",
        entityType: "QueueToken",
        entityId: winner.id,
        details: {
          queueSessionId: session.id,
          tokenDisplay: winner.tokenDisplay,
          priorityBand: winner.priorityBand,
          isEmergency: winner.isEmergency,
          nextStreak,
        },
      },
    });

    return {
      called: updatedToken,
      sessionVersion: updatedSession.version,
      consecutiveOnsiteServed: updatedSession.consecutiveOnsiteServed,
    };
  });
}

export type QueueTokenAction =
  | "RECALL"
  | "HOLD"
  | "RESUME"
  | "START_CONSULT"
  | "COMPLETE"
  | "ESCALATE"
  | "NO_SHOW"
  | "CANCEL";

export async function transitionQueueToken(
  tokenId: string,
  action: QueueTokenAction,
  reason: string | undefined,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(
    actor,
    action === "ESCALATE" ? "queue:escalate" : "queue:operate"
  );
  const tenant = requireTenantContext(verified);

  return withTenantTransaction(tenant, async (tx) => {
    const ref = await tx.queueToken.findUnique({
      where: { id: tokenId },
      select: {
        id: true,
        slotId: true,
        queueSessionId: true,
        appointmentId: true,
        doctorId: true,
      },
    });
    if (!ref) throw notFound("Queue token not found");
    if (verified.role === "DOCTOR" && ref.doctorId !== verified.doctorId) {
      throw forbidden("Doctors may only modify tokens in their own queue");
    }

    const willRelease = action === "CANCEL" || action === "NO_SHOW";

    // Strict Canonical Lock Order: SlotInstance -> QueueSession -> Appointment -> QueueToken
    if (willRelease) {
      await lockSlotInstanceForUpdate(tx, ref.slotId);
    }
    await lockQueueSessionForUpdate(tx, ref.queueSessionId);
    await lockAppointmentForUpdate(tx, ref.appointmentId);
    await lockQueueTokenForUpdate(tx, ref.id);

    const token = await tx.queueToken.findUniqueOrThrow({ where: { id: ref.id } });
    const session = await tx.queueSession.findUniqueOrThrow({ where: { id: ref.queueSessionId } });
    const now = new Date();

    let nextStatus: QueueTokenStatus = token.status;
    let eventType: QueueEventType = "NOTE";
    const tokenPatch: Prisma.QueueTokenUpdateInput = {};
    const sessionPatch: Prisma.QueueSessionUpdateInput = { version: { increment: 1 } };
    let completedResult: { token: typeof token; session: typeof session } | null = null;

    switch (action) {
      case "RECALL":
        if (token.status !== "CALLED") {
          throw unprocessable("Only CALLED tokens can be recalled", "INVALID_TOKEN_TRANSITION");
        }
        tokenPatch.calledAt = now;
        tokenPatch.callCount = { increment: 1 };
        eventType = "RECALLED";
        break;
      case "HOLD":
        nextStatus = "ON_HOLD";
        assertTokenTransitionAllowed(token.status, nextStatus);
        tokenPatch.status = nextStatus;
        if (session.currentTokenId === token.id) sessionPatch.currentTokenId = null;
        eventType = "HELD";
        break;
      case "RESUME":
        nextStatus = "WAITING";
        assertTokenTransitionAllowed(token.status, nextStatus);
        tokenPatch.status = nextStatus;
        tokenPatch.checkedInAt = token.checkedInAt ?? now;
        eventType = "RESUMED";
        break;
      case "START_CONSULT": {
        nextStatus = "IN_CONSULTATION";
        assertTokenTransitionAllowed(token.status, nextStatus);
        const otherActive = await tx.queueToken.findFirst({
          where: {
            queueSessionId: session.id,
            id: { not: token.id },
            status: "IN_CONSULTATION",
          },
          select: { id: true, tokenDisplay: true },
        });
        if (otherActive) {
          throw conflict(
            `Token ${otherActive.tokenDisplay} is already IN_CONSULTATION. Complete or hold it before starting another consultation.`,
            "ACTIVE_CONSULT_EXISTS"
          );
        }
        if (session.currentTokenId && session.currentTokenId !== token.id) {
          const current = await tx.queueToken.findUnique({
            where: { id: session.currentTokenId },
            select: { id: true, tokenDisplay: true, status: true },
          });
          if (current && (current.status === "CALLED" || current.status === "IN_CONSULTATION")) {
            const allowedSteps =
              current.status === "IN_CONSULTATION"
                ? "Complete or hold it"
                : "Complete, hold, or mark it no-show";
            throw conflict(
              `Token ${current.tokenDisplay} is currently ${current.status}. ${allowedSteps} first.`,
              "ACTIVE_TOKEN_EXISTS"
            );
          }
        }
        tokenPatch.status = nextStatus;
        tokenPatch.consultStartedAt = now;
        sessionPatch.currentTokenId = token.id;
        eventType = "CONSULT_STARTED";
        break;
      }
      case "COMPLETE": {
        nextStatus = "COMPLETED";
        assertTokenTransitionAllowed(token.status, nextStatus);
        const appt = await tx.appointment.findFirst({
          where: {
            id: token.appointmentId,
            organizationId: tenant.organizationId,
            facilityId: tenant.facilityId,
          },
          select: { id: true, status: true, patientId: true, doctorId: true },
        });
        if (!appt) {
          throw notFound("Linked appointment not found in active facility");
        }
        if (appt.status === "CANCELLED") {
          throw conflict("Cannot complete queue token for a cancelled appointment", "APPOINTMENT_CANCELLED");
        }
        // E-H05: Never lock out physician charting by marking an appointment COMPLETED without a Consultation.
        const existingConsult = await tx.consultation.findFirst({
          where: {
            appointmentId: token.appointmentId,
            organizationId: tenant.organizationId,
            facilityId: tenant.facilityId,
            patientId: appt.patientId,
            doctorId: appt.doctorId,
          },
          select: { id: true },
        });
        if (!existingConsult) {
          if (verified.role !== "ADMIN") {
            throw conflict(
              "A clinical consultation note must be saved before completing this queue token. Open /consultations to record the visit, or ask an Admin to close without a note with a documented reason.",
              "CONSULTATION_REQUIRED"
            );
          }
          const closeReason = (reason ?? "").trim();
          if (closeReason.length < 10) {
            throw unprocessable(
              "Admin closure without a consultation note requires a documented reason of at least 10 characters",
              "CLOSE_REASON_REQUIRED"
            );
          }
          await tx.auditLog.create({
            data: {
              organizationId: tenant.organizationId,
              facilityId: tenant.facilityId,
              actorUserId: verified.id,
              action: "QUEUE_TOKEN_COMPLETED_WITHOUT_NOTE",
              entityType: "QueueToken",
              entityId: token.id,
              details: {
                appointmentId: token.appointmentId,
                tokenDisplay: token.tokenDisplay,
                reason: closeReason,
              },
            },
          });
        }
        if (appt.status !== "COMPLETED") {
          await tx.appointment.update({
            where: { id: token.appointmentId },
            data: { status: "COMPLETED" },
          });
        }
        completedResult = await completeQueueTokenInTx(tx, {
          tenant,
          token,
          session,
          actorUserId: verified.id,
          reason,
          now,
        });
        eventType = "COMPLETED";
        break;
      }
      case "ESCALATE": {
        if (token.status === "COMPLETED" || token.status === "CANCELLED" || token.status === "NO_SHOW") {
          throw conflict("Cannot escalate a finalized token", "TOKEN_ALREADY_FINALIZED");
        }
        const cleanReason = (reason ?? "").trim();
        if (cleanReason.length < 5) {
          throw unprocessable("Escalation requires a reason of at least 5 characters", "ESCALATION_REASON_REQUIRED");
        }
        tokenPatch.isEmergency = true;
        tokenPatch.priorityBand = "EMERGENCY";
        tokenPatch.escalationReason = cleanReason;
        tokenPatch.escalatedBy = { connect: { id: verified.id } };
        eventType = "ESCALATED";
        break;
      }
      case "NO_SHOW":
      case "CANCEL": {
        nextStatus = action === "NO_SHOW" ? "NO_SHOW" : "CANCELLED";
        const cancelled = await cancelQueueTokenInTx(tx, {
          tenant,
          token,
          session,
          targetStatus: nextStatus,
          actorUserId: verified.id,
          reason,
          now,
        });
        completedResult = { token: cancelled.token, session: cancelled.session };
        if (cancelled.releasedCapacity) {
          tokenPatch.releasedAt = now;
        }
        await tx.appointment.update({
          where: { id: token.appointmentId },
          data: { status: "CANCELLED" },
        });
        eventType = nextStatus;
        break;
      }
    }

    const updatedToken =
      completedResult?.token ??
      (await tx.queueToken.update({
        where: { id: token.id },
        data: tokenPatch,
      }));
    const updatedSession =
      completedResult?.session ??
      (await tx.queueSession.update({
        where: { id: session.id },
        data: sessionPatch,
      }));
    if (!completedResult) {
      await tx.queueEvent.create({
        data: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          queueSessionId: session.id,
          tokenId: token.id,
          eventType,
          fromStatus: token.status,
          toStatus: nextStatus,
          actorUserId: verified.id,
          reason: reason?.trim() || null,
        },
      });
    }
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: `QUEUE_TOKEN_${action}`,
        entityType: "QueueToken",
        entityId: token.id,
        details: {
          fromStatus: token.status,
          toStatus: nextStatus,
          reason: reason?.trim() || null,
          releasedCapacity: Boolean(tokenPatch.releasedAt),
        },
      },
    });

    return {
      token: updatedToken,
      sessionVersion: updatedSession.version,
    };
  });
}

export async function listQueueSessions(
  params: { date?: string },
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "queue:read");
  const tenant = requireTenantContext(verified);

  return withTenantRead(tenant, async (tx) => {
    const fac = await tx.facility.findUniqueOrThrow({
      where: { id: tenant.facilityId },
      select: { timezone: true, code: true, name: true },
    });
    const tz = assertIanaTimezone(fac.timezone);
    const serviceDateLocal =
      params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date.trim())
        ? params.date.trim()
        : getLocalDateKey(new Date(), tz);

    const sessions = await tx.queueSession.findMany({
      where: {
        serviceDateLocal,
        ...(verified.role === "DOCTOR"
          ? { doctorId: verified.doctorId ?? "__unlinked_doctor__" }
          : {}),
      },
      orderBy: [{ department: { name: "asc" } }, { doctor: { name: "asc" } }],
      include: {
        department: { select: { id: true, code: true, name: true } },
        doctor: { select: { id: true, name: true, speciality: true } },
        room: { select: { id: true, code: true, name: true } },
      },
    });

    const sessionIds = sessions.map((s) => s.id);
    const statusRows =
      sessionIds.length > 0
        ? await tx.queueToken.findMany({
            where: { queueSessionId: { in: sessionIds } },
            select: { queueSessionId: true, status: true, isEmergency: true },
          })
        : [];

    const items = sessions.map((s) => {
      const mine = statusRows.filter((r) => r.queueSessionId === s.id);
      return {
        id: s.id,
        serviceDateLocal: s.serviceDateLocal,
        timezone: s.timezone,
        status: s.status,
        tokenPrefix: s.tokenPrefix,
        lastTokenSeq: s.lastTokenSeq,
        avgConsultSeconds: s.avgConsultSeconds,
        delayMinutes: s.delayMinutes,
        consecutiveOnsiteServed: s.consecutiveOnsiteServed,
        version: s.version,
        department: s.department,
        doctor: s.doctor,
        room: s.room,
        counts: {
          issued: mine.filter((r) => r.status === "ISSUED").length,
          waiting: mine.filter((r) => r.status === "WAITING").length,
          onHold: mine.filter((r) => r.status === "ON_HOLD").length,
          active: mine.filter((r) => r.status === "CALLED" || r.status === "IN_CONSULTATION").length,
          completed: mine.filter((r) => r.status === "COMPLETED").length,
          emergencyWaiting: mine.filter((r) => r.status === "WAITING" && r.isEmergency).length,
        },
      };
    });

    return {
      facilityCode: fac.code,
      facilityName: fac.name,
      timezone: tz,
      serviceDateLocal,
      sessions: items,
    };
  });
}

export async function getQueueSessionSnapshot(
  queueSessionId: string,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "queue:read");
  const tenant = requireTenantContext(verified);

  return withTenantRead(tenant, async (tx) => {
    const session = await tx.queueSession.findUnique({
      where: { id: queueSessionId },
      include: {
        department: { select: { id: true, code: true, name: true } },
        doctor: { select: { id: true, name: true, speciality: true } },
        room: { select: { id: true, code: true, name: true } },
      },
    });
    if (!session) throw notFound("Queue session not found");
    if (verified.role === "DOCTOR" && session.doctorId !== verified.doctorId) {
      throw forbidden("Doctors may only inspect their own queue session");
    }

    const isDoctor = verified.role === "DOCTOR";
    const tokens = await tx.queueToken.findMany({
      where: { queueSessionId: session.id },
      orderBy: { tokenSeq: "asc" },
      include: {
        patient: {
          select: {
            id: true,
            uhid: true,
            fullName: true,
            ...(!isDoctor ? { phone: true } : {}),
          },
        },
      },
    });

    const maxConsecutiveOnsite = await resolveMaxConsecutiveOnsite(tx, session.departmentId);
    const waiting = tokens.filter((t) => t.status === "WAITING");
    const waitingOrdered = rankWaitingQueue(
      waiting,
      maxConsecutiveOnsite,
      session.consecutiveOnsiteServed
    );

    const etaByTokenId: Record<string, { position: number; minMinutes: number; maxMinutes: number }> = {};
    waitingOrdered.forEach((tok, idx) => {
      const range = computeEtaRangeMinutes(idx, session.avgConsultSeconds, session.delayMinutes);
      etaByTokenId[tok.id] = { position: idx + 1, ...range };
    });

    const activeToken =
      tokens.find((t) => t.id === session.currentTokenId) ??
      tokens.find((t) => t.status === "IN_CONSULTATION" || t.status === "CALLED") ??
      null;

    return {
      etag: buildQueueEtag(session.id, session.version, verified.role.toLowerCase()),
      version: session.version,
      maxConsecutiveOnsite,
      session: {
        id: session.id,
        serviceDateLocal: session.serviceDateLocal,
        timezone: session.timezone,
        status: session.status,
        tokenPrefix: session.tokenPrefix,
        lastTokenSeq: session.lastTokenSeq,
        avgConsultSeconds: session.avgConsultSeconds,
        delayMinutes: session.delayMinutes,
        consecutiveOnsiteServed: session.consecutiveOnsiteServed,
        department: session.department,
        doctor: session.doctor,
        room: session.room,
      },
      activeToken: activeToken
        ? {
            id: activeToken.id,
            tokenDisplay: activeToken.tokenDisplay,
            status: activeToken.status,
            priorityBand: activeToken.priorityBand,
            isEmergency: activeToken.isEmergency,
            patient: activeToken.patient,
          }
        : null,
      waitingOrdered: waitingOrdered.map((t) => ({
        id: t.id,
        tokenSeq: t.tokenSeq,
        tokenDisplay: t.tokenDisplay,
        status: t.status,
        channel: t.channel,
        visitType: t.visitType,
        priorityBand: t.priorityBand,
        isEmergency: t.isEmergency,
        checkedInAt: t.checkedInAt,
        patient: t.patient,
        eta: etaByTokenId[t.id],
      })),
      issuedTokens: tokens
        .filter((t) => t.status === "ISSUED" || t.status === "CHECKED_IN")
        .map((t) => ({
          id: t.id,
          tokenSeq: t.tokenSeq,
          tokenDisplay: t.tokenDisplay,
          status: t.status,
          channel: t.channel,
          visitType: t.visitType,
          priorityBand: t.priorityBand,
          patient: t.patient,
        })),
      onHoldTokens: tokens
        .filter((t) => t.status === "ON_HOLD")
        .map((t) => ({
          id: t.id,
          tokenSeq: t.tokenSeq,
          tokenDisplay: t.tokenDisplay,
          status: t.status,
          channel: t.channel,
          visitType: t.visitType,
          priorityBand: t.priorityBand,
          isEmergency: t.isEmergency,
          patient: t.patient,
        })),
      counts: {
        issued: tokens.filter((t) => t.status === "ISSUED").length,
        waiting: waiting.length,
        onHold: tokens.filter((t) => t.status === "ON_HOLD").length,
        inConsultation: tokens.filter((t) => t.status === "IN_CONSULTATION").length,
        completed: tokens.filter((t) => t.status === "COMPLETED").length,
        noShow: tokens.filter((t) => t.status === "NO_SHOW").length,
        cancelled: tokens.filter((t) => t.status === "CANCELLED").length,
      },
    };
  });
}

/**
 * Zero-PII public token status tracker via SHA-256 hash of opaque QR access code.
 * Never returns patient name, phone, UHID, patientId, appointmentId, or diagnosis.
 */
export async function getPublicTokenTrackerByCode(rawCode: string) {
  const codeHash = hashOpaqueToken(rawCode);
  const rows = await prisma.$queryRaw<
    Array<{
      token_id: string;
      organization_id: string;
      facility_id: string;
      facility_code: string;
      facility_name: string;
      department_id: string;
      department_name: string;
      doctor_name: string;
      room_code: string | null;
      queue_session_id: string;
      token_seq: number;
      token_display: string;
      status: QueueTokenStatus;
      priority_band: QueuePriorityBand;
      is_emergency: boolean;
      checked_in_at: Date | null;
      service_date_local: string;
      slot_start_at: Date;
      slot_end_at: Date;
      session_version: number;
      avg_consult_seconds: number;
      delay_minutes: number;
      current_token_id: string | null;
    }>
  >`SELECT * FROM public.resolve_queue_token_by_code(${codeHash})`;

  const row = rows[0];
  if (!row) return null;

  const tenant = { organizationId: row.organization_id, facilityId: row.facility_id };
  return withTenantRead(tenant, async (tx) => {
    const session = await tx.queueSession.findUnique({
      where: { id: row.queue_session_id },
      select: { consecutiveOnsiteServed: true, version: true },
    });
    const currentTok = row.current_token_id
      ? await tx.queueToken.findUnique({
          where: { id: row.current_token_id },
          select: { tokenDisplay: true },
        })
      : null;
    const waitingRows = await tx.queueToken.findMany({
      where: { queueSessionId: row.queue_session_id, status: "WAITING" },
      select: {
        id: true,
        tokenSeq: true,
        priorityBand: true,
        isEmergency: true,
        checkedInAt: true,
        createdAt: true,
      },
    });
    const maxConsecutiveOnsite = await resolveMaxConsecutiveOnsite(tx, row.department_id);

    const ordered = rankWaitingQueue(
      waitingRows,
      maxConsecutiveOnsite,
      session?.consecutiveOnsiteServed ?? 0
    );
    const idx = ordered.findIndex((t) => t.id === row.token_id);
    const peopleAhead = row.status === "WAITING" && idx >= 0 ? idx : 0;
    const eta =
      row.status === "WAITING"
        ? computeEtaRangeMinutes(peopleAhead, row.avg_consult_seconds, row.delay_minutes)
        : null;

    return {
      etag: buildQueueEtag(row.queue_session_id, session?.version ?? row.session_version, `tok-${row.token_seq}`),
      facilityCode: row.facility_code,
      facilityName: row.facility_name,
      departmentName: row.department_name,
      doctorName: row.doctor_name,
      roomCode: row.room_code,
      serviceDateLocal: row.service_date_local,
      slotStartAt: row.slot_start_at.toISOString(),
      slotEndAt: row.slot_end_at.toISOString(),
      tokenDisplay: row.token_display,
      status: row.status,
      currentTokenDisplay: currentTok?.tokenDisplay ?? null,
      peopleAhead: row.status === "WAITING" ? peopleAhead : null,
      etaMinMinutes: eta?.minMinutes ?? null,
      etaMaxMinutes: eta?.maxMinutes ?? null,
      delayMinutes: row.delay_minutes,
      version: session?.version ?? row.session_version,
    };
  });
}

/**
 * Zero-PHI waiting-room TV board endpoint (`Cache-Control: public, s-maxage=2`).
 * Strictly emits token numbers, doctor/department/room codes, and counts only.
 */
export async function getPublicFacilityDisplayBoard(facilityCode: string) {
  const rows = await prisma.$queryRaw<
    Array<{
      organization_id: string;
      facility_id: string;
      facility_code: string;
      facility_name: string;
      timezone: string;
    }>
  >`SELECT * FROM public.resolve_active_facility_by_code(${facilityCode})`;

  const fac = rows[0];
  if (!fac) return null;

  const tenant = { organizationId: fac.organization_id, facilityId: fac.facility_id };
  const tz = assertIanaTimezone(fac.timezone);
  const todayLocal = getLocalDateKey(new Date(), tz);

  return withTenantRead(tenant, async (tx) => {
    const facMeta = await tx.facility.findUnique({
      where: { id: fac.facility_id },
      select: { announcement: true },
    });
    const sessions = await tx.queueSession.findMany({
      where: {
        organizationId: fac.organization_id,
        facilityId: fac.facility_id,
        serviceDateLocal: todayLocal,
        status: { in: ["OPEN", "PAUSED"] },
      },
      orderBy: [{ department: { name: "asc" } }, { doctor: { name: "asc" } }],
      select: {
        id: true,
        departmentId: true,
        status: true,
        version: true,
        currentTokenId: true,
        consecutiveOnsiteServed: true,
        delayMinutes: true,
        department: { select: { name: true, code: true } },
        doctor: { select: { name: true } },
        room: { select: { code: true } },
      },
    });

    const sessionIds = sessions.map((s) => s.id);
    const tokens =
      sessionIds.length > 0
        ? await tx.queueToken.findMany({
            where: {
              organizationId: fac.organization_id,
              facilityId: fac.facility_id,
              queueSessionId: { in: sessionIds },
              status: { in: ["WAITING", "CALLED", "IN_CONSULTATION"] },
            },
            select: {
              id: true,
              queueSessionId: true,
              tokenDisplay: true,
              tokenSeq: true,
              status: true,
              priorityBand: true,
              isEmergency: true,
              checkedInAt: true,
              createdAt: true,
            },
          })
        : [];

    const maxVersionSum = sessions.reduce((acc, s) => acc + s.version, 0);
    const boards = [];
    for (const s of sessions) {
      const sTokens = tokens.filter((t) => t.queueSessionId === s.id);
      const currentTok =
        sTokens.find((t) => t.id === s.currentTokenId) ??
        sTokens.find((t) => t.status === "CALLED" || t.status === "IN_CONSULTATION") ??
        null;
      const waiting = sTokens.filter((t) => t.status === "WAITING");
      const maxCap = await resolveMaxConsecutiveOnsite(tx, s.departmentId);
      const nextUp = rankWaitingQueue(waiting, maxCap, s.consecutiveOnsiteServed)
        .slice(0, 3)
        .map((t) => t.tokenDisplay);

      boards.push({
        departmentCode: s.department.code,
        departmentName: s.department.name,
        doctorName: s.doctor.name,
        roomCode: s.room?.code ?? null,
        status: s.status,
        delayMinutes: s.delayMinutes,
        nowServing: currentTok?.tokenDisplay ?? null,
        nextTokens: nextUp,
        waitingCount: waiting.length,
      });
    }

    return {
      etag: buildQueueEtag(fac.facility_id, maxVersionSum, todayLocal),
      facilityCode: fac.facility_code,
      facilityName: fac.facility_name,
      announcement: facMeta?.announcement ?? null,
      timezone: tz,
      serviceDateLocal: todayLocal,
      boards,
    };
  });
}

export const DEFAULT_CALLED_AUTO_HOLD_MINUTES = 10;

export function resolveCalledAutoHoldMinutes(): number {
  const raw = Number(process.env.QUEUE_CALLED_HOLD_MINUTES);
  if (!Number.isFinite(raw) || raw < 2) return DEFAULT_CALLED_AUTO_HOLD_MINUTES;
  return Math.min(120, Math.floor(raw));
}

/**
 * Escalates unattended `CALLED` queue tokens past `timeoutMinutes` to `ON_HOLD` (E3-B #15)
 * so an abandoned call cannot permanently stall a doctor's queue session.
 * Uses `ON_HOLD` (never destructive `NO_SHOW`) to preserve slot capacity and patient safety.
 * Strict canonical lock order: QueueSession -> Appointment -> QueueToken.
 */
export async function sweepStaleCalledTokens(
  tenant: { organizationId: string; facilityId: string },
  actorUserId: string | null,
  timeoutMinutes = resolveCalledAutoHoldMinutes(),
  batchSize = 50,
  deadlineAt?: number
): Promise<{ heldCount: number; skipped: number }> {
  const safeTimeoutRaw = Number.isFinite(timeoutMinutes)
    ? timeoutMinutes
    : resolveCalledAutoHoldMinutes();
  const safeBatchRaw = Number.isFinite(batchSize) ? batchSize : 50;
  const safeMinutes = Math.max(2, Math.min(120, Math.floor(safeTimeoutRaw)));
  const safeLimit = Math.max(1, Math.min(200, Math.floor(safeBatchRaw)));
  let heldCount = 0;
  let skipped = 0;
  const seenIds: string[] = [];

  for (let i = 0; i < safeLimit; i++) {
    if (deadlineAt !== undefined && Date.now() >= deadlineAt) break;

    const excludeClause =
      seenIds.length > 0
        ? Prisma.sql`AND NOT (qt."id" = ANY(${seenIds}::text[]))`
        : Prisma.empty;

    const candidate = await withTenantRead(tenant, async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{ id: string; queueSessionId: string; appointmentId: string }>
      >`
        SELECT qt."id", qt."queueSessionId", qt."appointmentId"
        FROM "QueueToken" qt
        WHERE qt."organizationId" = ${tenant.organizationId}
          AND qt."facilityId" = ${tenant.facilityId}
          AND qt."status" = 'CALLED'
          AND qt."calledAt" IS NOT NULL
          AND qt."calledAt" <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - make_interval(mins => ${safeMinutes})
          ${excludeClause}
        ORDER BY qt."calledAt" ASC
        LIMIT 1
      `;
      return rows[0] ?? null;
    });
    if (!candidate) break;
    seenIds.push(candidate.id);

    try {
      const transitioned = await withTenantTransaction(tenant, async (tx) => {
        await lockQueueSessionForUpdate(tx, candidate.queueSessionId);
        await lockAppointmentForUpdate(tx, candidate.appointmentId);
        await lockQueueTokenForUpdate(tx, candidate.id);

        const fresh = await tx.$queryRaw<
          Array<{ id: string; status: string; tokenDisplay: string; calledAt: Date | null; stale: boolean }>
        >`
          SELECT qt."id", qt."status"::text AS "status", qt."tokenDisplay", qt."calledAt",
                 (qt."calledAt" <= (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - make_interval(mins => ${safeMinutes})) AS "stale"
          FROM "QueueToken" qt
          WHERE qt."id" = ${candidate.id}
            AND qt."organizationId" = ${tenant.organizationId}
            AND qt."facilityId" = ${tenant.facilityId}
        `;
        const tok = fresh[0];
        if (!tok || tok.status !== "CALLED" || !tok.calledAt || !tok.stale) {
          return false;
        }

        const session = await tx.queueSession.findUniqueOrThrow({
          where: { id: candidate.queueSessionId },
          select: { id: true, currentTokenId: true },
        });
        const reason = `Auto-held: unattended call exceeded ${safeMinutes}m`;

        await tx.queueToken.update({
          where: { id: tok.id },
          data: { status: "ON_HOLD" },
        });
        await tx.queueSession.update({
          where: { id: session.id },
          data: {
            ...(session.currentTokenId === tok.id ? { currentTokenId: null } : {}),
            version: { increment: 1 },
          },
        });
        await tx.queueEvent.create({
          data: {
            organizationId: tenant.organizationId,
            facilityId: tenant.facilityId,
            queueSessionId: session.id,
            tokenId: tok.id,
            eventType: "HELD",
            fromStatus: "CALLED",
            toStatus: "ON_HOLD",
            actorUserId,
            reason,
            metadata: { source: "CALLED_AUTO_HOLD", timeoutMinutes: safeMinutes },
          },
        });
        await tx.auditLog.create({
          data: {
            organizationId: tenant.organizationId,
            facilityId: tenant.facilityId,
            actorUserId,
            action: "QUEUE_TOKEN_AUTO_HELD",
            entityType: "QueueToken",
            entityId: tok.id,
            details: {
              queueSessionId: session.id,
              tokenDisplay: tok.tokenDisplay,
              timeoutMinutes: safeMinutes,
              source: "CALLED_AUTO_HOLD",
            },
          },
        });
        return true;
      });
      if (transitioned) heldCount += 1;
      else skipped += 1;
    } catch (error) {
      skipped += 1;
      const rawCode =
        error && typeof error === "object" && "code" in error && typeof error.code === "string"
          ? error.code
          : error instanceof Error
            ? error.name
            : "UNKNOWN";
      const errCode = /^[A-Z0-9_.-]{1,40}$/i.test(rawCode) ? rawCode : "UNKNOWN";
      console.warn(
        "[CALLED_AUTO_HOLD_SKIPPED]",
        JSON.stringify({
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          tokenId: candidate.id,
          code: errCode,
        })
      );
    }
  }

  return { heldCount, skipped };
}
