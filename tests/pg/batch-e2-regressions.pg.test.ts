import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "@/lib/password";
import { hashPhoneHmac } from "@/lib/otp-crypto";
import type { AuthenticatedUser } from "@/lib/rbac";
import { saveConsultation } from "@/services/consultation-service";
import {
  getNotificationConsentStatusForPatient,
  recordNotificationConsent,
} from "@/services/notification-consent-service";
import {
  bookRemoteGuestAppointment,
  listPublicAvailableSlots,
  sendGuestVerificationChallenge,
} from "@/services/patient-access-service";
import {
  callNextToken,
  issueTokenForSlot,
  transitionQueueToken,
} from "@/services/queue-service";
import { updateSlotInstance } from "@/services/scheduling-service";
import {
  acceptWaitlistOffer,
  createWaitlistEntry,
  dispatchIdempotentWaitlistNotification,
  offerWaitlistVacancy,
  reconcileExternalNotificationDeliveries,
  recoverAndRetryNotifications,
} from "@/services/waitlist-service";
import { vi } from "vitest";
import { assertSafePgTestDatabaseUrl, createTestPrismaClient, futureLocalDate, futureSlotWindow } from "./pg-test-helper";

const e2WlDate = futureLocalDate(4);

assertSafePgTestDatabaseUrl();
const ownerPrisma = createTestPrismaClient({ max: 4 });

const tag = randomUUID().slice(0, 8);
const orgId = `org_e2_${tag}`;
const facId = `fac_e2_${tag}`;
const facCode = `E2${tag.slice(0, 6).toUpperCase()}`;
const depId = `dep_e2_${tag}`;
const ip = `127.8.2.${(parseInt(tag.slice(0, 2), 16) % 200) + 10}`;

let adminUser!: AuthenticatedUser;
let doctorUser!: AuthenticatedUser;
let doctorUserId = "";
let doctorId = "";
let slotCompleteId = "";
let slotWaitlistId = "";
let slotGuestId = "";

