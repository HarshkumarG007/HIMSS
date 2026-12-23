import type { Gender, Prisma, QueueTokenStatus, VisitType } from "@/generated/prisma/client";
import { prisma, withTenantRead, withTenantTransaction } from "@/lib/prisma";
import {
  lockAppointmentForUpdate,
  lockPatientForShare,
  lockPatientIdentity,
  lockQueueSessionForUpdate,
  lockQueueTokenForUpdate,
  lockSlotInstanceForUpdate,
} from "@/lib/db-locks";
import {
  badRequest,
  conflict,
  forbidden,
  notFound,
  unauthorized,
  unprocessable,
} from "@/lib/errors";
import { getIstYear } from "@/lib/ist";
import type { AuthenticatedKioskDevice } from "@/lib/kiosk-auth";
import { getNotificationProvider } from "@/lib/notification-provider";
import { hashPhoneHmac, maskPhoneNumber } from "@/lib/otp-crypto";
import { normalizeCanonicalName, normalizeCanonicalPhone } from "@/lib/patient-identity";
import {
  consumeOtpChallengeInTx,
  issueOtpChallenge,
  verifyOtpChallengeInTx,
} from "@/services/otp-service";
import { recordNotificationConsentInTx } from "@/services/notification-consent-service";
import {
  assertTokenTransitionAllowed,
  hashOpaqueToken,
  isReleasableTerminalStatus,
} from "@/lib/queue-policy";
import { assertPermission, type AuthenticatedUser } from "@/lib/rbac";
import { enforceActorRateLimit, enforceClientIpRateLimit } from "@/lib/rate-limit";
import { requireTenantContext } from "@/lib/tenant";
import { assertIanaTimezone, getLocalDateKey } from "@/lib/timezone";
import { formatUhid, nextUhidSequence } from "@/lib/uhid";
import { issueTokenForSlot, issueTokenForSlotInTx, withRetryableQueueTx } from "./queue-service";

interface ActiveFacilityRow {
  organization_id: string;
  facility_id: string;
  facility_code: string;
  facility_name: string;
  timezone: string;
}

async function resolveFacilityOrThrow(facilityCode: string): Promise<ActiveFacilityRow> {
  const rows = await prisma.$queryRaw<ActiveFacilityRow[]>`
    SELECT * FROM public.resolve_active_facility_by_code(${facilityCode})
  `;
  if (!rows[0]) {
    throw notFound("Active hospital facility code not found");
  }
  return rows[0];
}

function rejectIfHoneypotFilled(honeypot: string | undefined): void {
  if (honeypot && honeypot.trim().length > 0) {
    throw badRequest("Request rejected by anti-automation guard");
  }
}

function slotBucketDecrement(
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
    default:
      return { sharedBooked: Math.max(0, slot.sharedBooked - 1) };
  }
}

/**
 * Controlled self-service patient matching (ADR-030 / Slice D):
 *  - Exact (canonicalName, canonicalPhone) match -> link silently (zero clinical records returned).
 *  - Same canonicalPhone with different canonicalName -> NEVER auto-merge; return flag so
 *    AuditLog commits cleanly outside the thrown 409 STAFF_VERIFICATION_REQUIRED error.
 *  - No match -> create a new Patient record inside the facility tenant transaction.
 */
