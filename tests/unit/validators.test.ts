import { describe, expect, it } from "vitest";
import { createPatientSchema } from "@/validators/patient";
import { createAppointmentSchema } from "@/validators/appointment";
import { createConsultationSchema } from "@/validators/consultation";
import { createAdmissionSchema, updateBedStatusSchema } from "@/validators/ward-bed";
import {
  billItemInputSchema,
  createBillSchema,
  idempotencyKeySchema,
  recordPaymentSchema,
} from "@/validators/billing";
import { createDischargeSchema } from "@/validators/discharge";

describe("Domain Zod validators", () => {
  it("validates patient registration payload and rejects bad age/phone", () => {
    const valid = createPatientSchema.safeParse({
      fullName: "Nikhil Joshi",
      ageYears: 35,
      gender: "MALE",
      phone: "+91-98111-22334",
      address: "101 Civil Lines, Jaipur",
      emergencyContactName: "Ritu Joshi",
      emergencyContactPhone: "+91-98111-22335",
    });
    expect(valid.success).toBe(true);

    expect(
      createPatientSchema.safeParse({
        fullName: "Nikhil Joshi",
        dateOfBirth: "2999-01-01",
        ageYears: 35,
        gender: "MALE",
        phone: "+91-98111-22334",
        address: "101 Civil Lines, Jaipur",
        emergencyContactName: "Ritu Joshi",
        emergencyContactPhone: "+91-98111-22335",
      }).success
    ).toBe(false);

    const invalid = createPatientSchema.safeParse({
      fullName: "Nikhil Joshi",
      ageYears: -5,
      gender: "MALE",
      phone: "abc",
      address: "101 Civil Lines",
      emergencyContactName: "Ritu Joshi",
      emergencyContactPhone: "123",
    });
    expect(invalid.success).toBe(false);
  });

  it("validates appointment dates and rejects invalid date strings", () => {
    expect(
      createAppointmentSchema.safeParse({
        patientId: "p1",
        doctorId: "d1",
        department: "Cardiology",
        scheduledAt: "2026-12-16T10:30:00.000Z",
        reason: "Chest discomfort evaluation",
      }).success
    ).toBe(true);

    expect(
      createAppointmentSchema.safeParse({
        patientId: "p1",
        doctorId: "d1",
        department: "Cardiology",
        scheduledAt: "not-a-date",
        reason: "Checkup",
      }).success
    ).toBe(false);
  });

  it("validates consultation with prescription items", () => {
    const res = createConsultationSchema.safeParse({
      appointmentId: "appt_1",
      symptoms: "Fever and cough",
      diagnosis: "Viral URI",
      notes: "Hydration advised",
      advice: "Rest 3 days",
      prescriptions: [
        {
          medicineName: "Paracetamol",
          dosage: "500mg",
          frequency: "1-0-1",
          duration: "3 days",
        },
      ],
    });
    expect(res.success).toBe(true);
  });

  it("prevents setting bed status manually to OCCUPIED", () => {
    expect(updateBedStatusSchema.safeParse({ status: "OCCUPIED" }).success).toBe(false);
    expect(updateBedStatusSchema.safeParse({ status: "CLEANING" }).success).toBe(true);
    expect(
      createAdmissionSchema.safeParse({
        patientId: "p1",
        attendingDoctorId: "d1",
        bedId: "b1",
        department: "General Medicine",
        reason: "Inpatient observation",
      }).success
    ).toBe(true);
  });

  it("rejects zero/negative payments and negative bill quantities", () => {
    expect(
      recordPaymentSchema.safeParse({ amountPaise: 0, mode: "UPI" }).success
    ).toBe(false);
    expect(
      recordPaymentSchema.safeParse({ amountPaise: 50000, mode: "UPI" }).success
    ).toBe(false);
    expect(
      recordPaymentSchema.safeParse({
        amountPaise: 50000,
        mode: "UPI",
        reference: "UPI-2026-01",
      }).success
    ).toBe(true);
    expect(
      recordPaymentSchema.safeParse({ amountPaise: 50000, mode: "CASH" }).success
    ).toBe(true);
    expect(
      billItemInputSchema.safeParse({
        category: "ROOM_BED",
        description: "General Bed",
        quantity: 0,
        unitPricePaise: 150000,
      }).success
    ).toBe(false);
  });

  it("validates discharge payload", () => {
    expect(
      createDischargeSchema.safeParse({
        admissionId: "adm_1",
        diagnosis: "Recovered",
        summary: "Vitals normal at discharge.",
        advice: "Continue oral fluids.",
      }).success
    ).toBe(true);
  });

  it("rejects INT4 / line-total overflows in billing validators", () => {
    expect(
      billItemInputSchema.safeParse({
        category: "SURGERY",
        description: "Overflow test",
        quantity: 1000,
        unitPricePaise: 100_000_000,
      }).success
    ).toBe(false);

    expect(
      createBillSchema.safeParse({
        patientId: "pat_1",
        items: [
          { category: "PROCEDURE", description: "A", quantity: 10, unitPricePaise: 100_000_000 },
          { category: "PROCEDURE", description: "B", quantity: 10, unitPricePaise: 100_000_000 },
          { category: "PROCEDURE", description: "C", quantity: 10, unitPricePaise: 100_000_000 },
        ],
      }).success
    ).toBe(false);

    expect(
      recordPaymentSchema.safeParse({
        amountPaise: 3_000_000_000,
        mode: "CASH",
      }).success
    ).toBe(false);

    expect(
      idempotencyKeySchema.safeParse("pay_m1_valid_key_01").success
    ).toBe(true);
    expect(idempotencyKeySchema.safeParse("no spaces allowed").success).toBe(false);
  });
});