describe("Batch E2 — Real PostgreSQL Regressions (E-H05..E-H12a, E-M05, E-L01)", () => {
  beforeAll(async () => {
    const pwHash = await hashPassword("BatchE2Test@123");
    await ownerPrisma.$transaction(async (tx) => {
      await tx.organization.create({
        data: { id: orgId, slug: `e2-${tag}`, name: "Batch E2 Hospital" },
      });
      await tx.facility.create({
        data: { id: facId, organizationId: orgId, code: facCode, name: "E2 Main", timezone: "Asia/Kolkata" },
      });
      await tx.department.create({
        data: { id: depId, organizationId: orgId, facilityId: facId, code: "GEN", name: "General Medicine" },
      });

      const adm = await tx.user.create({
        data: { name: "E2 Admin", email: `e2.adm.${tag}@hims.test`, passwordHash: pwHash, role: "ADMIN" },
      });
      const docU = await tx.user.create({
        data: { name: "Dr. E2", email: `e2.doc.${tag}@hims.test`, passwordHash: pwHash, role: "DOCTOR" },
      });
      doctorUserId = docU.id;
      await tx.facilityMembership.createMany({
        data: [
          { userId: adm.id, organizationId: orgId, facilityId: facId, role: "ADMIN" },
          { userId: docU.id, organizationId: orgId, facilityId: facId, role: "DOCTOR" },
        ],
      });

      const doc = await tx.doctor.create({
        data: {
          organizationId: orgId,
          facilityId: facId,
          departmentId: depId,
          userId: docU.id,
          name: "Dr. E2 Clinician",
          department: "General Medicine",
          speciality: "Physician",
          phone: "+91-9000002200",
          email: `e2.docp.${tag}@hims.test`,
          availability: "Mon-Sat",
        },
      });
      doctorId = doc.id;

      await tx.priorityPolicy.create({
        data: {
          organizationId: orgId,
          facilityId: facId,
          maxConsecutiveOnsite: 2,
          maxActiveGuestBookingsPerPhone: 2,
        },
      });

      const base = {
        organizationId: orgId,
        facilityId: facId,
        departmentId: depId,
        doctorId: doc.id,
        timezone: "Asia/Kolkata",
        releaseAt: new Date("2020-01-01T00:00:00.000Z"),
        status: "OPEN" as const,
      };
      const wComplete = futureSlotWindow(3, 8, 30, 30);
      const wWaitlist = futureSlotWindow(4, 9, 30, 30);
      const wGuest = futureSlotWindow(5, 10, 30, 30);
      slotCompleteId = (
        await tx.slotInstance.create({
          data: {
            ...base,
            serviceDateLocal: wComplete.serviceDateLocal,
            startAt: wComplete.startAt,
            endAt: wComplete.endAt,
            effectiveCapacity: 3,
            onsiteQuota: 3,
            followupQuota: 0,
            remoteQuota: 0,
          },
        })
      ).id;
      slotWaitlistId = (
        await tx.slotInstance.create({
          data: {
            ...base,
            serviceDateLocal: wWaitlist.serviceDateLocal,
            startAt: wWaitlist.startAt,
            endAt: wWaitlist.endAt,
            effectiveCapacity: 1,
            onsiteQuota: 1,
            followupQuota: 0,
            remoteQuota: 0,
          },
        })
      ).id;
      slotGuestId = (
        await tx.slotInstance.create({
          data: {
            ...base,
            serviceDateLocal: wGuest.serviceDateLocal,
            startAt: wGuest.startAt,
            endAt: wGuest.endAt,
            effectiveCapacity: 3,
            onsiteQuota: 1,
            followupQuota: 0,
            remoteQuota: 2,
          },
        })
      ).id;

      adminUser = { id: adm.id, name: adm.name, email: adm.email, role: "ADMIN", active: true, organizationId: orgId, facilityId: facId };
      doctorUser = { id: docU.id, name: docU.name, email: docU.email, role: "DOCTOR", doctorId: doc.id, active: true, organizationId: orgId, facilityId: facId };
    });
  });

  afterAll(async () => {
    try {
      await ownerPrisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
        await tx.loginAttempt.deleteMany({ where: { key: { contains: ip } } });
        await tx.loginAttempt.deleteMany({ where: { key: { startsWith: "rl:guest_" } } });
        await tx.auditLog.deleteMany({ where: { organizationId: orgId } });
        await tx.consultation.deleteMany({ where: { organizationId: orgId } });
        await tx.notificationDelivery.deleteMany({ where: { organizationId: orgId } });
        await tx.notificationConsent.deleteMany({ where: { organizationId: orgId } });
        await tx.otpChallenge.deleteMany({ where: { organizationId: orgId } });
        await tx.waitlistEntry.deleteMany({ where: { organizationId: orgId } });
        await tx.queueEvent.deleteMany({ where: { organizationId: orgId } });
        await tx.queueToken.deleteMany({ where: { organizationId: orgId } });
        await tx.appointment.deleteMany({ where: { organizationId: orgId } });
        await tx.queueSession.deleteMany({ where: { organizationId: orgId } });
        await tx.slotInstance.deleteMany({ where: { organizationId: orgId } });
        await tx.priorityPolicy.deleteMany({ where: { organizationId: orgId } });
        await tx.patient.deleteMany({ where: { organizationId: orgId } });
        await tx.doctor.deleteMany({ where: { organizationId: orgId } });
        await tx.facilityMembership.deleteMany({ where: { organizationId: orgId } });
        await tx.user.deleteMany({ where: { email: { contains: tag } } });
        await tx.department.deleteMany({ where: { organizationId: orgId } });
        await tx.facility.deleteMany({ where: { organizationId: orgId } });
        await tx.organization.deleteMany({ where: { id: orgId } });
      });
    } finally {
      await ownerPrisma.$disconnect();
    }
  });

  it("E-H05: blocks non-ADMIN COMPLETE without Consultation; allows Admin override with audit reason and Doctor COMPLETE after Consultation", async () => {
    const p1 = await ownerPrisma.patient.create({
      data: {
        organizationId: orgId,
        facilityId: facId,
        uhid: `HIMS-E2-P1-${tag}`,
        fullName: "Consult Guard One",
        canonicalName: "consult guard one",
        ageYears: 30,
        gender: "MALE",
        phone: "9811122201",
        canonicalPhone: "9811122201",
        address: "Synthetic",
        emergencyContactName: "EC",
        emergencyContactPhone: "9811122201",
      },
    });
    const p2 = await ownerPrisma.patient.create({
      data: {
        organizationId: orgId,
        facilityId: facId,
        uhid: `HIMS-E2-P2-${tag}`,
        fullName: "Consult Guard Two",
        canonicalName: "consult guard two",
        ageYears: 35,
        gender: "FEMALE",
        phone: "9811122202",
        canonicalPhone: "9811122202",
        address: "Synthetic",
        emergencyContactName: "EC",
        emergencyContactPhone: "9811122202",
      },
    });

    const t1 = await issueTokenForSlot(
      { slotId: slotCompleteId, patientId: p1.id, visitType: "NEW", channel: "RECEPTION", reason: "Checkup 1", autoCheckIn: true },
      { kind: "STAFF", actor: adminUser }
    );
    await callNextToken(t1.token.queueSessionId, doctorUser);
    await transitionQueueToken(t1.token.id, "START_CONSULT", undefined, doctorUser);

    // Doctor cannot COMPLETE without saving Consultation (even with a >=10-char spoofed reason!)
    await expect(
      transitionQueueToken(t1.token.id, "COMPLETE", undefined, doctorUser)
    ).rejects.toMatchObject({ statusCode: 409, code: "CONSULTATION_REQUIRED" });
    await expect(
      transitionQueueToken(t1.token.id, "COMPLETE", "Spoofed doctor override reason", doctorUser)
    ).rejects.toMatchObject({ statusCode: 409, code: "CONSULTATION_REQUIRED" });

    // Admin cannot close without >= 10 char documented reason
    await expect(
      transitionQueueToken(t1.token.id, "COMPLETE", "short", adminUser)
    ).rejects.toMatchObject({ statusCode: 422, code: "CLOSE_REASON_REQUIRED" });

    // Admin with >= 10 char reason succeeds and writes audit row
    await transitionQueueToken(t1.token.id, "COMPLETE", "Patient departed after triage check", adminUser);
    expect(
      await ownerPrisma.auditLog.count({
        where: { organizationId: orgId, action: "QUEUE_TOKEN_COMPLETED_WITHOUT_NOTE", entityId: t1.token.id },
      })
    ).toBe(1);

    // Saving a consultation completes the visit cleanly
    const t2 = await issueTokenForSlot(
      { slotId: slotCompleteId, patientId: p2.id, visitType: "NEW", channel: "RECEPTION", reason: "Checkup 2", autoCheckIn: true },
      { kind: "STAFF", actor: adminUser }
    );
    await callNextToken(t2.token.queueSessionId, doctorUser);
    await transitionQueueToken(t2.token.id, "START_CONSULT", undefined, doctorUser);
    await saveConsultation(
      {
        appointmentId: t2.appointment.id,
        symptoms: "Mild cough",
        diagnosis: "URTI",
        notes: "Vitals normal",
        advice: "Fluids and rest",
        prescriptions: [],
      },
      doctorUser
    );
    const t2After = await ownerPrisma.queueToken.findUniqueOrThrow({ where: { id: t2.token.id } });
    expect(t2After.status).toBe("COMPLETED");
  });

  it("E-H06, E-H07 & E-H09: waitlist offer reserves seat, picks consented SMS channel, audits opt-out, and blocks dispatch after opt-out", async () => {
    const wlPhone = "9822233301";
    const pWl = await ownerPrisma.patient.create({
      data: {
        organizationId: orgId,
        facilityId: facId,
        uhid: `HIMS-E2-WL-${tag}`,
        fullName: "Waitlist Holder",
        canonicalName: "waitlist holder",
        ageYears: 42,
        gender: "FEMALE",
        phone: wlPhone,
        canonicalPhone: wlPhone,
        address: "Synthetic",
        emergencyContactName: "EC",
        emergencyContactPhone: wlPhone,
      },
    });
    const pWalk = await ownerPrisma.patient.create({
      data: {
        organizationId: orgId,
        facilityId: facId,
        uhid: `HIMS-E2-WK-${tag}`,
        fullName: "Walkin Stealer",
        canonicalName: "walkin stealer",
        ageYears: 28,
        gender: "MALE",
        phone: "9822233302",
        canonicalPhone: "9822233302",
        address: "Synthetic",
        emergencyContactName: "EC",
        emergencyContactPhone: "9822233302",
      },
    });

    // Service-boundary E-H09 guard rejects formatted phone PII or unallowlisted consentSource
    await expect(
      recordNotificationConsent(
        { organizationId: orgId, facilityId: facId },
        { phone: wlPhone, channel: "SMS", optedIn: true, consentSource: "987-654-3210", actorUserId: adminUser.id }
      )
    ).rejects.toThrow();

    await recordNotificationConsent(
      { organizationId: orgId, facilityId: facId },
      { phone: wlPhone, channel: "SMS", optedIn: true, consentSource: "RECEPTION_OPT_IN", actorUserId: adminUser.id }
    );

    const wl = await createWaitlistEntry(
      { departmentId: depId, doctorId, patientId: pWl.id, visitType: "NEW", preferredDateLocal: e2WlDate },
      adminUser
    );
    const offered = await offerWaitlistVacancy(slotWaitlistId, 30, adminUser);
    expect(offered?.entry.id).toBe(wl.id);

    // Outbox row must pick consented SMS channel with masked recipient (zero raw phone stored!)
    const notif = await ownerPrisma.notificationDelivery.findFirstOrThrow({
      where: { organizationId: orgId, waitlistEntryId: wl.id },
    });
    expect(notif.channel).toBe("SMS");
    expect(notif.recipientMasked).toBe("***3301");

    // Walk-in MUST be blocked by active waitlist offer hold (E-H06)
    await expect(
      issueTokenForSlot(
        { slotId: slotWaitlistId, patientId: pWalk.id, visitType: "NEW", channel: "RECEPTION", reason: "Steal attempt", autoCheckIn: true },
        { kind: "STAFF", actor: adminUser }
      )
    ).rejects.toMatchObject({ statusCode: 409, code: "SLOT_RESERVED_FOR_WAITLIST" });

    // Admin shrinking slot capacity below booked + active offers MUST fail (E2.1 / E-H06)
    await expect(
      updateSlotInstance(slotWaitlistId, { effectiveCapacity: 0 }, adminUser)
    ).rejects.toMatchObject({ statusCode: 409, code: "CAPACITY_BELOW_COMMITTED" });

    // Public availability MUST subtract active waitlist holds from remainingSeats (E2.1 / E-H06)
    const avail = await listPublicAvailableSlots({
      facilityCode: facCode,
      date: e2WlDate,
    });
    expect(avail.slots.find((s) => s.id === slotWaitlistId)).toBeUndefined();

    // Opt out at reception -> emits HMAC audit row and blocks retry dispatch immediately!
    await recordNotificationConsent(
      { organizationId: orgId, facilityId: facId },
      { phone: wlPhone, channel: "SMS", optedIn: false, consentSource: "RECEPTION_OPT_OUT", actorUserId: adminUser.id }
    );
    const patStatus = await getNotificationConsentStatusForPatient(
      { organizationId: orgId, facilityId: facId },
      pWl.id
    );
    expect(patStatus.SMS.optedIn).toBe(false);
    expect(patStatus.recipientMasked).toBe("***3301");
    const optOutAudit = await ownerPrisma.auditLog.findFirstOrThrow({
      where: { organizationId: orgId, action: "NOTIFICATION_CONSENT_OPTED_OUT" },
    });
    expect((optOutAudit.details as { phoneHash?: string }).phoneHash).toBe(
      hashPhoneHmac(wlPhone, "audit_consent_phone")
    );
    expect(JSON.stringify(optOutAudit.details)).not.toContain(wlPhone);

    // Enqueue a pending SMS retry AFTER opt-out -> recoverAndRetryNotifications MUST block dispatch (DEAD_LETTER)!
    const postOptOutRetry = await ownerPrisma.notificationDelivery.create({
      data: {
        organizationId: orgId,
        facilityId: facId,
        waitlistEntryId: wl.id,
        channel: "SMS",
        template: "WAITLIST_OFFER",
        recipientMasked: "***3301",
        provider: "DEMO_NOOP_NOTIFIER",
        status: "PENDING",
        attempts: 0,
        maxAttempts: 5,
        nextRetryAt: new Date(Date.now() - 1_000),
        idempotencyKey: `e2-wl-post-optout-${tag}`,
      },
    });
    await recoverAndRetryNotifications({ organizationId: orgId, facilityId: facId }, 10);
    const notifAfter = await ownerPrisma.notificationDelivery.findUniqueOrThrow({
      where: { id: postOptOutRetry.id },
    });
    expect(notifAfter.status).toBe("DEAD_LETTER");
    expect(notifAfter.lastError).toMatch(/consent/i);

    // Offered patient CAN accept their own held seat via excludeWaitlistEntryId
    const accepted = await acceptWaitlistOffer(wl.id, `e2-wl-acc-${tag}`, adminUser);
    expect(accepted.token?.id).toBeTruthy();
    const accTok = await ownerPrisma.queueToken.findUniqueOrThrow({ where: { id: accepted.token!.id } });
    expect(accTok.slotId).toBe(slotWaitlistId);
  });

  it("E-H08 & E-H12a: guest booking writes durable PENDING SMS outbox row, dead-letters exhausted stale PENDING rows, and reconciles cleanly", async () => {
    const phone = "9833344401";
    const ch = await sendGuestVerificationChallenge(ip, { facilityCode: facCode, phone });
    const booked = await bookRemoteGuestAppointment(ip, {
      facilityCode: facCode,
      slotId: slotGuestId,
      fullName: "Outbox Guest",
      phone,
      ageYears: 33,
      gender: "MALE",
      visitType: "NEW",
      reason: "Outbox check",
      challengeId: ch.challengeId,
      verificationCode: ch.demoCodeHint!,
      smsConsent: true,
      whatsappConsent: true,
      idempotencyKey: `e2-guest-outbox-${tag}`,
    });
    expect(booked.status).toBe("ISSUED");

    const confirmRows = await ownerPrisma.notificationDelivery.findMany({
      where: { organizationId: orgId, template: "BOOKING_CONFIRMED" },
      orderBy: { channel: "asc" },
    });
    expect(confirmRows.map((r) => r.channel)).toEqual(["SMS", "WHATSAPP"]);
    expect(confirmRows.every((r) => r.status === "PENDING" && r.recipientMasked === "***4401")).toBe(true);

    // Idempotent replay MUST NOT duplicate NotificationDelivery outbox rows
    const replayed = await bookRemoteGuestAppointment(ip, {
      facilityCode: facCode,
      slotId: slotGuestId,
      fullName: "Outbox Guest",
      phone,
      ageYears: 33,
      gender: "MALE",
      visitType: "NEW",
      reason: "Outbox check",
      challengeId: ch.challengeId,
      verificationCode: ch.demoCodeHint!,
      smsConsent: true,
      whatsappConsent: true,
      idempotencyKey: `e2-guest-outbox-${tag}`,
    });
    expect(replayed.replayed).toBe(true);
    expect(
      await ownerPrisma.notificationDelivery.count({
        where: { organizationId: orgId, template: "BOOKING_CONFIRMED" },
      })
    ).toBe(2);

    // Legacy claim-first helper rejects external channels (E-H12a)
    await expect(
      dispatchIdempotentWaitlistNotification(
        { organizationId: orgId, facilityId: facId },
        { waitlistEntryId: "wl_unused", facilityCode: facCode, idempotencyKey: `blk-${tag}`, channel: "SMS" }
      )
    ).rejects.toThrow(/enqueueWithConsent/i);

    // Seed an exhausted stale PENDING row -> MUST transition to DEAD_LETTER (no infinite retry!)
    const staleOld = new Date(Date.now() - 10 * 60_000);
    const exhausted = await ownerPrisma.notificationDelivery.create({
      data: {
        organizationId: orgId,
        facilityId: facId,
        channel: "IN_APP",
        template: "WAITLIST_OFFER",
        recipientMasked: "in-app",
        provider: "MOCK",
        status: "PENDING",
        attempts: 5,
        maxAttempts: 5,
        idempotencyKey: `e2-exhausted-${tag}`,
        createdAt: staleOld,
        updatedAt: staleOld,
      },
    });
    await recoverAndRetryNotifications({ organizationId: orgId, facilityId: facId }, 10);
    const exhaustedAfter = await ownerPrisma.notificationDelivery.findUniqueOrThrow({
      where: { id: exhausted.id },
    });
    expect(exhaustedAfter.status).toBe("DEAD_LETTER");

    // Reconcile returning FAILED on a retryable SENT row clears reconciledAt & externalMessageId (E-H12a)
    const sentRow = await ownerPrisma.notificationDelivery.create({
      data: {
        organizationId: orgId,
        facilityId: facId,
        channel: "SMS",
        template: "BOOKING_CONFIRMED",
        recipientMasked: "***4401",
        provider: "TRAI_DLT_SMS",
        status: "SENT",
        sentAt: staleOld,
        externalMessageId: `sms_ext_${tag}`,
        attempts: 1,
        maxAttempts: 5,
        idempotencyKey: `e2-reconcile-${tag}`,
        createdAt: staleOld,
        updatedAt: staleOld,
      },
    });
    const prevSmsUrl = process.env.SMS_DLT_API_URL;
    const prevSmsStatusUrl = process.env.SMS_DLT_STATUS_URL;
    const prevSmsKey = process.env.SMS_DLT_API_KEY;
    process.env.SMS_DLT_API_URL = "https://sms.example.test/send";
    process.env.SMS_DLT_STATUS_URL = "https://sms.example.test/status";
    process.env.SMS_DLT_API_KEY = "test-key";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ status: "FAILED", error: "CARRIER_REJECT" }), { status: 200 })
    );
    try {
      const rec = await reconcileExternalNotificationDeliveries(
        { organizationId: orgId, facilityId: facId },
        10
      );
      expect(rec.failed).toBe(1);
    } finally {
      fetchSpy.mockRestore();
      if (prevSmsUrl === undefined) delete process.env.SMS_DLT_API_URL; else process.env.SMS_DLT_API_URL = prevSmsUrl;
      if (prevSmsStatusUrl === undefined) delete process.env.SMS_DLT_STATUS_URL; else process.env.SMS_DLT_STATUS_URL = prevSmsStatusUrl;
      if (prevSmsKey === undefined) delete process.env.SMS_DLT_API_KEY; else process.env.SMS_DLT_API_KEY = prevSmsKey;
    }
    const sentAfter = await ownerPrisma.notificationDelivery.findUniqueOrThrow({ where: { id: sentRow.id } });
    expect(sentAfter.status).toBe("FAILED");
    expect(sentAfter.reconciledAt).toBeNull();
    expect(sentAfter.externalMessageId).toBeNull();
    expect(sentAfter.nextRetryAt).not.toBeNull();
  });

  it("E-M05 & E-L01: deactivated Doctor returns doctorId=null in login/session RPCs and prevent_audit_log_mutation pins search_path", async () => {
    await ownerPrisma.doctor.update({
      where: { id: doctorId },
      data: { active: false },
    });

    const loginRows = await ownerPrisma.$queryRaw<Array<{ memberships: Array<{ doctorId: string | null }> }>>`
      SELECT memberships FROM public.lookup_user_for_login(${`e2.doc.${tag}@hims.test`})
    `;
    expect(loginRows[0]?.memberships[0]?.doctorId ?? null).toBeNull();

    const sessRows = await ownerPrisma.$queryRaw<Array<{ doctor_id: string | null }>>`
      SELECT doctor_id FROM public.load_session_user_context(${doctorUserId}, ${orgId}, ${facId})
    `;
    expect(sessRows[0]?.doctor_id ?? null).toBeNull();

    const fnRows = await ownerPrisma.$queryRaw<Array<{ proconfig: string[] | null }>>`
      SELECT p.proconfig
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = 'prevent_audit_log_mutation'
    `;
    expect(fnRows[0]?.proconfig).toContain("search_path=public, pg_temp");

    const kioskFn = await ownerPrisma.$queryRaw<Array<{ prosrc: string }>>`
      SELECT p.prosrc
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = 'resolve_kiosk_device'
    `;
    expect(kioskFn[0]?.prosrc).toContain(`f."organizationId" = kd."organizationId"`);
  });
});