async function matchOrCreatePatientInTx(
  tx: Prisma.TransactionClient,
  tenant: { organizationId: string; facilityId: string },
  input: {
    fullName: string;
    phone: string;
    ageYears: number;
    gender: Gender;
  },
  source: "KIOSK" | "REMOTE_GUEST",
  kioskDeviceId?: string | null
): Promise<{ status: "MATCHED" | "CREATED"; patientId: string } | { status: "NEEDS_REVIEW" }> {
  const canonicalName = normalizeCanonicalName(input.fullName);
  const canonicalPhone = normalizeCanonicalPhone(input.phone);
  if (!canonicalName || !canonicalPhone) {
    throw unprocessable("Valid patient name and mobile number are required");
  }

  await lockPatientIdentity(tx, canonicalName, canonicalPhone, tenant);

  const exact = await tx.patient.findFirst({
    where: {
      organizationId: tenant.organizationId,
      facilityId: tenant.facilityId,
      canonicalName,
      canonicalPhone,
      mergedIntoPatientId: null,
    },
    orderBy: { createdAt: "asc" },
    select: { id: true, mergedIntoPatientId: true },
  });
  if (exact) {
    await lockPatientForShare(tx, tenant, exact.id);
    const lockedExact = await tx.patient.findFirst({
      where: { id: exact.id, organizationId: tenant.organizationId, facilityId: tenant.facilityId },
      select: { id: true, mergedIntoPatientId: true },
    });
    if (lockedExact && !lockedExact.mergedIntoPatientId) {
      return { status: "MATCHED" as const, patientId: lockedExact.id };
    }
    if (lockedExact?.mergedIntoPatientId) {
      const primaryId = lockedExact.mergedIntoPatientId;
      // Enforce ascending lock order (E-M12): never request a smaller Patient ID while holding exact.id.
      if (primaryId < exact.id) {
        throw conflict(
          "Patient record was merged concurrently; please retry",
          "PATIENT_MERGED"
        );
      }
      await lockPatientForShare(tx, tenant, primaryId);
      const primary = await tx.patient.findFirst({
        where: {
          id: primaryId,
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          mergedIntoPatientId: null,
        },
        select: { id: true },
      });
      if (primary) {
        return { status: "MATCHED" as const, patientId: primary.id };
      }
      return { status: "NEEDS_REVIEW" as const };
    }
  }

  const mergedExact = await tx.patient.findFirst({
    where: {
      organizationId: tenant.organizationId,
      facilityId: tenant.facilityId,
      canonicalName,
      canonicalPhone,
      mergedIntoPatientId: { not: null },
    },
    orderBy: { createdAt: "asc" },
    select: { id: true, mergedIntoPatientId: true },
  });
  if (mergedExact?.mergedIntoPatientId) {
    const pair = [mergedExact.id, mergedExact.mergedIntoPatientId].sort();
    for (const pid of pair) {
      await lockPatientForShare(tx, tenant, pid);
    }
    const primary = await tx.patient.findFirst({
      where: {
        id: mergedExact.mergedIntoPatientId,
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        mergedIntoPatientId: null,
      },
      select: { id: true },
    });
    if (primary) {
      return { status: "MATCHED" as const, patientId: primary.id };
    }
    return { status: "NEEDS_REVIEW" as const };
  }

  const samePhone = await tx.patient.findFirst({
    where: {
      organizationId: tenant.organizationId,
      facilityId: tenant.facilityId,
      canonicalPhone,
    },
    select: { id: true },
  });
  if (samePhone) {
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: null,
        action: "SELF_SERVICE_DUPLICATE_FLAGGED",
        entityType: "Patient",
        entityId: samePhone.id,
        details: {
          source,
          kioskDeviceId: kioskDeviceId ?? null,
          phoneHash: hashPhoneHmac(canonicalPhone, "audit_dup_phone"),
        },
      },
    });
    return { status: "NEEDS_REVIEW" as const };
  }

  const year = getIstYear();
  const seq = await nextUhidSequence(tx, year);
  const uhid = formatUhid(year, seq);
  const created = await tx.patient.create({
    data: {
      organizationId: tenant.organizationId,
      facilityId: tenant.facilityId,
      uhid,
      fullName: input.fullName.trim(),
      canonicalName,
      ageYears: input.ageYears,
      gender: input.gender,
      phone: input.phone.trim(),
      canonicalPhone,
      address: "To be verified at Reception",
      emergencyContactName: "To be provided at Reception",
      emergencyContactPhone: input.phone.trim(),
    },
    select: { id: true },
  });

  await tx.auditLog.create({
    data: {
      organizationId: tenant.organizationId,
      facilityId: tenant.facilityId,
      actorUserId: null,
      action: "SELF_SERVICE_PATIENT_CREATED",
      entityType: "Patient",
      entityId: created.id,
      details: {
        source,
        kioskDeviceId: kioskDeviceId ?? null,
        uhid,
      },
    },
  });
  return { status: "CREATED" as const, patientId: created.id };
}

async function matchOrCreatePatient(
  tenant: { organizationId: string; facilityId: string },
  input: {
    fullName: string;
    phone: string;
    ageYears: number;
    gender: Gender;
  },
  source: "KIOSK" | "REMOTE_GUEST",
  kioskDeviceId?: string | null
): Promise<{ patientId: string; matchOutcome: "MATCHED" | "CREATED" }> {
  const outcome = await withTenantTransaction(tenant, (tx) =>
    matchOrCreatePatientInTx(tx, tenant, input, source, kioskDeviceId)
  );

  if (outcome.status === "NEEDS_REVIEW") {
    throw conflict(
      "A record with this mobile number already exists under a different name. Please visit the Reception Desk for safe verification.",
      "STAFF_VERIFICATION_REQUIRED"
    );
  }
  return { patientId: outcome.patientId, matchOutcome: outcome.status };
}

