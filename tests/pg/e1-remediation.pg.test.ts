import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { AppError } from "@/lib/errors";
import type { AuthenticatedUser } from "@/lib/rbac";
import { DEFAULT_DEPARTMENT_ID, DEFAULT_FACILITY_ID, DEFAULT_ORG_ID } from "@/lib/tenant";
import {
  checkLoginRateLimit,
  clearLoginFailures,
  enforceActorRateLimit,
  extractClientIp,
  recordLoginFailure,
} from "@/lib/rate-limit";
import { createPatient, listPatients, updatePatient } from "@/services/patient-service";
import { getAppointmentById, listAppointments } from "@/services/appointment-service";
import { saveConsultation } from "@/services/consultation-service";
import { addBillItem, createBill, recordPayment } from "@/services/billing-service";
import { createAdmission } from "@/services/ward-admission-service";
import { getOperationsReport, listAuditLogs } from "@/services/dashboard-service";
import { createUser, updateUser } from "@/services/user-service";
import {
  assertSafePgTestDatabaseUrl,
  createTestPrismaClient,
  runWithBarrier,
} from "./pg-test-helper";

assertSafePgTestDatabaseUrl();
const prisma = createTestPrismaClient();

let receptionUser!: { id: string; name: string; email: string };
let receptionActor!: AuthenticatedUser;
let doctorSharma!: { id: string; userId: string; department: string };
let doctorActor!: AuthenticatedUser;
let adminUser!: { id: string; name: string; email: string };
let adminActor!: AuthenticatedUser;

