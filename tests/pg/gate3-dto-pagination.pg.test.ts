import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuthenticatedUser } from "@/lib/rbac";
import { DEFAULT_FACILITY_ID, DEFAULT_ORG_ID } from "@/lib/tenant";
import { MAX_BOOKING_HORIZON_DAYS } from "@/validators/appointment";
import { listDoctors } from "@/services/doctor-service";
import { addBillItem, getBillById, listBills, recordPayment } from "@/services/billing-service";
import { createPatient, getPatientProfile } from "@/services/patient-service";
import { createAppointment, listAppointments } from "@/services/appointment-service";
import { listConsultations, saveConsultation } from "@/services/consultation-service";
import { listUsers } from "@/services/user-service";
import { createAdmission, listWardsWithBeds } from "@/services/ward-admission-service";
import { processDischarge } from "@/services/discharge-service";
import { listAuditLogs } from "@/services/dashboard-service";
import {
  assertSafePgTestDatabaseUrl,
  createTestPrismaClient,
} from "./pg-test-helper";

assertSafePgTestDatabaseUrl();
const prisma = createTestPrismaClient();

let adminActor!: AuthenticatedUser;
let receptionActor!: AuthenticatedUser;
let doctorSharmaActor!: AuthenticatedUser;
let doctorIyerActor!: AuthenticatedUser;

let sharedPatientId!: string;
let iyerOnlyPatientId!: string;
let dischargedBillId!: string;
let iyerConsultationId!: string;