async function listAvailableSlotsForFacility(
  fac: {
    organization_id: string;
    facility_id: string;
    facility_code: string;
    facility_name: string;
    timezone: string;
  },
  params: {
    date?: string;
    departmentId?: string;
    doctorId?: string;
  }
) {
  const tz = assertIanaTimezone(fac.timezone);
  const serviceDateLocal =
    params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date.trim())
      ? params.date.trim()
      : getLocalDateKey(new Date(), tz);

  return withTenantRead(
    { organizationId: fac.organization_id, facilityId: fac.facility_id },
    async (tx) => {
      const departments = await tx.department.findMany({
        where: { organizationId: fac.organization_id, facilityId: fac.facility_id, active: true },
        orderBy: { name: "asc" },
        select: { id: true, code: true, name: true },
      });
      const doctors = await tx.doctor.findMany({
        where: { organizationId: fac.organization_id, facilityId: fac.facility_id, active: true },
        orderBy: { name: "asc" },
        select: { id: true, name: true, speciality: true, departmentId: true, department: true },
      });
      const rawSlots = await tx.slotInstance.findMany({
        where: {
          organizationId: fac.organization_id,
          facilityId: fac.facility_id,
          serviceDateLocal,
          status: "OPEN",
          ...(params.departmentId ? { departmentId: params.departmentId } : {}),
          ...(params.doctorId ? { doctorId: params.doctorId } : {}),
        },
        orderBy: [{ startAt: "asc" }, { doctorId: "asc" }],
        select: {
          id: true,
          departmentId: true,
          doctorId: true,
          serviceDateLocal: true,
          startAt: true,
          endAt: true,
          effectiveCapacity: true,
          onsiteBooked: true,
          followupBooked: true,
          remoteBooked: true,
          sharedBooked: true,
          department: { select: { id: true, code: true, name: true } },
          doctor: { select: { id: true, name: true, speciality: true } },
          room: { select: { code: true } },
        },
      });

      const slotIds = rawSlots.map((s) => s.id);
      const offeredBySlot = new Map<string, number>();
      if (slotIds.length > 0) {
        const groupedOffers = await tx.waitlistEntry.groupBy({
          by: ["offeredSlotId"],
          where: {
            organizationId: fac.organization_id,
            facilityId: fac.facility_id,
            offeredSlotId: { in: slotIds },
            status: "OFFERED",
            offerExpiresAt: { gt: new Date() },
          },
          _count: { _all: true },
        });
        for (const g of groupedOffers) {
          if (g.offeredSlotId) offeredBySlot.set(g.offeredSlotId, g._count._all);
        }
      }

      const slots = rawSlots
        .map((s) => {
          const used = s.onsiteBooked + s.followupBooked + s.remoteBooked + s.sharedBooked;
          const held = offeredBySlot.get(s.id) ?? 0;
          return {
            id: s.id,
            departmentId: s.departmentId,
            doctorId: s.doctorId,
            serviceDateLocal: s.serviceDateLocal,
            startAt: s.startAt.toISOString(),
            endAt: s.endAt.toISOString(),
            remainingSeats: Math.max(0, s.effectiveCapacity - used - held),
            effectiveCapacity: s.effectiveCapacity,
            department: s.department,
            doctor: s.doctor,
            roomCode: s.room?.code ?? null,
          };
        })
        .filter((s) => s.remainingSeats > 0);

      return {
        facilityCode: fac.facility_code,
        facilityName: fac.facility_name,
        timezone: tz,
        serviceDateLocal,
        departments,
        doctors,
        slots,
      };
    }
  );
}

export async function listPublicAvailableSlots(params: {
  facilityCode: string;
  date?: string;
  departmentId?: string;
  doctorId?: string;
}) {
  const fac = await resolveFacilityOrThrow(params.facilityCode);
  return listAvailableSlotsForFacility(fac, params);
}