describe("Phase E1 — Real PostgreSQL Security & Concurrency Reproduction Suite", () => {
  beforeAll(async () => {
    const rec = await prisma.user.findUniqueOrThrow({
      where: { email: "reception@hims.demo" },
    });
    const docUser = await prisma.user.findUniqueOrThrow({
      where: { email: "dr.sharma@hims.demo" },
      include: { doctorProfiles: { where: { facilityId: DEFAULT_FACILITY_ID } } },
    });
    const adm = await prisma.user.findUniqueOrThrow({
      where: { email: "admin@hims.demo" },
    });

    receptionUser = rec;
    receptionActor = {
      id: rec.id,
      name: rec.name,
      email: rec.email,
      role: rec.role,
      active: rec.active,
      doctorId: null,
      organizationId: DEFAULT_ORG_ID,
      facilityId: DEFAULT_FACILITY_ID,
    };
    adminUser = adm;
    adminActor = {
      id: adm.id,
      name: adm.name,
      email: adm.email,
      role: adm.role,
      active: adm.active,
      doctorId: null,
      organizationId: DEFAULT_ORG_ID,
      facilityId: DEFAULT_FACILITY_ID,
    };
    const docProfile = docUser.doctorProfiles[0];
    if (!docProfile) {
      throw new Error("Seeded dr.sharma doctor profile missing in test DB");
    }
    doctorSharma = {
      id: docProfile.id,
      userId: docUser.id,
      department: docProfile.department,
    };
    doctorActor = {
      id: docUser.id,
      name: docUser.name,
      email: docUser.email,
      role: docUser.role,
      active: docUser.active,
      doctorId: docProfile.id,
      organizationId: DEFAULT_ORG_ID,
      facilityId: DEFAULT_FACILITY_ID,
    };
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("GUARD: rejects unrecognized/production database hostnames", () => {
    const prev = process.env.PG_TEST_DATABASE_URL;
    process.env.PG_TEST_DATABASE_URL =
      "postgresql://user:pass@ep-patient-star-av9s1tfa-pooler.c-11.us-east-1.aws.neon.tech/neondb";
    expect(() => assertSafePgTestDatabaseUrl()).toThrow(/SAFETY ABORT/);
    if (prev !== undefined) {
      process.env.PG_TEST_DATABASE_URL = prev;
    } else {
      delete process.env.PG_TEST_DATABASE_URL;
    }
  });

  describe("GM-01 & H-05: Login Throttling Atomicity, IP Extraction & Shared NAT", () => {
    it("does not trust leftmost spoofed X-Forwarded-For over proxy headers", () => {
      const vercelReq = new NextRequest("http://localhost:3000/api/auth/login", {
        method: "POST",
        headers: {
          "x-forwarded-for": "198.51.100.99, 10.0.0.1",
          "x-vercel-forwarded-for": "203.0.113.55",
        },
      });
      const prevVercel = process.env.VERCEL;
      delete process.env.VERCEL;
      try {
        expect(extractClientIp(vercelReq)).toBe("unknown");
        process.env.VERCEL = "1";
        expect(extractClientIp(vercelReq)).toBe("203.0.113.55");
      } finally {
        if (prevVercel !== undefined) {
          process.env.VERCEL = prevVercel;
        } else {
          delete process.env.VERCEL;
        }
      }
    });

    it("records every failure atomically under 10x parallel burst (no lost increments)", async () => {
      const testIp = "198.51.100.88";
      const testEmail = `gm01-race-${Date.now()}@hims.demo`;

      const settled = await runWithBarrier(
        Array.from({ length: 10 }, () => () => recordLoginFailure(testIp, testEmail))
      );
      expect(settled.every((r) => r.status === "fulfilled")).toBe(true);

      const row = await prisma.loginAttempt.findUnique({
        where: { key: `login:ip_email:${testIp}:${testEmail}` },
      });
      expect(row?.failures).toBe(10);

      await prisma.loginAttempt.deleteMany({
        where: { key: { contains: testEmail } },
      });
      await prisma.loginAttempt.deleteMany({
        where: { key: `login:ip:${testIp}` },
      });
    });

    it("throttles targeted account even when attacker rotates X-Forwarded-For IPs", async () => {
      const targetEmail = `gm01-xff-${Date.now()}@hims.demo`;
      for (let i = 1; i <= 10; i++) {
        await recordLoginFailure(`203.0.113.${i}`, targetEmail);
      }

      await expect(
        checkLoginRateLimit("203.0.113.250", targetEmail)
      ).rejects.toMatchObject({
        statusCode: 429,
        code: "RATE_LIMITED",
      });

      await prisma.loginAttempt.deleteMany({
        where: {
          OR: [
            { key: { contains: targetEmail } },
            { key: { startsWith: "login:ip:203.0.113." } },
          ],
        },
      });
    });

    it("does not lock out unrelated hospital users behind a shared NAT IP after 20 accumulated failures", async () => {
      const sharedNatIp = "198.51.100.200";
      for (let i = 1; i <= 20; i++) {
        await recordLoginFailure(sharedNatIp, `nat-user-${i}@hims.demo`);
      }

      // 21st legitimate user behind the same hospital NAT IP must still be allowed to sign in
      await expect(
        checkLoginRateLimit(sharedNatIp, `fresh-staff-${Date.now()}@hims.demo`)
      ).resolves.toBeUndefined();

      await clearLoginFailures(sharedNatIp, "nat-user-1@hims.demo");
      await prisma.loginAttempt.deleteMany({
        where: {
          OR: [
            { key: { contains: sharedNatIp } },
            { key: { contains: "nat-user-" } },
          ],
        },
      });
    });

    it("prevents single-IP global lockout DoS and enforces per-actor route throttling in real PostgreSQL", async () => {
      const attackerIp = "198.51.100.241";
      const victimIp = "203.0.113.242";
      const targetEmail = `s1-dos-${Date.now()}@hims.demo`;
      const actorId = `s1-actor-${Date.now()}`;

      for (let i = 0; i < 12; i++) {
        await recordLoginFailure(attackerIp, targetEmail);
      }

      // Attacker IP is blocked, victim IP is NOT blocked
      await expect(checkLoginRateLimit(attackerIp, targetEmail)).rejects.toMatchObject({
        statusCode: 429,
      });
      await expect(
        checkLoginRateLimit(victimIp, targetEmail)
      ).resolves.toBeUndefined();

      // Second distinct IP pushes account into distributed lockout
      await recordLoginFailure("203.0.113.243", targetEmail);
      await expect(checkLoginRateLimit(victimIp, targetEmail)).rejects.toMatchObject({
        statusCode: 429,
      });

      // Per-actor route throttle allows 3 and blocks 4th atomically
      for (let i = 0; i < 3; i++) {
        await expect(
          enforceActorRateLimit(actorId, "audit_export", 3, 60_000)
        ).resolves.toBeUndefined();
      }
      await expect(
        enforceActorRateLimit(actorId, "audit_export", 3, 60_000)
      ).rejects.toMatchObject({ statusCode: 429, code: "RATE_LIMITED" });

      await prisma.loginAttempt.deleteMany({
        where: {
          OR: [
            { key: { contains: targetEmail } },
            { key: { contains: attackerIp } },
            { key: { contains: "203.0.113.243" } },
            { key: { contains: actorId } },
          ],
        },
      });
    });
  });

  describe("GM-02 & H-01: Patient Identity Concurrency & Auditability", () => {
    it("allows only 1 registration when two identical canonical (name, phone) requests race simultaneously", async () => {
      const ts = Date.now();
      const payload = {
        fullName: `Concurrent Patient ${ts}`,
        ageYears: 32,
        gender: "FEMALE" as const,
        phone: `+91-98111-${String(ts).slice(-5)}`,
        address: "12 MG Road, Bengaluru",
        emergencyContactName: "Guardian Test",
        emergencyContactPhone: "+91-98000-00001",
      };

      const settled = await runWithBarrier([
        () => createPatient(payload, receptionActor),
        () => createPatient(payload, receptionActor),
      ]);

      const fulfilled = settled.filter((r) => r.status === "fulfilled");
      const rejected = settled.filter((r) => r.status === "rejected");

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
        statusCode: 409,
        code: "DUPLICATE_PATIENT",
      });

      const createdPatient = (fulfilled[0] as PromiseFulfilledResult<{ id: string }>).value;
      const auditCount = await prisma.auditLog.count({
        where: {
          entityType: "Patient",
          entityId: createdPatient.id,
          action: "PATIENT_CREATED",
        },
      });
      expect(auditCount).toBe(1);
    });

    it("permits distinct family members sharing the exact same phone number concurrently", async () => {
      const ts = Date.now();
      const sharedPhone = `+91-98222-${String(ts).slice(-5)}`;
      const [r1, r2] = await runWithBarrier([
        () =>
          createPatient(
            {
              fullName: `Asha Family ${ts}`,
              ageYears: 36,
              gender: "FEMALE",
              phone: sharedPhone,
              address: "22 Residency Road, Pune",
              emergencyContactName: "Rohan Family",
              emergencyContactPhone: sharedPhone,
            },
            receptionActor
          ),
        () =>
          createPatient(
            {
              fullName: `Rohan Family ${ts}`,
              ageYears: 38,
              gender: "MALE",
              phone: `0${sharedPhone.replace(/\D/g, "").slice(-10)}`,
              address: "22 Residency Road, Pune",
              emergencyContactName: "Asha Family",
              emergencyContactPhone: sharedPhone,
            },
            receptionActor
          ),
      ]);

      expect(r1.status).toBe("fulfilled");
      expect(r2.status).toBe("fulfilled");
    });

    it("normalizes Unicode NFKC variants identically in TypeScript and PostgreSQL and blocks concurrent NFKC duplicates", async () => {
      const ts = Date.now();
      const phone = `+91-98233-${String(ts).slice(-5)}`;
      const fullWidthVariant = `  \uFF21sha\u3000e\u0301 ${ts}  `;
      const standardVariant = `Asha \u00e9 ${ts}`;

      const [r1, r2] = await runWithBarrier([
        () =>
          createPatient(
            {
              fullName: fullWidthVariant,
              ageYears: 31,
              gender: "FEMALE",
              phone,
              address: "18 NFKC Lane",
              emergencyContactName: "NFKC Guardian",
              emergencyContactPhone: "+91-98000-00018",
            },
            receptionActor
          ),
        () =>
          createPatient(
            {
              fullName: standardVariant,
              ageYears: 31,
              gender: "FEMALE",
              phone: `0${phone.replace(/\D/g, "").slice(-10)}`,
              address: "18 NFKC Lane",
              emergencyContactName: "NFKC Guardian",
              emergencyContactPhone: "+91-98000-00018",
            },
            receptionActor
          ),
      ]);

      const fulfilled = [r1, r2].filter((r) => r.status === "fulfilled");
      const rejected = [r1, r2].filter((r) => r.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
        statusCode: 409,
        code: "DUPLICATE_PATIENT",
      });

      const createdId = (fulfilled[0] as PromiseFulfilledResult<{ id: string }>).value.id;
      const sqlRows = await prisma.$queryRaw<Array<{ cname: string; sqlnorm: string }>>`
        SELECT
          "canonicalName" AS cname,
          lower(regexp_replace(btrim(normalize("fullName", NFKC)), '\\s+', ' ', 'g')) AS sqlnorm
        FROM "Patient"
        WHERE "id" = ${createdId}
      `;
      expect(sqlRows[0]?.cname).toBe(`asha é ${ts}`);
      expect(sqlRows[0]?.sqlnorm).toBe(sqlRows[0]?.cname);
    });

    it("returns doctor patient search correctly", async () => {
      const res = await listPatients(
        { q: "Vikramaditya" },
        {
          id: doctorSharma.userId,
          name: "Dr. Sharma",
          email: "dr.sharma@hims.demo",
          role: "DOCTOR",
          active: true,
          doctorId: doctorSharma.id,
          organizationId: DEFAULT_ORG_ID,
          facilityId: DEFAULT_FACILITY_ID,
        }
      );
      expect(Array.isArray(res.patients)).toBe(true);
    });

    it("requires confirmDuplicate override on intentional twin/duplicate creation and audits updates", async () => {
      const ts = Date.now();
      const base = {
        fullName: `Override Patient ${ts}`,
        ageYears: 29,
        gender: "MALE" as const,
        phone: `+91-98555-${String(ts).slice(-5)}`,
        address: "14 Park Street, Kolkata",
        emergencyContactName: "Emergency Contact",
        emergencyContactPhone: "+91-98000-00009",
      };

      const first = await createPatient(base, receptionActor);
      await expect(
        createPatient(
          {
            ...base,
            confirmDuplicate: true,
            duplicateReviewReason: "Separate twin verified with Aadhaar document",
          },
          receptionActor
        )
      ).resolves.toHaveProperty("uhid");

      const updated = await updatePatient(
        first.id,
        { address: "15 Park Street, Kolkata" },
        receptionActor
      );
      expect(updated.address).toBe("15 Park Street, Kolkata");

      const confirmLogs = await prisma.auditLog.count({
        where: {
          entityType: "Patient",
          action: "PATIENT_DUPLICATE_CONFIRMED",
        },
      });
      const updateLogs = await prisma.auditLog.count({
        where: {
          entityType: "Patient",
          entityId: first.id,
          action: "PATIENT_UPDATED",
        },
      });
      expect(confirmLogs).toBeGreaterThanOrEqual(1);
      expect(updateLogs).toBe(1);
    });
  });

  describe("GM-03 & H-02: Consultation Concurrency, Authorship & Projection", () => {
    it("serializes concurrent consultations with CONSULTATION_LOCKED, blocks ADMIN authorship, and minimizes appointment patient DTO", async () => {
      const ts = Date.now();
      const pat = await createPatient(
        {
          fullName: `Consult Race Patient ${ts}`,
          ageYears: 40,
          gender: "MALE",
          phone: `+91-98333-${String(ts).slice(-5)}`,
          address: "Secret Residential Address 42",
          emergencyContactName: "Secret Emergency Contact",
          emergencyContactPhone: "+91-98999-99999",
        },
        receptionActor
      );

      const appt = await prisma.appointment.create({
        data: {
          organizationId: DEFAULT_ORG_ID,
          facilityId: DEFAULT_FACILITY_ID,
          patientId: pat.id,
          doctorId: doctorSharma.id,
          department: doctorSharma.department,
          scheduledAt: new Date(Date.now() + 86400000),
          reason: "Consultation E1 race test",
          status: "CHECKED_IN",
          createdById: receptionUser.id,
        },
      });

      const docActor = {
        id: doctorSharma.userId,
        name: "Dr. Sharma",
        email: "dr.sharma@hims.demo",
        role: "DOCTOR" as const,
        active: true,
        doctorId: doctorSharma.id,
        organizationId: DEFAULT_ORG_ID,
        facilityId: DEFAULT_FACILITY_ID,
      };
      const admActor = {
        id: adminUser.id,
        name: adminUser.name,
        email: adminUser.email,
        role: "ADMIN" as const,
        active: true,
        doctorId: null,
        organizationId: DEFAULT_ORG_ID,
        facilityId: DEFAULT_FACILITY_ID,
      };

      // 1. Minimal patient projection on getAppointmentById & listAppointments for DOCTOR
      const apptView = await getAppointmentById(appt.id, docActor);
      expect((apptView.patient as Record<string, unknown>).address).toBeUndefined();
      expect((apptView.patient as Record<string, unknown>).emergencyContactPhone).toBeUndefined();
      expect((apptView.patient as Record<string, unknown>).phone).toBeUndefined();

      const listedAppts = await listAppointments({}, docActor);
      const foundListed = listedAppts.find((a) => a.id === appt.id);
      expect(foundListed).toBeDefined();
      expect((foundListed!.patient as Record<string, unknown>).phone).toBeUndefined();

      // 2. ADMIN must not author clinical consultations
      await expect(
        saveConsultation(
          {
            appointmentId: appt.id,
            symptoms: "Admin forged symptom",
            diagnosis: "Admin forged diagnosis",
            notes: "Should be forbidden",
            advice: "None",
            prescriptions: [],
          },
          admActor
        )
      ).rejects.toMatchObject({ statusCode: 403 });

      // 3. Concurrent DOCTOR submissions: 1 succeeds, 1 fails with CONSULTATION_LOCKED (409)
      const [c1, c2] = await runWithBarrier([
        () =>
          saveConsultation(
            {
              appointmentId: appt.id,
              symptoms: "Fever",
              diagnosis: "Viral Fever",
              notes: "Observation A",
              advice: "Hydrate",
              prescriptions: [
                {
                  medicineName: "Paracetamol",
                  dosage: "500mg",
                  frequency: "1-0-1",
                  duration: "3 days",
                },
              ],
            },
            docActor
          ),
        () =>
          saveConsultation(
            {
              appointmentId: appt.id,
              symptoms: "Fever",
              diagnosis: "Viral Fever",
              notes: "Observation B",
              advice: "Hydrate",
              prescriptions: [
                {
                  medicineName: "Paracetamol",
                  dosage: "650mg",
                  frequency: "1-0-1",
                  duration: "5 days",
                },
              ],
            },
            docActor
          ),
      ]);

      const cOk = [c1, c2].filter((r) => r.status === "fulfilled");
      const cFail = [c1, c2].filter((r) => r.status === "rejected");
      expect(cOk).toHaveLength(1);
      expect(cFail).toHaveLength(1);
      expect((cFail[0] as PromiseRejectedResult).reason).toMatchObject({
        statusCode: 409,
        code: "CONSULTATION_LOCKED",
      });

      const savedConsult = (cOk[0] as PromiseFulfilledResult<{ authoredByUserId?: string | null; doctorId: string }>).value;
      expect(savedConsult.doctorId).toBe(doctorSharma.id);
      expect(savedConsult.authoredByUserId).toBe(doctorSharma.userId);
    });
  });

  describe("GM-04a: Financial INT4 Overflow Prevention", () => {
    it("rejects INT4-overflowing line items cleanly with AppError instead of Postgres numeric overflow", async () => {
      const ts = Date.now();
      const pat = await createPatient(
        {
          fullName: `Bill Overflow Pat ${ts}`,
          ageYears: 50,
          gender: "OTHER",
          phone: `+91-98444-${String(ts).slice(-5)}`,
          address: "100 Billing Ave",
          emergencyContactName: "Billing Guard",
          emergencyContactPhone: "+91-98000-00002",
        },
        receptionActor
      );
      const bill = await createBill(
        {
          patientId: pat.id,
          taxRateBps: 500,
          items: [],
        },
        receptionActor
      );

      await expect(
        addBillItem(
          bill.id,
          {
            category: "PROCEDURE",
            description: "INT4 Overflow Item",
            quantity: 1000,
            unitPricePaise: 100000000, // 100,000,000,000 > INT4 max
          },
          receptionActor
        )
      ).rejects.toBeInstanceOf(AppError);

      // Cumulative INT4 overflow across multiple valid line items (3 * 10^9 > 2,147,483,647) must roll back cleanly
      await addBillItem(
        bill.id,
        {
          category: "PROCEDURE",
          description: "Valid Large Package 1",
          quantity: 10,
          unitPricePaise: 100_000_000,
        },
        receptionActor
      );
      await addBillItem(
        bill.id,
        {
          category: "PROCEDURE",
          description: "Valid Large Package 2",
          quantity: 10,
          unitPricePaise: 100_000_000,
        },
        receptionActor
      );
      await expect(
        addBillItem(
          bill.id,
          {
            category: "PROCEDURE",
            description: "Overflow Tipping Item 3",
            quantity: 5,
            unitPricePaise: 100_000_000,
          },
          receptionActor
        )
      ).rejects.toMatchObject({
        statusCode: 422,
        code: "BILL_TOTAL_OVERFLOW",
      });
      const itemCount = await prisma.billItem.count({ where: { billId: bill.id } });
      expect(itemCount).toBe(2);
    });

    it("maps concurrent duplicate admission bills cleanly to 409 DUPLICATE_ADMISSION_BILL", async () => {
      const ts = Date.now();
      const pat = await createPatient(
        {
          fullName: `Dup Bill Pat ${ts}`,
          ageYears: 45,
          gender: "MALE",
          phone: `+91-98666-${String(ts).slice(-5)}`,
          address: "11 Finance Road",
          emergencyContactName: "Bill Guardian",
          emergencyContactPhone: "+91-98000-00003",
        },
        receptionActor
      );
      const freeBed = await prisma.bed.findFirst({ where: { status: "AVAILABLE" } });
      if (!freeBed) throw new Error("No AVAILABLE bed in test DB");
      const adm = await prisma.admission.create({
        data: {
          organizationId: DEFAULT_ORG_ID,
          facilityId: DEFAULT_FACILITY_ID,
          patientId: pat.id,
          attendingDoctorId: doctorSharma.id,
          bedId: freeBed.id,
          department: doctorSharma.department,
          admissionAt: new Date(),
          reason: "Duplicate bill race test",
          status: "DISCHARGED",
          createdById: receptionUser.id,
        },
      });

      const [b1, b2] = await runWithBarrier([
        () => createBill({ patientId: pat.id, admissionId: adm.id, items: [] }, receptionActor),
        () => createBill({ patientId: pat.id, admissionId: adm.id, items: [] }, receptionActor),
      ]);
      const okCount = [b1, b2].filter((r) => r.status === "fulfilled").length;
      const fails = [b1, b2].filter((r) => r.status === "rejected");
      expect(okCount).toBe(1);
      expect(fails).toHaveLength(1);
      expect((fails[0] as PromiseRejectedResult).reason).toMatchObject({
        statusCode: 409,
        code: "DUPLICATE_ADMISSION_BILL",
      });
    });
  });

  describe("Auth & Governance Constraints (AuditLog null actor + EMAIL_EXISTS)", () => {
    it("allows anonymous LOGIN_FAILED AuditLog rows (actorUserId = null) and maps concurrent duplicate email to EMAIL_EXISTS", async () => {
      const log = await prisma.auditLog.create({
        data: {
          actorUserId: null,
          action: "LOGIN_FAILED",
          entityType: "User",
          entityId: "anonymous-target",
          details: { attemptedEmail: "unknown@hims.demo", actorType: "ANONYMOUS" },
        },
      });
      expect(log.actorUserId).toBeNull();

      const dupEmail = `race-dup-${Date.now()}@hims.demo`;
      const [u1, u2] = await runWithBarrier([
        () =>
          createUser(
            {
              name: "Concurrent Staff 1",
              email: dupEmail,
              password: "Password@123",
              role: "RECEPTION",
            },
            adminActor
          ),
        () =>
          createUser(
            {
              name: "Concurrent Staff 2",
              email: dupEmail,
              password: "Password@123",
              role: "RECEPTION",
            },
            adminActor
          ),
      ]);
      expect([u1, u2].filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const uFail = [u1, u2].filter((r) => r.status === "rejected");
      expect(uFail).toHaveLength(1);
      expect((uFail[0] as PromiseRejectedResult).reason).toMatchObject({
        statusCode: 409,
        code: "EMAIL_EXISTS",
      });
    });
  });

  describe("H-11: Concurrent Administrator Floor", () => {
    it("prevents concurrent deactivations/demotions from leaving zero active admins", async () => {
      const ts = Date.now();
      const extraA = await prisma.user.create({
        data: {
          name: "Race Admin A",
          email: `race-admin-a-${ts}@hims.demo`,
          passwordHash: adminUser.name, // test row only
          role: "ADMIN",
          active: true,
        },
      });
      const extraB = await prisma.user.create({
        data: {
          name: "Race Admin B",
          email: `race-admin-b-${ts}@hims.demo`,
          passwordHash: adminUser.name,
          role: "ADMIN",
          active: true,
        },
      });
      await prisma.facilityMembership.createMany({
        data: [extraA, extraB].map((u) => ({
          userId: u.id,
          organizationId: DEFAULT_ORG_ID,
          facilityId: DEFAULT_FACILITY_ID,
          departmentId: DEFAULT_DEPARTMENT_ID,
          role: "ADMIN" as const,
          active: true,
        })),
      });

      // Temporarily deactivate other seeded admins inside test DB? Wait: leave admin@hims.demo active
      // and test disabling down to last admin! Actually deactivate extraA/extraB & count if seeded admin disabled in TX:
      // To prove floor on himss_pg_test safely without breaking admin@hims.demo permanently:
      // Test mutating extraA & extraB while admin@hims.demo is temporarily toggled false inside test & restored in finally!
      await prisma.user.update({
        where: { id: adminUser.id },
        data: { active: false },
      });

      try {
        const extraActorA: AuthenticatedUser = {
          id: extraA.id,
          name: extraA.name,
          email: extraA.email,
          role: "ADMIN",
          active: true,
          organizationId: DEFAULT_ORG_ID,
          facilityId: DEFAULT_FACILITY_ID,
        };
        const extraActorB: AuthenticatedUser = {
          id: extraB.id,
          name: extraB.name,
          email: extraB.email,
          role: "ADMIN",
          active: true,
          organizationId: DEFAULT_ORG_ID,
          facilityId: DEFAULT_FACILITY_ID,
        };

        const [d1, d2] = await runWithBarrier([
          () => updateUser(extraA.id, { active: false }, extraActorB),
          () => updateUser(extraB.id, { active: false }, extraActorA),
        ]);

        const succeeded = [d1, d2].filter((r) => r.status === "fulfilled");
        expect(succeeded.length).toBeLessThanOrEqual(1);

        const activeAdmins = await prisma.user.count({
          where: { role: "ADMIN", active: true },
        });
        expect(activeAdmins).toBeGreaterThanOrEqual(1);
      } finally {
        await prisma.user.update({
          where: { id: adminUser.id },
          data: { active: true },
        });
        await prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
          await tx.auditLog.deleteMany({
            where: { actorUserId: { in: [extraA.id, extraB.id] } },
          });
          await tx.facilityMembership.deleteMany({
            where: { userId: { in: [extraA.id, extraB.id] } },
          });
          await tx.user.deleteMany({
            where: { id: { in: [extraA.id, extraB.id] } },
          });
        });
      }
    });
  });

  describe("Service-Boundary Direct Authorization (Real PostgreSQL)", () => {
    it("blocks direct unauthorized/inactive service calls without HTTP route wrapper and leaves zero rows written", async () => {
      const inactiveReception: AuthenticatedUser = { ...receptionActor, active: false };
      const rogueEmail = `rogue-svc-${Date.now()}@hims.demo`;

      await expect(
        createUser(
          { name: "Rogue", email: rogueEmail, password: "Password@123", role: "ADMIN" },
          receptionActor
        )
      ).rejects.toMatchObject({ statusCode: 403 });
      expect(await prisma.user.findUnique({ where: { email: rogueEmail } })).toBeNull();

      await expect(
        createPatient(
          {
            fullName: "Unauthorized Direct Service",
            ageYears: 30,
            gender: "MALE",
            phone: "+91-98001-12233",
            address: "10 Bypass Road",
            emergencyContactName: "Guard",
            emergencyContactPhone: "+91-98000-00000",
          },
          doctorActor
        )
      ).rejects.toMatchObject({ statusCode: 403 });

      await expect(
        createBill({ patientId: "any", items: [] }, inactiveReception)
      ).rejects.toMatchObject({ statusCode: 401 });

      await expect(
        recordPayment("any", { amountPaise: 100, mode: "CASH" }, doctorActor)
      ).rejects.toMatchObject({ statusCode: 403 });

      await expect(
        createAdmission(
          { patientId: "any", attendingDoctorId: doctorSharma.id, bedId: "any", department: "Cardiology", reason: "Bypass" },
          doctorActor
        )
      ).rejects.toMatchObject({ statusCode: 403 });

      await expect(listAuditLogs(receptionActor)).rejects.toMatchObject({ statusCode: 403 });
      await expect(getOperationsReport({}, doctorActor)).rejects.toMatchObject({ statusCode: 403 });
    });
  });
});
