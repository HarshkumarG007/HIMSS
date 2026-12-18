import { randomInt } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withTransaction } from "@/lib/prisma";
import { createPatient } from "@/services/patient-service";
import { createAppointment } from "@/services/appointment-service";
import { createAdmission } from "@/services/ward-admission-service";
import { createBill, recordPayment } from "@/services/billing-service";
import { processDischarge } from "@/services/discharge-service";
import { updateUser } from "@/services/user-service";
import { MAX_BOOKING_HORIZON_DAYS } from "@/validators/appointment";
import type { AuthenticatedUser } from "@/lib/rbac";
import { DEFAULT_DEPARTMENT_ID, DEFAULT_FACILITY_ID, DEFAULT_ORG_ID } from "@/lib/tenant";
import {
  assertSafePgTestDatabaseUrl,
  createTestPrismaClient,
  runWithBarrier,
} from "./pg-test-helper";

assertSafePgTestDatabaseUrl();
const prisma = createTestPrismaClient();

let receptionActor!: AuthenticatedUser;
let adminActor!: AuthenticatedUser;
let doctorSharma!: { id: string; userId: string; department: string };

async function createTestPatientsBatch(prefix: string, count: number) {
  const ts = Date.now();
  const rows = Array.from({ length: count }, (_, idx) => {
    const num = String((ts + idx) % 100000).padStart(5, "0");
    return {
      organizationId: DEFAULT_ORG_ID,
      facilityId: DEFAULT_FACILITY_ID,
      id: `${prefix}-pat-${ts}-${idx}`,
      uhid: `PG-${prefix}-${ts}-${idx}`,
      fullName: `${prefix} Patient ${idx} ${ts}`,
      canonicalName: `${prefix.toLowerCase()} patient ${idx} ${ts}`,
      ageYears: 30 + idx,
      gender: (idx % 2 === 0 ? "MALE" : "FEMALE") as "MALE" | "FEMALE",
      phone: `+91-97100-${num}`,
      canonicalPhone: `97100${num}`,
      address: `${10 + idx} Test Avenue`,
      emergencyContactName: "Test Guardian",
      emergencyContactPhone: "+91-98000-00010",
    };
  });
  await prisma.patient.createMany({ data: rows });
  return rows;
}

async function createTempWardWithBeds(prefix: string, bedCount: number) {
  const ward = await prisma.ward.create({
    data: {
      organizationId: DEFAULT_ORG_ID,
      facilityId: DEFAULT_FACILITY_ID,
      name: `${prefix}-Ward`,
      type: "GENERAL",
      dailyRatePaise: 150_000,
    },
  });
  const beds = await Promise.all(
    Array.from({ length: bedCount }, (_, idx) =>
      prisma.bed.create({
        data: {
          organizationId: DEFAULT_ORG_ID,
          facilityId: DEFAULT_FACILITY_ID,
          wardId: ward.id,
          roomNumber: `${prefix}-R${idx + 1}`,
          bedNumber: `${prefix}-B${idx + 1}`,
          type: "GENERAL",
          status: "AVAILABLE",
          dailyRatePaise: 150_000,
        },
      })
    )
  );
  return { ward, beds };
}