export async function listKioskSlots(
  device: AuthenticatedKioskDevice,
  date?: string
) {
  const fac = await withTenantRead(
    { organizationId: device.organizationId, facilityId: device.facilityId },
    (tx) =>
      tx.facility.findFirstOrThrow({
        where: { id: device.facilityId, organizationId: device.organizationId },
        select: { code: true, name: true, timezone: true },
      })
  );
  // Query directly by authenticated (organizationId, facilityId) — NEVER re-resolve via colliding global code!
  return listAvailableSlotsForFacility(
    {
      organization_id: device.organizationId,
      facility_id: device.facilityId,
      facility_code: fac.code,
      facility_name: fac.name,
      timezone: fac.timezone,
    },
    {
      date,
      departmentId: device.departmentId ?? undefined,
    }
  );
}

export async function sendGuestVerificationChallenge(
  ip: string,
  input: { facilityCode: string; phone: string; honeypot?: string }
) {
  rejectIfHoneypotFilled(input.honeypot);
  const canonicalPhone = normalizeCanonicalPhone(input.phone);
  const phoneHash = hashPhoneHmac(canonicalPhone).slice(0, 24);
  await enforceClientIpRateLimit(ip, "guest_otp_ip", 20, 10 * 60_000);
  await enforceActorRateLimit(phoneHash, "guest_otp_phone", 6, 10 * 60_000);

  const fac = await resolveFacilityOrThrow(input.facilityCode);
  return issueOtpChallenge(
    { organizationId: fac.organization_id, facilityId: fac.facility_id },
    {
      phone: canonicalPhone,
      purpose: "GUEST_BOOKING",
      facilityCode: fac.facility_code,
    }
  );
}

