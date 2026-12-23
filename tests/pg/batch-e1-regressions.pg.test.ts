import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "@/lib/password";
import { hashPhoneHmac } from "@/lib/otp-crypto";
import { hashOpaqueToken } from "@/lib/queue-policy";
import type { AuthenticatedUser } from "@/lib/rbac";
import {
  bookRemoteGuestAppointment,
  kioskRegisterAndIssueToken,
  sendGuestVerificationChallenge,
} from "@/services/patient-access-service";
import { createConsultationAmendment, listPatientAllergies, mergeDuplicatePatients, recordPatientAllergy, unmergePatientRecord } from "@/services/clinical-safety-service";
import { processDischarge } from "@/services/discharge-service";
import { updatePatient } from "@/services/patient-service";
import {
  callNextToken,
  createKioskDevice,
  issueTokenForSlot,
  transitionQueueToken,
} from "@/services/queue-service";
import { assertSafePgTestDatabaseUrl, createTestPrismaClient, futureSlotWindow, runWithBarrier } from "./pg-test-helper";

assertSafePgTestDatabaseUrl();

const ownerPrisma = createTestPrismaClient({ max: 6 });

const tag = randomUUID().slice(0, 8);
const orgId = `org_e1_${tag}`;
const facId = `fac_e1_${tag}`;
const facCode = `E1${tag.slice(0, 6).toUpperCase()}`;
const depId = `dep_e1_${tag}`;
const ip = `127.8.1.${(parseInt(tag.slice(0, 2), 16) % 200) + 10}`;

let adminUser!: AuthenticatedUser;
let doctorUser!: AuthenticatedUser;
let doctorId = "";
let slotCap1Id = "";
let slotAId = "";
let slotBId = "";
let slotQueueId = "";
let kioskDevice!: {
  id: string;
  organizationId: string;
  facilityId: string;
  departmentId: string | null;
  deviceCode: string;
  label: string;
};