describe("Gate 2 — Real PostgreSQL Concurrency, Rollback, Trigger & Constraint Verification", () => {
  beforeAll(async () => {
    const rec = await prisma.user.findUniqueOrThrow({
      where: { email: "reception@hims.demo" },
    });
    const adm = await prisma.user.findUniqueOrThrow({
      where: { email: "admin@hims.demo" },
    });
    const doc = await prisma.user.findUniqueOrThrow({
      where: { email: "dr.sharma@hims.demo" },
      include: { doctorProfiles: { where: { facilityId: DEFAULT_FACILITY_ID } } },
    });
    const docProfile = doc.doctorProfiles[0];
    if (!docProfile) {
      throw new Error("Missing seeded dr.sharma doctor profile");
    }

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
    doctorSharma = {
      id: docProfile.id,
      userId: doc.id,
      department: docProfile.department,
    };
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("CC-01: prevents appointment double-booking under 8-way concurrent burst on the same doctor & slot", async () => {
    const patients = await createTestPatientsBatch(`cc01`, 8);
    const offsetMinutes = randomInt(2 * 24 * 60, (MAX_BOOKING_HORIZON_DAYS - 1) * 24 * 60);
    const slot = new Date(Date.now() + offsetMinutes * 60 * 1000);
    slot.setSeconds(0, 0);
    const slotIso = slot.toISOString();
    console.info(`[CC-01] slotAt=${slotIso}`);

    let createdAppointmentId: string | null = null;
    try {
      const settled = await runWithBarrier(
        patients.map((pat, idx) => () =>
          createAppointment(
            {
              patientId: pat.id,
              doctorId: doctorSharma.id,
              department: doctorSharma.department,
              scheduledAt: slotIso,
              reason: `Concurrent slot booking ${idx}`,
            },
            receptionActor
          )
        )
      );

      const fulfilled = settled.filter(
        (r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof createAppointment>>> =>
          r.status === "fulfilled"
      );
      const rejected = settled.filter((r) => r.status === "rejected");

      createdAppointmentId = fulfilled[0]?.value.id ?? null;

      expect(fulfilled, `slotAt=${slotIso}`).toHaveLength(1);
      expect(rejected, `slotAt=${slotIso}`).toHaveLength(7);
      for (const fail of rejected) {
        expect((fail as PromiseRejectedResult).reason, `slotAt=${slotIso}`).toMatchObject({
          statusCode: 409,
          code: "SLOT_ALREADY_BOOKED",
        });
      }

      const activeSlotRows = await prisma.appointment.count({
        where: {
          doctorId: doctorSharma.id,
          scheduledAt: slot,
          status: { not: "CANCELLED" },
        },
      });
      expect(activeSlotRows, `slotAt=${slotIso}`).toBe(1);
    } finally {
      if (createdAppointmentId) {
        await prisma.appointment.deleteMany({ where: { id: createdAppointmentId } });
      }
      await prisma.patient.deleteMany({
        where: { id: { in: patients.map((p) => p.id) } },
      });
    }
  });

  it("CC-02: serializes 8-way bed allocation burst with FOR UPDATE NOWAIT (0 internal 500s) and blocks duplicate patient admissions", async () => {
    const ts = Date.now();
    const [{ beds }, patients] = await Promise.all([
      createTempWardWithBeds(`CC02-${ts}`, 3),
      createTestPatientsBatch(`cc02`, 9),
    ]);
    const contestedBed = beds[0];
    const burstPatients = patients.slice(0, 8);
    const singlePat = patients[8];

    const settled = await runWithBarrier(
      burstPatients.map((pat, idx) => () =>
        createAdmission(
          {
            patientId: pat.id,
            attendingDoctorId: doctorSharma.id,
            bedId: contestedBed.id,
            department: doctorSharma.department,
            reason: `NOWAIT bed contention race ${idx}`,
          },
          receptionActor
        )
      )
    );

    const fulfilled = settled.filter((r) => r.status === "fulfilled");
    const rejected = settled.filter((r) => r.status === "rejected");

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(7);
    for (const fail of rejected) {
      expect((fail as PromiseRejectedResult).reason).toMatchObject({
        statusCode: 409,
        code: "BED_NOT_AVAILABLE",
      });
    }

    const [bedState, activeAdmsOnBed] = await Promise.all([
      prisma.bed.findUniqueOrThrow({ where: { id: contestedBed.id } }),
      prisma.admission.count({
        where: { bedId: contestedBed.id, status: "ADMITTED" },
      }),
    ]);
    expect(bedState.status).toBe("OCCUPIED");
    expect(activeAdmsOnBed).toBe(1);

    // Same patient racing across 2 distinct AVAILABLE beds must allocate only 1 bed
    const twoBedRace = await runWithBarrier([
      () =>
        createAdmission(
          {
            patientId: singlePat.id,
            attendingDoctorId: doctorSharma.id,
            bedId: beds[1].id,
            department: doctorSharma.department,
            reason: "Same patient race bed 1",
          },
          receptionActor
        ),
      () =>
        createAdmission(
          {
            patientId: singlePat.id,
            attendingDoctorId: doctorSharma.id,
            bedId: beds[2].id,
            department: doctorSharma.department,
            reason: "Same patient race bed 2",
          },
          receptionActor
        ),
    ]);

    expect(twoBedRace.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const twoBedFails = twoBedRace.filter((r) => r.status === "rejected");
    expect(twoBedFails).toHaveLength(1);
    expect((twoBedFails[0] as PromiseRejectedResult).reason).toMatchObject({
      statusCode: 409,
      code: "PATIENT_ALREADY_ADMITTED",
    });

    const activeAdmsForPat = await prisma.admission.count({
      where: { patientId: singlePat.id, status: "ADMITTED" },
    });
    expect(activeAdmsForPat).toBe(1);
  });

  it("CC-03: prevents concurrent full and partial overpayments under Bill FOR UPDATE lock", async () => {
    const ts = Date.now();
    const pat = await createPatient(
      {
        fullName: `Pay Race Patient ${ts}`,
        ageYears: 39,
        gender: "MALE",
        phone: `+91-97400-${String(ts % 100000).padStart(5, "0")}`,
        address: "40 Payment Circle, Hyderabad",
        emergencyContactName: "Pay Guardian",
        emergencyContactPhone: "+91-98000-00040",
      },
      receptionActor
    );

    const fullBill = await createBill(
      {
        patientId: pat.id,
        taxRateBps: 0,
        items: [
          {
            category: "CONSULTATION",
            description: "Full race fee",
            quantity: 1,
            unitPricePaise: 200_000,
          },
        ],
      },
      receptionActor
    );

    const fullSettled = await runWithBarrier(
      Array.from({ length: 5 }, (_, idx) => () =>
        recordPayment(
          fullBill.id,
          {
            amountPaise: 200_000,
            mode: "UPI",
            reference: `UPI-FULL-${ts}-${idx}`,
          },
          receptionActor
        )
      )
    );

    expect(fullSettled.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const fullRejects = fullSettled.filter((r) => r.status === "rejected");
    expect(fullRejects).toHaveLength(4);
    for (const fail of fullRejects) {
      expect([409, 422]).toContain(
        ((fail as PromiseRejectedResult).reason as { statusCode?: number }).statusCode
      );
    }

    const settledBill = await prisma.bill.findUniqueOrThrow({
      where: { id: fullBill.id },
      include: { payments: true },
    });
    expect(settledBill.paymentStatus).toBe("PAID");
    expect(settledBill.amountPaidPaise).toBe(200_000);
    expect(settledBill.balancePaise).toBe(0);
    expect(settledBill.payments).toHaveLength(1);

    // Concurrent partial payments exceeding bill total (3 x 100,000 against 200,000)
    const partialBill = await createBill(
      {
        patientId: pat.id,
        taxRateBps: 0,
        items: [
          {
            category: "PROCEDURE",
            description: "Partial race item",
            quantity: 2,
            unitPricePaise: 100_000,
          },
        ],
      },
      receptionActor
    );

    const partialSettled = await runWithBarrier(
      Array.from({ length: 3 }, (_, idx) => () =>
        recordPayment(
          partialBill.id,
          {
            amountPaise: 100_000,
            mode: "CARD",
            reference: `CARD-PART-${ts}-${idx}`,
          },
          receptionActor
        )
      )
    );

    expect(partialSettled.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    expect(partialSettled.filter((r) => r.status === "rejected")).toHaveLength(1);
    const finalPartial = await prisma.bill.findUniqueOrThrow({
      where: { id: partialBill.id },
      include: { payments: true },
    });
    expect(finalPartial.amountPaidPaise).toBe(200_000);
    expect(finalPartial.balancePaise).toBe(0);
    expect(finalPartial.payments).toHaveLength(2);
  });

  it("CC-04: enforces unpaid dues block, atomic double-discharge exclusion, bed release, and transaction rollback", async () => {
    const ts = Date.now();
    const { beds } = await createTempWardWithBeds(`CC04-${ts}`, 2);
    const admBed = beds[0];
    const rollbackTestBed = beds[1];

    const pat = await createPatient(
      {
        fullName: `Discharge Race Patient ${ts}`,
        ageYears: 48,
        gender: "FEMALE",
        phone: `+91-97500-${String(ts % 100000).padStart(5, "0")}`,
        address: "50 Discharge Lane, Chennai",
        emergencyContactName: "Discharge Guardian",
        emergencyContactPhone: "+91-98000-00050",
      },
      receptionActor
    );

    const createdAdm = await createAdmission(
      {
        patientId: pat.id,
        attendingDoctorId: doctorSharma.id,
        bedId: admBed.id,
        department: doctorSharma.department,
        reason: "Discharge atomicity verification",
      },
      receptionActor
    );

    await prisma.billItem.create({
      data: {
        organizationId: DEFAULT_ORG_ID,
        facilityId: DEFAULT_FACILITY_ID,
        billId: createdAdm.bill.id,
        category: "ROOM_BED",
        description: "IPD Stay Charge",
        quantity: 1,
        unitPricePaise: 150_000,
        totalPaise: 150_000,
      },
    });
    await prisma.bill.update({
      where: { id: createdAdm.bill.id },
      data: {
        subtotalPaise: 150_000,
        taxRateBps: 0,
        taxPaise: 0,
        grandTotalPaise: 150_000,
        balancePaise: 150_000,
      },
    });

    // Unpaid dues blocked cleanly & RECEPTION cannot override
    await expect(
      processDischarge(
        {
          admissionId: createdAdm.id,
          diagnosis: "Recovered",
          summary: "Ready for discharge once settled.",
          advice: "Follow up in 7 days.",
        },
        receptionActor
      )
    ).rejects.toMatchObject({ statusCode: 409, code: "OUTSTANDING_DUES_BLOCKED" });

    await expect(
      processDischarge(
        {
          admissionId: createdAdm.id,
          diagnosis: "Recovered",
          summary: "Attempt unauthorized override",
          advice: "Follow up",
          allowPendingDuesOverride: true,
          overrideReason: "Reception must never override dues",
        },
        receptionActor
      )
    ).rejects.toMatchObject({ statusCode: 403 });

    // Settle dues and verify 2-way concurrent discharge atomicity
    await recordPayment(
      createdAdm.bill.id,
      { amountPaise: 150_000, mode: "CASH" },
      receptionActor
    );

    const [d1, d2] = await runWithBarrier([
      () =>
        processDischarge(
          {
            admissionId: createdAdm.id,
            diagnosis: "Stable recovery",
            summary: "Discharge attempt 1",
            advice: "Continue rest",
          },
          receptionActor
        ),
      () =>
        processDischarge(
          {
            admissionId: createdAdm.id,
            diagnosis: "Stable recovery",
            summary: "Discharge attempt 2",
            advice: "Continue rest",
          },
          receptionActor
        ),
    ]);

    expect([d1, d2].filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const dFails = [d1, d2].filter((r) => r.status === "rejected");
    expect(dFails).toHaveLength(1);
    expect((dFails[0] as PromiseRejectedResult).reason).toMatchObject({
      statusCode: 409,
      code: "ALREADY_DISCHARGED",
    });

    const [finalAdm, finalBed, dischargeCount] = await Promise.all([
      prisma.admission.findUniqueOrThrow({ where: { id: createdAdm.id } }),
      prisma.bed.findUniqueOrThrow({ where: { id: admBed.id } }),
      prisma.discharge.count({ where: { admissionId: createdAdm.id } }),
    ]);
    expect(finalAdm.status).toBe("DISCHARGED");
    expect(finalBed.status).toBe("AVAILABLE");
    expect(dischargeCount).toBe(1);

    // Explicit mid-transaction rollback verification
    await expect(
      withTransaction(async (tx) => {
        await tx.bed.update({
          where: { id: rollbackTestBed.id },
          data: { status: "CLEANING" },
        });
        throw new Error("SIMULATED_MID_TX_ABORT");
      })
    ).rejects.toThrow("SIMULATED_MID_TX_ABORT");

    const bedAfterRollback = await prisma.bed.findUniqueOrThrow({
      where: { id: rollbackTestBed.id },
    });
    expect(bedAfterRollback.status).toBe("AVAILABLE");
  });

  it("enforces AuditLog append-only trigger against raw SQL UPDATE and DELETE", async () => {
    const row = await prisma.auditLog.create({
      data: {
        organizationId: DEFAULT_ORG_ID,
        facilityId: DEFAULT_FACILITY_ID,
        actorUserId: adminActor.id,
        action: "GATE2_TRIGGER_PROBE",
        entityType: "System",
        entityId: `probe-${Date.now()}`,
        details: { test: true },
      },
    });

    await expect(
      prisma.$executeRaw`
        UPDATE "AuditLog"
        SET "action" = 'TAMPERED_ACTION'
        WHERE "id" = ${row.id}
      `
    ).rejects.toThrow(/append-only/i);

    await expect(
      prisma.$executeRaw`
        DELETE FROM "AuditLog"
        WHERE "id" = ${row.id}
      `
    ).rejects.toThrow(/append-only/i);

    const intact = await prisma.auditLog.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(intact.action).toBe("GATE2_TRIGGER_PROBE");
  });

  it("verifies custom PostgreSQL indexes, triggers, CHECK constraints, and raw constraint rejection", async () => {
    const ts = Date.now();
    const [indexes, checks, triggers] = await Promise.all([
      prisma.$queryRaw<Array<{ indexname: string }>>`
        SELECT "indexname" FROM pg_indexes WHERE schemaname = 'public'
      `,
      prisma.$queryRaw<Array<{ conname: string }>>`
        SELECT "conname" FROM pg_constraint WHERE contype = 'c'
      `,
      prisma.$queryRaw<Array<{ tgname: string }>>`
        SELECT t.tgname
        FROM pg_trigger t
        JOIN pg_class c ON c.oid = t.tgrelid
        WHERE c.relname = 'AuditLog' AND NOT t.tgisinternal
      `,
    ]);

    const idxSet = new Set(indexes.map((r) => r.indexname));
    const chkSet = new Set(checks.map((r) => r.conname));
    const tgSet = new Set(triggers.map((r) => r.tgname));

    for (const idx of [
      "uniq_doctor_active_appointment_slot",
      "uniq_active_admission_patient",
      "uniq_active_admission_bed",
      "LoginAttempt_lockedUntil_idx",
      "LoginAttempt_updatedAt_idx",
      "Patient_org_fac_canon_name_phone_idx",
      "Consultation_authoredByUserId_idx",
    ]) {
      expect(idxSet.has(idx), `Missing index ${idx}`).toBe(true);
    }

    for (const chk of [
      "BillItem_quantity_positive",
      "BillItem_unit_price_nonneg",
      "BillItem_total_matches",
      "Bill_subtotal_nonneg",
      "Bill_discount_bounds",
      "Bill_tax_rate_bounds",
      "Bill_tax_nonneg",
      "Bill_grand_total_formula",
      "Bill_amount_paid_bounds",
      "Bill_balance_formula",
      "Payment_amount_positive",
      "Discharge_override_reason_required",
    ]) {
      expect(chkSet.has(chk), `Missing CHECK constraint ${chk}`).toBe(true);
    }

    expect(tgSet.has("trg_audit_log_immutable")).toBe(true);

    // Confirm raw SQL writes violating financial CHECKs fail at PostgreSQL boundary
    const pat = await createPatient(
      {
        fullName: `Check Constraint Pat ${ts}`,
        ageYears: 34,
        gender: "OTHER",
        phone: `+91-97600-${String(ts % 100000).padStart(5, "0")}`,
        address: "60 Constraint Blvd",
        emergencyContactName: "Constraint Guardian",
        emergencyContactPhone: "+91-98000-00060",
      },
      receptionActor
    );

    const bill = await createBill(
      { patientId: pat.id, taxRateBps: 0, items: [] },
      receptionActor
    );

    await expect(
      prisma.$executeRaw`
        INSERT INTO "Payment" ("id", "organizationId", "facilityId", "billId", "amountPaise", "mode", "recordedById")
        VALUES (${`pay-bad-${ts}`}, ${DEFAULT_ORG_ID}, ${DEFAULT_FACILITY_ID}, ${bill.id}, ${-100}, 'CASH'::"PaymentMode", ${receptionActor.id})
      `
    ).rejects.toThrow(/Payment_amount_positive/);

    await expect(
      prisma.$executeRaw`
        UPDATE "Bill"
        SET "amountPaidPaise" = 500
        WHERE "id" = ${bill.id}
      `
    ).rejects.toThrow(/Bill_amount_paid_bounds/);
  });

  it("preserves the last active Admin invariant under concurrent role demotion", async () => {
    const ts = Date.now();
    const extraA = await prisma.user.create({
      data: {
        name: "Demote Admin A",
        email: `demote-admin-a-${ts}@hims.demo`,
        passwordHash: "synthetic-test-hash",
        role: "ADMIN",
        active: true,
      },
    });
    const extraB = await prisma.user.create({
      data: {
        name: "Demote Admin B",
        email: `demote-admin-b-${ts}@hims.demo`,
        passwordHash: "synthetic-test-hash",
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

    await prisma.user.update({
      where: { id: adminActor.id },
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

      const [r1, r2] = await runWithBarrier([
        () => updateUser(extraA.id, { role: "RECEPTION" }, extraActorB),
        () => updateUser(extraB.id, { role: "RECEPTION" }, extraActorA),
      ]);

      expect([r1, r2].filter((r) => r.status === "fulfilled").length).toBeLessThanOrEqual(1);
      const remainingAdmins = await prisma.user.count({
        where: { role: "ADMIN", active: true },
      });
      expect(remainingAdmins).toBeGreaterThanOrEqual(1);
    } finally {
      await prisma.user.update({
        where: { id: adminActor.id },
        data: { active: true },
      });
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
        await tx.auditLog.deleteMany({
          where: {
            OR: [
              { actorUserId: { in: [extraA.id, extraB.id] } },
              { entityId: { in: [extraA.id, extraB.id] } },
            ],
          },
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

  it("preserves last active Admin under mixed concurrent deactivation + demotion race", async () => {
    const ts = Date.now();
    const mixA = await prisma.user.create({
      data: {
        name: "Mixed Admin A",
        email: `mix-admin-a-${ts}@hims.demo`,
        passwordHash: "synthetic-test-hash",
        role: "ADMIN",
        active: true,
      },
    });
    const mixB = await prisma.user.create({
      data: {
        name: "Mixed Admin B",
        email: `mix-admin-b-${ts}@hims.demo`,
        passwordHash: "synthetic-test-hash",
        role: "ADMIN",
        active: true,
      },
    });
    await prisma.facilityMembership.createMany({
      data: [mixA, mixB].map((u) => ({
        userId: u.id,
        organizationId: DEFAULT_ORG_ID,
        facilityId: DEFAULT_FACILITY_ID,
        departmentId: DEFAULT_DEPARTMENT_ID,
        role: "ADMIN" as const,
        active: true,
      })),
    });

    await prisma.user.update({
      where: { id: adminActor.id },
      data: { active: false },
    });

    try {
      const actorA: AuthenticatedUser = {
        id: mixA.id,
        name: mixA.name,
        email: mixA.email,
        role: "ADMIN",
        active: true,
        organizationId: DEFAULT_ORG_ID,
        facilityId: DEFAULT_FACILITY_ID,
      };
      const actorB: AuthenticatedUser = {
        id: mixB.id,
        name: mixB.name,
        email: mixB.email,
        role: "ADMIN",
        active: true,
        organizationId: DEFAULT_ORG_ID,
        facilityId: DEFAULT_FACILITY_ID,
      };

      const [resDeactivate, resDemote] = await runWithBarrier([
        () => updateUser(mixA.id, { active: false }, actorB),
        () => updateUser(mixB.id, { role: "RECEPTION" }, actorA),
      ]);

      const settled = [resDeactivate, resDemote];
      const ok = settled.filter((r) => r.status === "fulfilled");
      const rej = settled.filter((r) => r.status === "rejected");

      expect(ok).toHaveLength(1);
      expect(rej).toHaveLength(1);
      expect((rej[0] as PromiseRejectedResult).reason).toMatchObject({
        statusCode: 422,
        code: "CANNOT_REMOVE_LAST_ADMIN",
      });

      const activeAdmins = await prisma.user.count({
        where: { role: "ADMIN", active: true },
      });
      expect(activeAdmins).toBe(1);
    } finally {
      await prisma.user.update({
        where: { id: adminActor.id },
        data: { active: true },
      });
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL hims.allow_audit_purge = 'on'`;
        await tx.auditLog.deleteMany({
          where: {
            OR: [
              { actorUserId: { in: [mixA.id, mixB.id] } },
              { entityId: { in: [mixA.id, mixB.id] } },
            ],
          },
        });
        await tx.facilityMembership.deleteMany({
          where: { userId: { in: [mixA.id, mixB.id] } },
        });
        await tx.user.deleteMany({
          where: { id: { in: [mixA.id, mixB.id] } },
        });
      });
    }
  });
});