export async function bookRemoteGuestAppointment(
  ip: string,
  input: {
    facilityCode: string;
    slotId: string;
    fullName: string;
    phone: string;
    ageYears: number;
    gender: Gender;
    visitType: VisitType;
    reason: string;
    challengeId: string;
    verificationCode: string;
    smsConsent?: boolean;
    whatsappConsent?: boolean;
    idempotencyKey?: string;
    honeypot?: string;
  }
) {
  rejectIfHoneypotFilled(input.honeypot);
  const canonicalPhone = normalizeCanonicalPhone(input.phone);
  const guestRefHash = hashPhoneHmac(canonicalPhone, "guest_ref");
  const ratePhoneKey = hashPhoneHmac(canonicalPhone).slice(0, 24);

  await enforceClientIpRateLimit(ip, "guest_book_ip", 25, 10 * 60_000);
  await enforceActorRateLimit(ratePhoneKey, "guest_book_phone", 8, 10 * 60_000);

  const fac = await resolveFacilityOrThrow(input.facilityCode);
  const tenant = { organizationId: fac.organization_id, facilityId: fac.facility_id };

  // Single atomic transaction (E-H03):
  //   OtpChallenge FOR UPDATE -> guest_cap advisory lock -> idempotency replay check
  //   -> active booking cap check -> matchOrCreatePatientInTx -> issueTokenForSlotInTx
  //   -> consumeOtpChallengeInTx -> recordNotificationConsentInTx.
  // Failed OTP attempts & duplicate-flag audits return (never throw inside tx) so they COMMIT,
  // while SLOT_FULL / cap errors roll back leaving OTP unconsumed and consent untouched.
  const txOutcome = await withRetryableQueueTx(() =>
    withTenantTransaction(tenant, async (tx) => {
      const otpCheck = await verifyOtpChallengeInTx(tx, tenant, {
        challengeId: input.challengeId,
        phone: canonicalPhone,
        code: input.verificationCode,
        purpose: "GUEST_BOOKING",
        allowConsumedMatch: Boolean(input.idempotencyKey?.trim()),
      });
      if (!otpCheck.ok) {
        return { kind: "OTP_INVALID" as const };
      }

      const capLockKey = `guest_cap:${tenant.facilityId}:${guestRefHash}`;
      await tx.$queryRaw`
        SELECT 1 AS locked
        FROM (SELECT pg_advisory_xact_lock(hashtextextended(${capLockKey}, 0))) AS _cap_lock
      `;

      const cleanIdemKey = input.idempotencyKey?.trim() || null;
      if (cleanIdemKey) {
        const prior = await tx.appointment.findUnique({
          where: {
            facilityId_idempotencyKey: {
              facilityId: tenant.facilityId,
              idempotencyKey: cleanIdemKey,
            },
          },
          include: {
            queueToken: true,
            patient: { select: { canonicalName: true } },
          },
        });
        if (prior) {
          if (
            prior.guestRefHash !== guestRefHash ||
            prior.slotId !== input.slotId ||
            prior.visitType !== input.visitType ||
            prior.reason !== input.reason.trim() ||
            prior.patient.canonicalName !== normalizeCanonicalName(input.fullName)
          ) {
            throw conflict(
              "Idempotency key was already used for a different guest booking",
              "IDEMPOTENCY_KEY_MISMATCH"
            );
          }
          if (!prior.queueToken) {
            throw conflict("Prior appointment exists without queue token", "INCOMPLETE_PRIOR_TOKEN");
          }
          const meta = await tx.slotInstance.findUnique({
            where: { id: prior.queueToken.slotId },
            select: {
              serviceDateLocal: true,
              startAt: true,
              endAt: true,
              department: { select: { name: true } },
              doctor: { select: { name: true } },
              room: { select: { code: true } },
            },
          });
          return {
            kind: "OK" as const,
            replayed: true,
            token: prior.queueToken,
            accessCodeOnce: null as string | null,
            meta,
            provider: otpCheck.provider,
            isDemoStub: otpCheck.isDemoStub,
          };
        }
      }

      if (otpCheck.alreadyConsumed) {
        return { kind: "OTP_INVALID" as const };
      }

      // Canonical lock order (E-H03 / E-M12): lock SlotInstance BEFORE Patient FOR SHARE
      // inside matchOrCreatePatientInTx, matching staff/kiosk/waitlist issueTokenForSlot.
      await lockSlotInstanceForUpdate(tx, input.slotId);

      const slot = await tx.slotInstance.findFirst({
        where: {
          id: input.slotId,
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
        },
        select: { departmentId: true },
      });
      const deptPol = slot
        ? await tx.priorityPolicy.findFirst({
            where: {
              organizationId: tenant.organizationId,
              facilityId: tenant.facilityId,
              departmentId: slot.departmentId,
              active: true,
            },
            select: { maxActiveGuestBookingsPerPhone: true },
          })
        : null;
      const facPol = !deptPol
        ? await tx.priorityPolicy.findFirst({
            where: {
              organizationId: tenant.organizationId,
              facilityId: tenant.facilityId,
              departmentId: null,
              active: true,
            },
            select: { maxActiveGuestBookingsPerPhone: true },
          })
        : null;
      const maxActive =
        deptPol?.maxActiveGuestBookingsPerPhone ??
        facPol?.maxActiveGuestBookingsPerPhone ??
        2;

      const activeCount = await tx.appointment.count({
        where: {
          organizationId: tenant.organizationId,
          facilityId: tenant.facilityId,
          channel: "REMOTE_GUEST",
          guestRefHash,
          status: { in: ["BOOKED", "CONFIRMED", "CHECKED_IN"] },
        },
      });
      if (activeCount >= maxActive) {
        throw conflict(
          `Maximum active guest bookings (${maxActive}) reached for this mobile number`,
          "GUEST_BOOKING_CAP_REACHED"
        );
      }

      const matched = await matchOrCreatePatientInTx(
        tx,
        tenant,
        {
          fullName: input.fullName,
          phone: input.phone,
          ageYears: input.ageYears,
          gender: input.gender,
        },
        "REMOTE_GUEST"
      );
      if (matched.status === "NEEDS_REVIEW") {
        return { kind: "NEEDS_REVIEW" as const };
      }

      // Remote reservation MUST NOT auto-check-in into physical WAITING queue!
      const issued = await issueTokenForSlotInTx(
        tx,
        {
          slotId: input.slotId,
          patientId: matched.patientId,
          visitType: input.visitType,
          channel: "REMOTE_GUEST",
          reason: input.reason,
          idempotencyKey: cleanIdemKey ?? undefined,
        },
        {
          organizationId: fac.organization_id,
          facilityId: fac.facility_id,
          effectiveChannel: "REMOTE_GUEST",
          staffUserId: null,
          kioskDeviceId: null,
          guestRefHash,
          autoCheckIn: false,
        }
      );

      const consumed = await consumeOtpChallengeInTx(tx, tenant, otpCheck);
      if (!consumed) {
        throw conflict("Verification code was already used concurrently", "OTP_ALREADY_CONSUMED");
      }

      if (input.smsConsent !== undefined) {
        await recordNotificationConsentInTx(tx, tenant, {
          phone: canonicalPhone,
          channel: "SMS",
          optedIn: input.smsConsent,
          consentSource: "GUEST_BOOKING_FORM",
        });
      }
      if (input.whatsappConsent !== undefined) {
        await recordNotificationConsentInTx(tx, tenant, {
          phone: canonicalPhone,
          channel: "WHATSAPP",
          optedIn: input.whatsappConsent,
          consentSource: "GUEST_BOOKING_FORM",
        });
      }

      // E-H08: Transactional outbox rows inside booking TX (zero fire-and-forget drops on serverless).
      if (!issued.replayed) {
        const providerName = getNotificationProvider().name;
        const recipientMasked = maskPhoneNumber(canonicalPhone);
        const now = new Date();
        if (input.smsConsent === true) {
          await tx.notificationDelivery.create({
            data: {
              organizationId: tenant.organizationId,
              facilityId: tenant.facilityId,
              waitlistEntryId: null,
              channel: "SMS",
              template: "BOOKING_CONFIRMED",
              recipientMasked,
              provider: providerName,
              status: "PENDING",
              attempts: 0,
              maxAttempts: 5,
              nextRetryAt: now,
              idempotencyKey: `booking-confirm-sms-${issued.token.id}`,
            },
          });
        }
        if (input.whatsappConsent === true) {
          await tx.notificationDelivery.create({
            data: {
              organizationId: tenant.organizationId,
              facilityId: tenant.facilityId,
              waitlistEntryId: null,
              channel: "WHATSAPP",
              template: "BOOKING_CONFIRMED",
              recipientMasked,
              provider: providerName,
              status: "PENDING",
              attempts: 0,
              maxAttempts: 5,
              nextRetryAt: now,
              idempotencyKey: `booking-confirm-wa-${issued.token.id}`,
            },
          });
        }
      }

      const meta = await tx.slotInstance.findUnique({
        where: { id: issued.token.slotId },
        select: {
          serviceDateLocal: true,
          startAt: true,
          endAt: true,
          department: { select: { name: true } },
          doctor: { select: { name: true } },
          room: { select: { code: true } },
        },
      });

      return {
        kind: "OK" as const,
        replayed: issued.replayed,
        token: issued.token,
        accessCodeOnce: issued.accessCodeOnce,
        meta,
        provider: otpCheck.provider,
        isDemoStub: otpCheck.isDemoStub,
      };
    })
  );

  if (txOutcome.kind === "OTP_INVALID") {
    throw unauthorized("Invalid or expired verification code");
  }
  if (txOutcome.kind === "NEEDS_REVIEW") {
    throw conflict(
      "A record with this mobile number already exists under a different name. Please visit the Reception Desk for safe verification.",
      "STAFF_VERIFICATION_REQUIRED"
    );
  }

  const result = txOutcome;
  const meta = txOutcome.meta;

  return {
    replayed: result.replayed,
    tokenDisplay: result.token.tokenDisplay,
    status: result.token.status,
    accessCodeOnce: result.accessCodeOnce,
    facilityCode: fac.facility_code,
    facilityName: fac.facility_name,
    departmentName: meta?.department.name ?? "",
    doctorName: meta?.doctor.name ?? "",
    roomCode: meta?.room?.code ?? null,
    serviceDateLocal: meta?.serviceDateLocal ?? "",
    slotStartAt: meta?.startAt.toISOString() ?? "",
    slotEndAt: meta?.endAt.toISOString() ?? "",
    verificationMode: result.provider,
    isDemoVerificationStub: result.isDemoStub,
  };
}