describe("Gate 3 — Real PostgreSQL DTO Projection & Bounded Pagination", () => {
  beforeAll(async () => {
    const [adm, rec, docSharma, docIyer] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { email: "admin@hims.demo" } }),
      prisma.user.findUniqueOrThrow({ where: { email: "reception@hims.demo" } }),
      prisma.user.findUniqueOrThrow({
        where: { email: "dr.sharma@hims.demo" },
        include: { doctorProfiles: { where: { facilityId: DEFAULT_FACILITY_ID } } },
      }),
      prisma.user.findUniqueOrThrow({
        where: { email: "dr.iyer@hims.demo" },
        include: { doctorProfiles: { where: { facilityId: DEFAULT_FACILITY_ID } } },
      }),
    ]);

    const sharmaProfile = docSharma.doctorProfiles[0]!;
    const iyerProfile = docIyer.doctorProfiles[0]!;

    adminActor = {
      id: adm.id,
      name: adm.name,
      email: adm.email,
      role: "ADMIN",
      active: true,
      organizationId: DEFAULT_ORG_ID,
      facilityId: DEFAULT_FACILITY_ID,
    };
    receptionActor = {
      id: rec.id,
      name: rec.name,
      email: rec.email,
      role: "RECEPTION",
      active: true,
      organizationId: DEFAULT_ORG_ID,
      facilityId: DEFAULT_FACILITY_ID,
    };
    doctorSharmaActor = {
      id: docSharma.id,
      name: docSharma.name,
      email: docSharma.email,
      role: "DOCTOR",
      active: true,
      doctorId: sharmaProfile.id,
      organizationId: DEFAULT_ORG_ID,
      facilityId: DEFAULT_FACILITY_ID,
    };
    doctorIyerActor = {
      id: docIyer.id,
      name: docIyer.name,
      email: docIyer.email,
      role: "DOCTOR",
      active: true,
      doctorId: iyerProfile.id,
      organizationId: DEFAULT_ORG_ID,
      facilityId: DEFAULT_FACILITY_ID,
    };

    const ts = Date.now();
    const uniq = randomUUID().slice(0, 6);
    const sharedPat = await createPatient(
      {
        fullName: `Gate3 Shared Patient ${ts}-${uniq}`,
        ageYears: 36,
        gender: "FEMALE",
        phone: `9831${String(randomInt(100000, 999999))}`,
        address: "100 Gate3 Confidential Street",
        emergencyContactName: "Guardian Gate3",
        emergencyContactPhone: "+91-98000-00301",
      },
      receptionActor
    );
    sharedPatientId = sharedPat.id;

    const iyerOnlyPat = await createPatient(
      {
        fullName: `Gate3 Iyer Only ${ts}-${uniq}`,
        ageYears: 42,
        gender: "MALE",
        phone: `9832${String(randomInt(100000, 999999))}`,
        address: "101 Gate3 Confidential Street",
        emergencyContactName: "Guardian Iyer",
        emergencyContactPhone: "+91-98000-00302",
      },
      receptionActor
    );
    iyerOnlyPatientId = iyerOnlyPat.id;

    // Pick randomized minute-aligned slots within the booking horizon and verify
    // they are unoccupied so back-to-back CI passes (<60s apart) never collide
    // inside normalizeSlotTimestamp()'s minute bucket.
    const doctorIds = [doctorSharmaActor.doctorId!, doctorIyerActor.doctorId!];
    let slotBase = 0;
    for (let attempt = 0; attempt < 25; attempt++) {
      const offsetMinutes = randomInt(
        2 * 24 * 60,
        (MAX_BOOKING_HORIZON_DAYS - 2) * 24 * 60
      );
      const candidateBase =
        Math.floor(Date.now() / 60_000) * 60_000 + offsetMinutes * 60_000;
      const conflict = await prisma.appointment.findFirst({
        where: {
          doctorId: { in: doctorIds },
          scheduledAt: {
            in: [
              new Date(candidateBase),
              new Date(candidateBase + 15 * 60 * 1000),
              new Date(candidateBase + 30 * 60 * 1000),
            ],
          },
          status: { not: "CANCELLED" },
        },
        select: { id: true },
      });
      if (!conflict) {
        slotBase = candidateBase;
        break;
      }
    }
    if (!slotBase) {
      throw new Error("Could not allocate free Gate3 appointment slots");
    }

    const sharmaAppt = await createAppointment(
      {
        patientId: sharedPatientId,
        doctorId: doctorSharmaActor.doctorId!,
        department: docSharma.doctorProfiles[0]!.department,
        scheduledAt: new Date(slotBase).toISOString(),
        reason: "Gate3 Sharma consultation",
      },
      receptionActor
    );
    const iyerSharedAppt = await createAppointment(
      {
        patientId: sharedPatientId,
        doctorId: doctorIyerActor.doctorId!,
        department: docIyer.doctorProfiles[0]!.department,
        scheduledAt: new Date(slotBase + 15 * 60 * 1000).toISOString(),
        reason: "Gate3 Iyer private consultation",
      },
      receptionActor
    );
    await createAppointment(
      {
        patientId: iyerOnlyPatientId,
        doctorId: doctorIyerActor.doctorId!,
        department: docIyer.doctorProfiles[0]!.department,
        scheduledAt: new Date(slotBase + 30 * 60 * 1000).toISOString(),
        reason: "Gate3 Iyer exclusive patient",
      },
      receptionActor
    );

    await saveConsultation(
      {
        appointmentId: sharmaAppt.id,
        symptoms: "Mild fever",
        diagnosis: "Sharma visible diagnosis",
        notes: "Sharma note",
        advice: "Rest",
        prescriptions: [
          {
            medicineName: "Paracetamol",
            dosage: "500mg",
            frequency: "1-0-1",
            duration: "3 days",
          },
        ],
      },
      doctorSharmaActor
    );

    const iyerCon = await saveConsultation(
      {
        appointmentId: iyerSharedAppt.id,
        symptoms: "Confidential chest symptom",
        diagnosis: "Iyer secret diagnosis",
        notes: "Iyer secret notes",
        advice: "Private follow-up",
        prescriptions: [],
      },
      doctorIyerActor
    );
    iyerConsultationId = iyerCon.id;

    const ward = await prisma.ward.create({
      data: {
        organizationId: DEFAULT_ORG_ID,
        facilityId: DEFAULT_FACILITY_ID,
        name: `Gate3 Test Ward ${ts}-${uniq}`,
        type: "GENERAL",
        dailyRatePaise: 100000,
      },
    });
    const bed = await prisma.bed.create({
      data: {
        organizationId: DEFAULT_ORG_ID,
        facilityId: DEFAULT_FACILITY_ID,
        wardId: ward.id,
        roomNumber: "G3-1",
        bedNumber: `G3-${uniq}`,
        type: "GENERAL",
        status: "AVAILABLE",
        dailyRatePaise: 100000,
      },
    });

    const admResult = await createAdmission(
      {
        patientId: sharedPatientId,
        attendingDoctorId: doctorSharmaActor.doctorId!,
        bedId: bed.id,
        department: docSharma.doctorProfiles[0]!.department,
        reason: "Gate3 discharge DTO check",
      },
      receptionActor
    );
    dischargedBillId = admResult.bill!.id;

    const billed = await addBillItem(
      dischargedBillId,
      {
        category: "ROOM_BED",
        description: "Gate3 Bed Day",
        quantity: 1,
        unitPricePaise: 100000,
      },
      receptionActor
    );

    await recordPayment(
      dischargedBillId,
      {
        amountPaise: billed.balancePaise,
        mode: "UPI",
        reference: `G3-PAY-${ts}-${uniq}`,
      },
      receptionActor
    );

    await processDischarge(
      {
        admissionId: admResult.id,
        diagnosis: "Confidential Final Discharge Diagnosis",
        summary: "Confidential Clinical Summary",
        advice: "Confidential Discharge Advice",
        followUp: "7 days",
      },
      receptionActor
    );
  }, 120_000);

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("omits staff phone, email, userId, and linked user metadata from listDoctors for DOCTOR/RECEPTION", async () => {
    const docList = await listDoctors({}, doctorSharmaActor);
    const recList = await listDoctors({}, receptionActor);
    const adminList = await listDoctors({}, adminActor);

    expect(docList.length).toBeGreaterThanOrEqual(2);
    for (const doc of [...docList, ...recList]) {
      const record = doc as unknown as Record<string, unknown>;
      expect(record.phone).toBeUndefined();
      expect(record.email).toBeUndefined();
      expect(record.userId).toBeUndefined();
      expect(record.user).toBeUndefined();
    }

    expect(adminList.length).toBeGreaterThanOrEqual(2);
    expect((adminList[0] as unknown as Record<string, unknown>).email).toBeDefined();
    expect((adminList[0] as unknown as { user?: { role?: string } }).user?.role).toBe("DOCTOR");
  });

  it("enforces bounded pagination (limit=1, page=1 vs page=2) across doctors, appointments, consultations, users, wards, and audit logs", async () => {
    const [d1, d2, a1, a2, u1, w1, l1, cBounded] = await Promise.all([
      listDoctors({ page: 1, limit: 1 }, doctorSharmaActor),
      listDoctors({ page: 2, limit: 1 }, doctorSharmaActor),
      listAppointments({ page: 1, limit: 1 }, adminActor),
      listAppointments({ page: 2, limit: 1 }, adminActor),
      listUsers(adminActor, { page: 1, limit: 1 }),
      listWardsWithBeds(adminActor, { page: 1, limit: 1 }),
      listAuditLogs(adminActor, { page: 1, limit: 1 }),
      listConsultations(adminActor, { page: 1, limit: 500 }),
    ]);

    expect(d1).toHaveLength(1);
    expect(d2).toHaveLength(1);
    expect(d1[0].id).not.toBe(d2[0].id);
    expect(a1).toHaveLength(1);
    expect(a2).toHaveLength(1);
    expect(a1[0].id).not.toBe(a2[0].id);
    expect(u1).toHaveLength(1);
    expect(w1).toHaveLength(1);
    expect(l1).toHaveLength(1);
    expect(cBounded.length).toBeLessThanOrEqual(100);
  });

  it("strips bill clinical discharge details in getBillById and isolates getPatientProfile cleanly per role", async () => {
    const bill = await getBillById(dischargedBillId, receptionActor);
    const dis = bill.admission?.discharge as unknown as Record<string, unknown> | null;
    expect(dis).toBeTruthy();
    expect(dis?.diagnosis).toBeUndefined();
    expect(dis?.summary).toBeUndefined();
    expect(dis?.advice).toBeUndefined();
    expect(dis?.followUp).toBeUndefined();
    expect(dis?.id).toBeDefined();

    const bills = await listBills({ limit: 5 }, receptionActor);
    expect(bills.length).toBeGreaterThanOrEqual(1);
    for (const b of bills) {
      expect((b as unknown as Record<string, unknown>)._count).toBeUndefined();
    }

    // DOCTOR gets own clinical records only, 0 bills, 0 PII, 0 other-doctor notes
    const docView = await getPatientProfile(sharedPatientId, doctorSharmaActor);
    expect(docView.bills).toEqual([]);
    expect(docView.phone).toBeNull();
    expect(docView.address).toBeNull();
    expect(docView.consultations).toHaveLength(1);
    expect(docView.consultations[0].id).not.toBe(iyerConsultationId);
    expect(docView.admissions[0]?.bill).toBeNull();

    // RECEPTION gets redacted consultations without prescriptions or diagnosis text
    const recView = await getPatientProfile(sharedPatientId, receptionActor);
    expect(recView.consultations).toHaveLength(2);
    for (const con of recView.consultations) {
      const c = con as unknown as Record<string, unknown>;
      expect(c.redacted).toBe(true);
      expect(c.diagnosis).toBeUndefined();
      expect(c.notes).toBeUndefined();
      expect(c.prescriptions).toBeUndefined();
    }

    // Exclusive Dr. Iyer patient -> 403 for Dr. Sharma
    await expect(
      getPatientProfile(iyerOnlyPatientId, doctorSharmaActor)
    ).rejects.toMatchObject({ statusCode: 403 });
  });
});