describe("Batch E1 — Real PostgreSQL Regressions (E-H02, E-H03, E-H12b, E-M01)", () => {
  beforeAll(async () => {
    const pwHash = await hashPassword("BatchE1Test@123");
    const todayLocal = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());

    await ownerPrisma.$transaction(async (tx) => {
      await tx.organization.create({
        data: { id: orgId, slug: `e1-${tag}`, name: "Batch E1 Hospital" },
      });
      await tx.facility.create({
        data: { id: facId, organizationId: orgId, code: facCode, name: "E1 Main", timezone: "Asia/Kolkata" },
      });
      await tx.department.create({
        data: { id: depId, organizationId: orgId, facilityId: facId, code: "GEN", name: "General Medicine" },
      });

      const adm = await tx.user.create({
        data: { name: "E1 Admin", email: `e1.adm.${tag}@hims.test`, passwordHash: pwHash, role: "ADMIN" },
      });
      const docUser = await tx.user.create({
        data: { name: "Dr. E1", email: `e1.doc.${tag}@hims.test`, passwordHash: pwHash, role: "DOCTOR" },
      });
      await tx.facilityMembership.createMany({
        data: [
          { userId: adm.id, organizationId: orgId, facilityId: facId, role: "ADMIN" },
          { userId: docUser.id, organizationId: orgId, facilityId: facId, role: "DOCTOR" },
        ],
      });

      const doc = await tx.doctor.create({
        data: {
          organizationId: orgId,
          facilityId: facId,
          departmentId: depId,
          userId: docUser.id,
          name: "Dr. E1 Clinician",
          department: "General Medicine",
          speciality: "Physician",
          phone: "+91-9000001100",
          email: `e1.docp.${tag}@hims.test`,
          availability: "Mon-Sat",
        },
      });
      doctorId = doc.id;

      await tx.priorityPolicy.create({
        data: {
          organizationId: orgId,
          facilityId: facId,
          maxConsecutiveOnsite: 2,
          maxActiveGuestBookingsPerPhone: 1,
        },
      });

      const baseSlot = {
        organizationId: orgId,
        facilityId: facId,
        departmentId: depId,
        doctorId: doc.id,
        serviceDateLocal: todayLocal,
        timezone: "Asia/Kolkata",
        releaseAt: new Date("2020-01-01T00:00:00.000Z"),
        status: "OPEN" as const,
      };

      const wCap1 = futureSlotWindow(2, 8, 30, 30);
      const wA = futureSlotWindow(2, 9, 30, 30);
      const wB = futureSlotWindow(2, 10, 30, 30);
      const wQ = futureSlotWindow(3, 11, 30, 30);

      const sCap1 = await tx.slotInstance.create({
        data: {
          ...baseSlot,
          serviceDateLocal: wCap1.serviceDateLocal,
          startAt: wCap1.startAt,
          endAt: wCap1.endAt,
          effectiveCapacity: 1,
          onsiteQuota: 1,
          followupQuota: 0,
          remoteQuota: 0,
        },
      });
      slotCap1Id = sCap1.id;

      const sA = await tx.slotInstance.create({
        data: {
          ...baseSlot,
          serviceDateLocal: wA.serviceDateLocal,
          startAt: wA.startAt,
          endAt: wA.endAt,
          effectiveCapacity: 5,
          onsiteQuota: 2,
          followupQuota: 0,
          remoteQuota: 3,
        },
      });
      slotAId = sA.id;

      const sB = await tx.slotInstance.create({
        data: {
          ...baseSlot,
          serviceDateLocal: wB.serviceDateLocal,
          startAt: wB.startAt,
          endAt: wB.endAt,
          effectiveCapacity: 5,
          onsiteQuota: 2,
          followupQuota: 0,
          remoteQuota: 3,
        },
      });
      slotBId = sB.id;

      const sQ = await tx.slotInstance.create({
        data: {
          ...baseSlot,
          serviceDateLocal: wQ.serviceDateLocal,
          startAt: wQ.startAt,
          endAt: wQ.endAt,
          effectiveCapacity: 5,
          onsiteQuota: 5,
          followupQuota: 0,
          remoteQuota: 0,
        },
      });
      slotQueueId = sQ.id;

      adminUser = {
        id: adm.id,
        name: adm.name,
        email: adm.email,
        role: "ADMIN",
        active: true,
        organizationId: orgId,
        facilityId: facId,
      };
      doctorUser = {
        id: docUser.id,
        name: docUser.name,
        email: docUser.email,
        role: "DOCTOR",
        doctorId: doc.id,
        active: true,
        organizationId: orgId,
        facilityId: facId,
      };
    });

    const dev = await createKioskDevice(
      { deviceCode: `KD-E1-${tag.slice(0, 4)}`, label: "E1 Kiosk", departmentId: depId },
      adminUser
    );
    kioskDevice = {
      id: dev.device.id,
      organizationId: orgId,
      facilityId: facId,
      departmentId: depId,
      deviceCode: dev.device.deviceCode,
      label: dev.device.label,
    };
  });

  afterAll(async () => {
    try {
      await ownerPrisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
        await tx.loginAttempt.deleteMany({ where: { key: { contains: ip } } });
        await tx.loginAttempt.deleteMany({ where: { key: { startsWith: "rl:guest_" } } });
        await tx.auditLog.deleteMany({ where: { organizationId: orgId } });
        await tx.discharge.deleteMany({ where: { organizationId: orgId } });
        await tx.payment.deleteMany({ where: { organizationId: orgId } });
        await tx.billItem.deleteMany({ where: { organizationId: orgId } });
        await tx.bill.deleteMany({ where: { organizationId: orgId } });
        await tx.admission.deleteMany({ where: { organizationId: orgId } });
        await tx.bed.deleteMany({ where: { organizationId: orgId } });
        await tx.ward.deleteMany({ where: { organizationId: orgId } });
        await tx.consultationAmendment.deleteMany({ where: { organizationId: orgId } });
        await tx.prescriptionItem.deleteMany({ where: { organizationId: orgId } });
        await tx.consultation.deleteMany({ where: { organizationId: orgId } });
        await tx.patientAllergy.deleteMany({ where: { organizationId: orgId } });
        await tx.patientMergeLog.deleteMany({ where: { organizationId: orgId } });
        await tx.notificationDelivery.deleteMany({ where: { organizationId: orgId } });
        await tx.notificationConsent.deleteMany({ where: { organizationId: orgId } });
        await tx.otpChallenge.deleteMany({ where: { organizationId: orgId } });
        await tx.queueEvent.deleteMany({ where: { organizationId: orgId } });
        await tx.queueToken.deleteMany({ where: { organizationId: orgId } });
        await tx.appointment.deleteMany({ where: { organizationId: orgId } });
        await tx.kioskDevice.deleteMany({ where: { organizationId: orgId } });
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

  it("E-H02 & E-H03: atomic booking preserves OTP/consent on 409 SLOT_FULL, replays idempotently, HMACs phones, and enforces cap race atomically", async () => {
    // Fill slotCap1Id (capacity 1) via kiosk so guest attempt fails SLOT_FULL
    await kioskRegisterAndIssueToken(kioskDevice, {
      slotId: slotCap1Id,
      fullName: "Slot Filler",
      phone: "9811100099",
      ageYears: 40,
      gender: "MALE",
      visitType: "NEW",
      reason: "Fill slot",
    });

    const phone = "9844400011";
    const ch1 = await sendGuestVerificationChallenge(ip, { facilityCode: facCode, phone });

    // Wrong code commits attempt 1 inside booking tx
    const wrongCode = ch1.demoCodeHint === "111111" ? "222222" : "111111";
    await expect(
      bookRemoteGuestAppointment(ip, {
        facilityCode: facCode,
        slotId: slotAId,
        fullName: "Meera Nair",
        phone,
        ageYears: 31,
        gender: "FEMALE",
        visitType: "NEW",
        reason: "Fever check",
        challengeId: ch1.challengeId,
        verificationCode: wrongCode,
        smsConsent: true,
      })
    ).rejects.toMatchObject({ statusCode: 401 });
    expect(
      (await ownerPrisma.otpChallenge.findUniqueOrThrow({ where: { id: ch1.challengeId } })).attempts
    ).toBe(1);

    // Booking full slot fails 409 — OTP MUST remain unconsumed and consent MUST NOT be written!
    await expect(
      bookRemoteGuestAppointment(ip, {
        facilityCode: facCode,
        slotId: slotCap1Id,
        fullName: "Meera Nair",
        phone,
        ageYears: 31,
        gender: "FEMALE",
        visitType: "NEW",
        reason: "Full slot check",
        challengeId: ch1.challengeId,
        verificationCode: ch1.demoCodeHint!,
        smsConsent: true,
      })
    ).rejects.toMatchObject({ statusCode: 409 });

    const otpAfterFail = await ownerPrisma.otpChallenge.findUniqueOrThrow({
      where: { id: ch1.challengeId },
    });
    expect(otpAfterFail.consumedAt).toBeNull();
    expect(
      await ownerPrisma.notificationConsent.count({
        where: { organizationId: orgId, phoneHash: hashPhoneHmac(phone, "otp_phone") },
      })
    ).toBe(0);

    // Now succeed on slotAId with idempotencyKey + the SAME unconsumed ch1!
    const idemKey = `e1-guest-idem-${tag}`;
    const booked = await bookRemoteGuestAppointment(ip, {
      facilityCode: facCode,
      slotId: slotAId,
      fullName: "Meera Nair",
      phone,
      ageYears: 31,
      gender: "FEMALE",
      visitType: "NEW",
      reason: "Fever check",
      challengeId: ch1.challengeId,
      verificationCode: ch1.demoCodeHint!,
      smsConsent: true,
      idempotencyKey: idemKey,
    });
    expect(booked.replayed).toBe(false);
    expect(booked.status).toBe("ISSUED");

    // Verify E-H02: guestRefHash is domain-separated keyed HMAC (never unsalted SHA-256)
    const apptRow = await ownerPrisma.appointment.findFirstOrThrow({
      where: { organizationId: orgId, facilityId: facId, idempotencyKey: idemKey },
    });
    expect(apptRow.guestRefHash).toBe(hashPhoneHmac(phone, "guest_ref"));
    expect(apptRow.guestRefHash).not.toBe(hashOpaqueToken(phone));
    expect(apptRow.guestRefHash).not.toBe(hashPhoneHmac(phone, "otp_phone"));

    // Idempotent retry with SAME challenge + code + idempotencyKey succeeds with replayed=true!
    const replayed = await bookRemoteGuestAppointment(ip, {
      facilityCode: facCode,
      slotId: slotAId,
      fullName: "Meera Nair",
      phone,
      ageYears: 31,
      gender: "FEMALE",
      visitType: "NEW",
      reason: "Fever check",
      challengeId: ch1.challengeId,
      verificationCode: ch1.demoCodeHint!,
      smsConsent: true,
      idempotencyKey: idemKey,
    });
    expect(replayed.replayed).toBe(true);
    expect(replayed.tokenDisplay).toBe(booked.tokenDisplay);

    // Duplicate-phone flag stores domain-separated HMAC (never unsalted SHA-256)
    const chDup = await sendGuestVerificationChallenge(ip, { facilityCode: facCode, phone: "9811100099" });
    await expect(
      bookRemoteGuestAppointment(ip, {
        facilityCode: facCode,
        slotId: slotAId,
        fullName: "Other Name",
        phone: "9811100099",
        ageYears: 29,
        gender: "FEMALE",
        visitType: "NEW",
        reason: "Different person",
        challengeId: chDup.challengeId,
        verificationCode: chDup.demoCodeHint!,
      })
    ).rejects.toMatchObject({ statusCode: 409, code: "STAFF_VERIFICATION_REQUIRED" });
    const dupAudit = await ownerPrisma.auditLog.findFirstOrThrow({
      where: { organizationId: orgId, action: "SELF_SERVICE_DUPLICATE_FLAGGED" },
    });
    const dupPhoneHash = (dupAudit.details as { phoneHash?: string }).phoneHash;
    expect(dupPhoneHash).toBe(hashPhoneHmac("9811100099", "audit_dup_phone"));
    expect(dupPhoneHash).not.toBe(hashOpaqueToken("9811100099"));
    expect(dupPhoneHash).not.toBe(hashPhoneHmac("9811100099", "guest_ref"));

    // Concurrent guest-cap barrier race: maxActiveGuestBookingsPerPhone = 1, 2 distinct OTPs/slots!
    const capPhone = "9844400022";
    const cCap1 = await sendGuestVerificationChallenge(ip, { facilityCode: facCode, phone: capPhone });
    const chAId = cCap1.challengeId;
    const chACode = cCap1.demoCodeHint!;
    // Issue a second challenge directly in DB so neither supersedes the other (simulates parallel active challenges)
    const cCap2Id = `otp_cap2_${tag}`;
    const cCap2Code = "654321";
    const { computeOtpCodeHash } = await import("@/lib/otp-crypto");
    const capPhoneHash = hashPhoneHmac(capPhone, "otp_phone");
    await ownerPrisma.otpChallenge.create({
      data: {
        id: cCap2Id,
        organizationId: orgId,
        facilityId: facId,
        phoneHash: capPhoneHash,
        purpose: "GUEST_BOOKING",
        codeHash: computeOtpCodeHash({
          challengeId: cCap2Id,
          phoneHash: capPhoneHash,
          purpose: "GUEST_BOOKING",
          subjectUserId: null,
          code: cCap2Code,
        }),
        provider: "DEV_ONLY_OTP_TRANSPORT",
        expiresAt: new Date(Date.now() + 300_000),
      },
    });

    const race = await runWithBarrier([
      () =>
        bookRemoteGuestAppointment(ip, {
          facilityCode: facCode,
          slotId: slotAId,
          fullName: "Cap Racer",
          phone: capPhone,
          ageYears: 35,
          gender: "MALE",
          visitType: "NEW",
          reason: "Race A",
          challengeId: chAId,
          verificationCode: chACode,
          idempotencyKey: `cap-a-${tag}`,
        }),
      () =>
        bookRemoteGuestAppointment(ip, {
          facilityCode: facCode,
          slotId: slotBId,
          fullName: "Cap Racer",
          phone: capPhone,
          ageYears: 35,
          gender: "MALE",
          visitType: "NEW",
          reason: "Race B",
          challengeId: cCap2Id,
          verificationCode: cCap2Code,
          idempotencyKey: `cap-b-${tag}`,
        }),
    ]);

    expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = race.filter((r) => r.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      statusCode: 409,
      code: "GUEST_BOOKING_CAP_REACHED",
    });

    // Losing challenge MUST remain unconsumed!
    const states = await ownerPrisma.otpChallenge.findMany({
      where: { id: { in: [chAId, cCap2Id] } },
      select: { consumedAt: true },
    });
    expect(states.filter((s) => s.consumedAt !== null)).toHaveLength(1);
    expect(states.filter((s) => s.consumedAt === null)).toHaveLength(1);
  });

  it("E-H12b: blocks callNextToken and START_CONSULT from stranding active CALLED/IN_CONSULTATION tokens", async () => {
    const p1 = await ownerPrisma.patient.create({
      data: {
        organizationId: orgId,
        facilityId: facId,
        uhid: `HIMS-E1-Q1-${tag}`,
        fullName: "Queue One",
        canonicalName: "queue one",
        ageYears: 30,
        gender: "MALE",
        phone: "9855500001",
        canonicalPhone: "9855500001",
        address: "Synthetic",
        emergencyContactName: "EC",
        emergencyContactPhone: "9855500001",
      },
    });
    const p2 = await ownerPrisma.patient.create({
      data: {
        organizationId: orgId,
        facilityId: facId,
        uhid: `HIMS-E1-Q2-${tag}`,
        fullName: "Queue Two",
        canonicalName: "queue two",
        ageYears: 32,
        gender: "FEMALE",
        phone: "9855500002",
        canonicalPhone: "9855500002",
        address: "Synthetic",
        emergencyContactName: "EC",
        emergencyContactPhone: "9855500002",
      },
    });

    const t1 = await issueTokenForSlot(
      { slotId: slotQueueId, patientId: p1.id, visitType: "NEW", channel: "RECEPTION", reason: "Check 1", autoCheckIn: true },
      { kind: "STAFF", actor: adminUser }
    );
    const t2 = await issueTokenForSlot(
      { slotId: slotQueueId, patientId: p2.id, visitType: "NEW", channel: "RECEPTION", reason: "Check 2", autoCheckIn: true },
      { kind: "STAFF", actor: adminUser }
    );
    const sessionId = t1.token.queueSessionId;

    const firstCall = await callNextToken(sessionId, doctorUser);
    expect(firstCall.called?.id).toBe(t1.token.id);

    // Calling next while t1 is CALLED MUST reject 409 ACTIVE_TOKEN_EXISTS
    await expect(callNextToken(sessionId, doctorUser)).rejects.toMatchObject({
      statusCode: 409,
      code: "ACTIVE_TOKEN_EXISTS",
    });

    // Move t1 to IN_CONSULTATION — calling next MUST still reject 409 ACTIVE_TOKEN_EXISTS
    await transitionQueueToken(t1.token.id, "START_CONSULT", undefined, doctorUser);
    await expect(callNextToken(sessionId, doctorUser)).rejects.toMatchObject({
      statusCode: 409,
      code: "ACTIVE_TOKEN_EXISTS",
    });

    // Holding t1 frees the room so t2 can be called cleanly
    await transitionQueueToken(t1.token.id, "HOLD", undefined, doctorUser);
    const secondCall = await callNextToken(sessionId, doctorUser);
    expect(secondCall.called?.id).toBe(t2.token.id);

    // Start & complete t2 cleanly via Admin close-without-note (E-H05 requires Consultation for Doctor COMPLETE)
    await transitionQueueToken(t2.token.id, "START_CONSULT", undefined, doctorUser);
    await transitionQueueToken(t2.token.id, "COMPLETE", "Synthetic E-H12b test closure without note", adminUser);
    expect(doctorId).toBeTruthy();
  });

  it("E-M01: concurrent updatePatient and kiosk matchOrCreatePatient serialize with zero 40P01 deadlocks", async () => {
    const p = await ownerPrisma.patient.create({
      data: {
        organizationId: orgId,
        facilityId: facId,
        uhid: `HIMS-E1-DL-${tag}`,
        fullName: "Deadlock Guard Patient",
        canonicalName: "deadlock guard patient",
        ageYears: 45,
        gender: "OTHER",
        phone: "9866600001",
        canonicalPhone: "9866600001",
        address: "Synthetic",
        emergencyContactName: "EC",
        emergencyContactPhone: "9866600001",
      },
    });

    for (let i = 0; i < 6; i++) {
      const results = await runWithBarrier<unknown>([
        () =>
          updatePatient(
            p.id,
            { fullName: "Deadlock Guard Patient", phone: "9866600001", ageYears: 45 + (i % 2) },
            adminUser
          ),
        () =>
          kioskRegisterAndIssueToken(kioskDevice, {
            slotId: slotAId,
            fullName: "Deadlock Guard Patient",
            phone: "9866600001",
            ageYears: 45,
            gender: "OTHER",
            visitType: "NEW",
            reason: `Race ${i}`,
          }),
      ]);

      for (const r of results) {
        if (r.status === "rejected") {
          const msg = String(r.reason);
          expect(msg).not.toMatch(/40P01|deadlock detected/i);
        }
      }
    }
  });

  it("E-C01 & E-M12: listPatientAllergies includes merged source allergies and amendment/unmerge serialize cleanly", async () => {
    const src = await ownerPrisma.patient.create({
      data: {
        organizationId: orgId,
        facilityId: facId,
        uhid: `HIMS-E1-M1-${tag}`,
        fullName: "Merge Source Pat",
        canonicalName: "merge source pat",
        ageYears: 38,
        gender: "FEMALE",
        phone: "9877700001",
        canonicalPhone: "9877700001",
        address: "Synthetic",
        emergencyContactName: "EC",
        emergencyContactPhone: "9877700001",
      },
    });
    const tgt = await ownerPrisma.patient.create({
      data: {
        organizationId: orgId,
        facilityId: facId,
        uhid: `HIMS-E1-M2-${tag}`,
        fullName: "Merge Target Pat",
        canonicalName: "merge target pat",
        ageYears: 38,
        gender: "FEMALE",
        phone: "9877700002",
        canonicalPhone: "9877700002",
        address: "Synthetic",
        emergencyContactName: "EC",
        emergencyContactPhone: "9877700002",
      },
    });

    await recordPatientAllergy(
      src.id,
      { substance: "Penicillin", reaction: "Anaphylaxis", severity: "LIFE_THREATENING" },
      adminUser
    );
    await mergeDuplicatePatients(
      { sourcePatientId: src.id, targetPatientId: tgt.id, reason: "Synthetic duplicate merge for E1.1 verification" },
      adminUser
    );

    const mergedAllergies = await listPatientAllergies(tgt.id, adminUser);
    expect(mergedAllergies.some((a) => a.substance === "Penicillin" && a.status === "ACTIVE")).toBe(true);

    // Seed a signed consultation on `src` and race amendment vs unmerge (zero deadlocks, consistent review gate)
    const appt = await ownerPrisma.appointment.create({
      data: {
        organizationId: orgId,
        facilityId: facId,
        departmentId: depId,
        patientId: src.id,
        doctorId,
        department: "General Medicine",
        scheduledAt: new Date(Date.now() + 2 * 60 * 60_000),
        reason: "Historical visit",
        status: "COMPLETED",
        createdById: adminUser.id,
      },
    });
    const consult = await ownerPrisma.consultation.create({
      data: {
        organizationId: orgId,
        facilityId: facId,
        appointmentId: appt.id,
        patientId: src.id,
        doctorId,
        symptoms: "Fever",
        diagnosis: "Viral",
        notes: "Initial",
        advice: "Rest",
      },
    });

    const race = await runWithBarrier<unknown>([
      () =>
        createConsultationAmendment(
          consult.id,
          { amendmentText: "Addendum note recorded safely", reason: "Clarifying dosage guidance" },
          doctorUser
        ),
      () =>
        unmergePatientRecord(
          {
            sourcePatientId: src.id,
            reason: "Reversing synthetic merge test",
            reviewConfirmed: true,
            reviewNotes: "Reviewed synthetic post-merge amendment during E1.1 test",
          },
          adminUser
        ),
    ]);
    for (const r of race) {
      if (r.status === "rejected") {
        expect(String(r.reason)).not.toMatch(/40P01|deadlock detected/i);
      }
    }
    expect(race.some((r) => r.status === "fulfilled")).toBe(true);
  });

  it("E-M12: processDischarge and unmergePatientRecord serialize via FOR SHARE with zero 40P01 deadlocks and enforce clinical-review gate", async () => {
    const src = await ownerPrisma.patient.create({
      data: {
        organizationId: orgId,
        facilityId: facId,
        uhid: `HIMS-EM12-S-${tag}`,
        fullName: "Discharge Merge Source",
        canonicalName: "discharge merge source",
        ageYears: 52,
        gender: "MALE",
        phone: "9888800001",
        canonicalPhone: "9888800001",
        address: "Synthetic",
        emergencyContactName: "EC",
        emergencyContactPhone: "9888800001",
      },
    });
    const tgt = await ownerPrisma.patient.create({
      data: {
        organizationId: orgId,
        facilityId: facId,
        uhid: `HIMS-EM12-T-${tag}`,
        fullName: "Discharge Merge Target",
        canonicalName: "discharge merge target",
        ageYears: 52,
        gender: "MALE",
        phone: "9888800002",
        canonicalPhone: "9888800002",
        address: "Synthetic",
        emergencyContactName: "EC",
        emergencyContactPhone: "9888800002",
      },
    });

    await mergeDuplicatePatients(
      { sourcePatientId: src.id, targetPatientId: tgt.id, reason: "Synthetic duplicate merge for E-M12 discharge barrier" },
      adminUser
    );

    const ward = await ownerPrisma.ward.create({
      data: { organizationId: orgId, facilityId: facId, name: `EM12 Ward ${tag}`, type: "GENERAL", dailyRatePaise: 100000 },
    });
    const bed = await ownerPrisma.bed.create({
      data: {
        organizationId: orgId,
        facilityId: facId,
        wardId: ward.id,
        roomNumber: "101",
        bedNumber: `B${tag.slice(0, 4)}`,
        type: "GENERAL",
        status: "OCCUPIED",
        dailyRatePaise: 100000,
      },
    });
    const adm = await ownerPrisma.admission.create({
      data: {
        organizationId: orgId,
        facilityId: facId,
        patientId: tgt.id,
        attendingDoctorId: doctorId,
        department: "General Medicine",
        bedId: bed.id,
        createdById: adminUser.id,
        admissionAt: new Date(Date.now() - 24 * 60 * 60_000),
        reason: "Synthetic E-M12 observation",
        status: "ADMITTED",
      },
    });
    const bill = await ownerPrisma.bill.create({
      data: {
        organizationId: orgId,
        facilityId: facId,
        billNumber: `BIL-EM12-${tag}`,
        patientId: tgt.id,
        admissionId: adm.id,
        subtotalPaise: 100000,
        discountPaise: 0,
        taxRateBps: 0,
        taxPaise: 0,
        grandTotalPaise: 100000,
        amountPaidPaise: 100000,
        balancePaise: 0,
        paymentStatus: "PAID",
      },
    });
    await ownerPrisma.billItem.create({
      data: {
        organizationId: orgId,
        facilityId: facId,
        billId: bill.id,
        category: "ROOM_BED",
        description: "1-day bed stay",
        quantity: 1,
        unitPricePaise: 100000,
        totalPaise: 100000,
      },
    });

    // Race processDischarge (on target) vs unmergePatientRecord (without reviewConfirmed)
    const race = await runWithBarrier<unknown>([
      () =>
        processDischarge(
          {
            admissionId: adm.id,
            diagnosis: "Stable",
            summary: "Completed synthetic observation",
            advice: "Follow up as needed",
          },
          adminUser
        ),
      () =>
        unmergePatientRecord(
          {
            sourcePatientId: src.id,
            reason: "Attempting unmerge concurrently with discharge",
          },
          adminUser
        ),
    ]);

    for (const r of race) {
      if (r.status === "rejected") {
        expect(String(r.reason)).not.toMatch(/40P01|deadlock detected/i);
      }
    }
    expect(race[0].status).toBe("fulfilled");

    // Verify database state is consistent: discharge exists, bed released, and if unmerge ran first
    // it would have succeeded before discharge; if discharge committed first, unmerge was blocked 409.
    const postAdm = await ownerPrisma.admission.findUniqueOrThrow({
      where: { id: adm.id },
      include: { bed: true, discharge: true },
    });
    expect(postAdm.status).toBe("DISCHARGED");
    expect(postAdm.bed.status).toBe("AVAILABLE");
    expect(postAdm.discharge).not.toBeNull();

    if (race[1].status === "rejected") {
      expect((race[1] as PromiseRejectedResult).reason).toMatchObject({
        statusCode: 409,
        code: "UNMERGE_REQUIRES_CLINICAL_REVIEW",
      });
      // Confirm explicit clinical review succeeds post-discharge
      const unmerged = await unmergePatientRecord(
        {
          sourcePatientId: src.id,
          reason: "Post-discharge reviewed reversal",
          reviewConfirmed: true,
          reviewNotes: "Reviewed synthetic discharge record created on target post-merge",
        },
        adminUser
      );
      expect(unmerged.source.id).toBe(src.id);
    }
  });
});