export async function kioskRegisterAndIssueToken(
  device: AuthenticatedKioskDevice,
  input: {
    slotId: string;
    fullName: string;
    phone: string;
    ageYears: number;
    gender: Gender;
    visitType: VisitType;
    reason: string;
    idempotencyKey?: string;
  }
) {
  await enforceActorRateLimit(device.id, "kiosk_book", 60, 5 * 60_000);
  const tenant = { organizationId: device.organizationId, facilityId: device.facilityId };

  if (device.departmentId) {
    const slotDept = await withTenantRead(tenant, (tx) =>
      tx.slotInstance.findUnique({
        where: { id: input.slotId },
        select: { departmentId: true },
      })
    );
    if (!slotDept) throw notFound("Selected slot not found");
    if (slotDept.departmentId !== device.departmentId) {
      throw forbidden("Kiosk device is not authorized for this department");
    }
  }

  const { patientId } = await matchOrCreatePatient(
    tenant,
    {
      fullName: input.fullName,
      phone: input.phone,
      ageYears: input.ageYears,
      gender: input.gender,
    },
    "KIOSK",
    device.id
  );

  const result = await issueTokenForSlot(
    {
      slotId: input.slotId,
      patientId,
      visitType: input.visitType,
      channel: "KIOSK",
      reason: input.reason,
      autoCheckIn: true,
      idempotencyKey: input.idempotencyKey,
    },
    { kind: "KIOSK", device }
  );

  const meta = await withTenantRead(tenant, async (tx) => {
    const [fac, slot] = await Promise.all([
      tx.facility.findUnique({ where: { id: device.facilityId }, select: { code: true, name: true } }),
      tx.slotInstance.findUnique({
        where: { id: result.token.slotId },
        select: {
          serviceDateLocal: true,
          startAt: true,
          endAt: true,
          department: { select: { name: true } },
          doctor: { select: { name: true } },
          room: { select: { code: true } },
        },
      }),
    ]);
    return { fac, slot };
  });

  return {
    replayed: result.replayed,
    tokenDisplay: result.token.tokenDisplay,
    status: result.token.status,
    accessCodeOnce: result.accessCodeOnce,
    facilityCode: meta.fac?.code ?? "",
    facilityName: meta.fac?.name ?? "",
    departmentName: meta.slot?.department.name ?? "",
    doctorName: meta.slot?.doctor.name ?? "",
    roomCode: meta.slot?.room?.code ?? null,
    serviceDateLocal: meta.slot?.serviceDateLocal ?? "",
    slotStartAt: meta.slot?.startAt.toISOString() ?? "",
    slotEndAt: meta.slot?.endAt.toISOString() ?? "",
  };
}

export async function kioskCheckInByCode(
  device: AuthenticatedKioskDevice,
  rawCode: string
) {
  await enforceActorRateLimit(device.id, "kiosk_checkin", 60, 5 * 60_000);
  const codeHash = hashOpaqueToken(rawCode);
  const rows = await prisma.$queryRaw<
    Array<{
      token_id: string;
      organization_id: string;
      facility_id: string;
      department_id: string;
      queue_session_id: string;
      token_display: string;
      status: QueueTokenStatus;
    }>
  >`SELECT token_id, organization_id, facility_id, department_id, queue_session_id, token_display, status FROM public.resolve_queue_token_by_code(${codeHash})`;

  const row = rows[0];
  if (
    !row ||
    row.organization_id !== device.organizationId ||
    row.facility_id !== device.facilityId ||
    (device.departmentId && row.department_id !== device.departmentId)
  ) {
    throw notFound("Valid booking access code not found for this hospital kiosk");
  }

  return withTenantTransaction(
    { organizationId: device.organizationId, facilityId: device.facilityId },
    async (tx) => {
      const ref = await tx.queueToken.findUnique({
        where: { id: row.token_id },
        select: { id: true, queueSessionId: true, appointmentId: true },
      });
      if (!ref) throw notFound("Queue token not found");

      await lockQueueSessionForUpdate(tx, ref.queueSessionId);
      await lockAppointmentForUpdate(tx, ref.appointmentId);
      await lockQueueTokenForUpdate(tx, ref.id);

      const token = await tx.queueToken.findUniqueOrThrow({ where: { id: ref.id } });
      if (token.status === "WAITING") {
        return { tokenDisplay: token.tokenDisplay, status: token.status, alreadyCheckedIn: true };
      }
      assertTokenTransitionAllowed(token.status, "WAITING");

      const now = new Date();
      await tx.queueToken.update({
        where: { id: token.id },
        data: { status: "WAITING", checkedInAt: token.checkedInAt ?? now },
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
          organizationId: device.organizationId,
          facilityId: device.facilityId,
          queueSessionId: token.queueSessionId,
          tokenId: token.id,
          eventType: "CHECKED_IN",
          fromStatus: token.status,
          toStatus: "WAITING",
          actorKioskId: device.id,
        },
      });
      await tx.auditLog.create({
        data: {
          organizationId: device.organizationId,
          facilityId: device.facilityId,
          actorUserId: null,
          action: "KIOSK_TOKEN_CHECKED_IN",
          entityType: "QueueToken",
          entityId: token.id,
          details: { kioskDeviceId: device.id, tokenDisplay: token.tokenDisplay },
        },
      });

      return { tokenDisplay: token.tokenDisplay, status: "WAITING" as const, alreadyCheckedIn: false };
    }
  );
}

export async function cancelPublicTokenByCode(rawCode: string, ip: string) {
  await enforceClientIpRateLimit(ip, "guest_cancel_ip", 20, 10 * 60_000);
  const codeHash = hashOpaqueToken(rawCode);
  const rows = await prisma.$queryRaw<
    Array<{
      token_id: string;
      organization_id: string;
      facility_id: string;
      facility_code: string;
      token_display: string;
    }>
  >`SELECT token_id, organization_id, facility_id, facility_code, token_display FROM public.resolve_queue_token_by_code(${codeHash})`;

  const row = rows[0];
  if (!row) {
    throw notFound("Tracking code was not found, has expired, or was revoked");
  }

  return withTenantTransaction(
    { organizationId: row.organization_id, facilityId: row.facility_id },
    async (tx) => {
      const ref = await tx.queueToken.findUnique({
        where: { id: row.token_id },
        select: { id: true, slotId: true, queueSessionId: true, appointmentId: true },
      });
      if (!ref) throw notFound("Queue token not found");

      // Canonical Lock Order: SlotInstance -> QueueSession -> Appointment -> QueueToken
      await lockSlotInstanceForUpdate(tx, ref.slotId);
      await lockQueueSessionForUpdate(tx, ref.queueSessionId);
      await lockAppointmentForUpdate(tx, ref.appointmentId);
      await lockQueueTokenForUpdate(tx, ref.id);

      const token = await tx.queueToken.findUniqueOrThrow({ where: { id: ref.id } });
      if (token.status === "CANCELLED" || token.status === "NO_SHOW" || token.status === "COMPLETED") {
        throw conflict(`Token is already finalized as ${token.status}`, "TOKEN_ALREADY_FINALIZED");
      }
      assertTokenTransitionAllowed(token.status, "CANCELLED");

      const now = new Date();
      let releasedCapacity = false;
      if (!token.releasedAt && isReleasableTerminalStatus("CANCELLED")) {
        const slot = await tx.slotInstance.findUniqueOrThrow({ where: { id: ref.slotId } });
        await tx.slotInstance.update({
          where: { id: slot.id },
          data: slotBucketDecrement(token.effectiveQuotaBucket, slot),
        });
        releasedCapacity = true;
      }

      await tx.queueToken.update({
        where: { id: token.id },
        data: {
          status: "CANCELLED",
          cancelledAt: now,
          ...(releasedCapacity ? { releasedAt: now } : {}),
        },
      });
      await tx.appointment.update({
        where: { id: token.appointmentId },
        data: { status: "CANCELLED" },
      });
      const session = await tx.queueSession.findUniqueOrThrow({ where: { id: ref.queueSessionId } });
      await tx.queueSession.update({
        where: { id: session.id },
        data: {
          version: { increment: 1 },
          ...(session.currentTokenId === token.id ? { currentTokenId: null } : {}),
        },
      });
      await tx.queueEvent.create({
        data: {
          organizationId: row.organization_id,
          facilityId: row.facility_id,
          queueSessionId: ref.queueSessionId,
          tokenId: token.id,
          eventType: "CANCELLED",
          fromStatus: token.status,
          toStatus: "CANCELLED",
          reason: "Patient self-cancellation via tracking code",
        },
      });
      await tx.auditLog.create({
        data: {
          organizationId: row.organization_id,
          facilityId: row.facility_id,
          actorUserId: null,
          action: "PUBLIC_TOKEN_CANCELLED",
          entityType: "QueueToken",
          entityId: token.id,
          details: { tokenDisplay: token.tokenDisplay, releasedCapacity },
        },
      });

      return { tokenDisplay: token.tokenDisplay, status: "CANCELLED" as const, releasedCapacity };
    }
  );
}

export async function updateFacilityAnnouncement(
  announcement: string | null,
  actor: AuthenticatedUser
) {
  const verified = assertPermission(actor, "schedules:manage");
  const tenant = requireTenantContext(verified);
  return withTenantTransaction(tenant, async (tx) => {
    const updated = await tx.facility.update({
      where: { id: tenant.facilityId },
      data: { announcement: announcement?.trim() || null },
      select: { id: true, code: true, announcement: true },
    });
    await tx.auditLog.create({
      data: {
        organizationId: tenant.organizationId,
        facilityId: tenant.facilityId,
        actorUserId: verified.id,
        action: "FACILITY_ANNOUNCEMENT_UPDATED",
        entityType: "Facility",
        entityId: tenant.facilityId,
        details: { hasAnnouncement: Boolean(updated.announcement) },
      },
    });
    return updated;
  });
}
