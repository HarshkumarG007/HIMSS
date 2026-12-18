import { describe, expect, it, vi } from "vitest";
import type { AuthenticatedUser } from "@/lib/rbac";

const { prismaMock } = vi.hoisted(() => {
  const prismaMock = {
    $transaction: vi.fn(),
    user: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), count: vi.fn() },
    doctor: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    patient: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), count: vi.fn() },
    appointment: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), count: vi.fn() },
    consultation: { findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
    ward: { findMany: vi.fn(), create: vi.fn() },
    bed: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), groupBy: vi.fn() },
    admission: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), count: vi.fn() },
    bill: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), aggregate: vi.fn() },
    discharge: { findMany: vi.fn(), create: vi.fn() },
    auditLog: { findMany: vi.fn(), create: vi.fn(), count: vi.fn() },
  };
  return { prismaMock };
});

vi.mock("@/lib/prisma", () => ({
  prisma: prismaMock,
  withTransaction: vi.fn(async () => {
    throw new Error("DB should never be reached when service authorization rejects");
  }),
}));

import { createUser, listUsers, updateUser } from "@/services/user-service";
import { createDoctor, listDoctors, updateDoctor } from "@/services/doctor-service";
import { createPatient, getPatientProfile, listPatients, updatePatient } from "@/services/patient-service";
import { createAppointment, getAppointmentById, listAppointments, updateAppointmentStatus } from "@/services/appointment-service";
import { listConsultations, saveConsultation } from "@/services/consultation-service";
import { createAdmission, createBed, createWard, getAdmissionById, listAdmissions, listWardsWithBeds, updateBedStatus } from "@/services/ward-admission-service";
import {
  addBillItem,
  createBill,
  deleteBillItem,
  getBillById,
  listBills,
  recordPayment,
  recordPaymentWithStatus,
  updateBillAdjustments,
  updateBillItem,
} from "@/services/billing-service";
import { listDischarges, processDischarge } from "@/services/discharge-service";
import { exportAuditLogsSnapshot, getDashboardSummary, getOperationsReport, listAuditLogs } from "@/services/dashboard-service";

const ADMIN: AuthenticatedUser = { id: "u_adm", name: "Admin", email: "adm@hims.demo", role: "ADMIN", active: true };
const RECEPTION: AuthenticatedUser = { id: "u_rec", name: "Rec", email: "rec@hims.demo", role: "RECEPTION", active: true };
const DOCTOR: AuthenticatedUser = { id: "u_doc", name: "Doc", email: "doc@hims.demo", role: "DOCTOR", active: true, doctorId: "doc_1" };
const INACTIVE: AuthenticatedUser = { ...ADMIN, active: false };
const UNAUTH = null as unknown as AuthenticatedUser;

describe("Service-Boundary Direct Authorization (Independent of HTTP Route Guards)", () => {
  it("rejects unauthenticated (null) and inactive actors across all 9 services with 401 before touching DB", async () => {
    for (const badActor of [UNAUTH, INACTIVE]) {
      await expect(listUsers(badActor)).rejects.toMatchObject({ statusCode: 401 });
      await expect(listDoctors({}, badActor)).rejects.toMatchObject({ statusCode: 401 });
      await expect(listPatients({}, badActor)).rejects.toMatchObject({ statusCode: 401 });
      await expect(listAppointments({}, badActor)).rejects.toMatchObject({ statusCode: 401 });
      await expect(listConsultations(badActor)).rejects.toMatchObject({ statusCode: 401 });
      await expect(listWardsWithBeds(badActor)).rejects.toMatchObject({ statusCode: 401 });
      await expect(listAdmissions({}, badActor)).rejects.toMatchObject({ statusCode: 401 });
      await expect(listBills({}, badActor)).rejects.toMatchObject({ statusCode: 401 });
      await expect(listDischarges({}, badActor)).rejects.toMatchObject({ statusCode: 401 });
      await expect(getDashboardSummary(badActor)).rejects.toMatchObject({ statusCode: 401 });
      await expect(getOperationsReport({}, badActor)).rejects.toMatchObject({ statusCode: 401 });
      await expect(listAuditLogs(badActor)).rejects.toMatchObject({ statusCode: 401 });
      await expect(exportAuditLogsSnapshot(badActor)).rejects.toMatchObject({ statusCode: 401 });
    }
    expect(prismaMock.user.findMany).not.toHaveBeenCalled();
    expect(prismaMock.auditLog.findMany).not.toHaveBeenCalled();
    expect(prismaMock.auditLog.count).not.toHaveBeenCalled();
  });

  it("rejects unauthorized roles directly inside every domain service with 403", async () => {
    // User & Doctor admin-only ops
    await expect(listUsers(RECEPTION)).rejects.toMatchObject({ statusCode: 403 });
    await expect(createUser({ name: "X", email: "x@hims.demo", password: "Password@123", role: "RECEPTION" }, DOCTOR)).rejects.toMatchObject({ statusCode: 403 });
    await expect(updateUser("u1", { active: false }, RECEPTION)).rejects.toMatchObject({ statusCode: 403 });
    await expect(createDoctor({ name: "D", department: "Gen", speciality: "MD", phone: "9811111111", email: "d@hims.demo", availability: "AM", consultationFeePaise: 50000 }, RECEPTION)).rejects.toMatchObject({ statusCode: 403 });
    await expect(updateDoctor("d1", { active: false }, DOCTOR)).rejects.toMatchObject({ statusCode: 403 });

    // Patient write ops blocked for DOCTOR
    await expect(getPatientProfile("p1", UNAUTH)).rejects.toMatchObject({ statusCode: 401 });
    await expect(createPatient({ fullName: "Test", ageYears: 20, gender: "MALE", phone: "9811111111", address: "Addr 12", emergencyContactName: "Guard", emergencyContactPhone: "9822222222" }, DOCTOR)).rejects.toMatchObject({ statusCode: 403 });
    await expect(updatePatient("p1", { address: "New" }, DOCTOR)).rejects.toMatchObject({ statusCode: 403 });

    // Appointment write blocked for DOCTOR; Consultations read blocked for RECEPTION & write blocked for ADMIN
    await expect(getAppointmentById("a1", UNAUTH)).rejects.toMatchObject({ statusCode: 401 });
    await expect(createAppointment({ patientId: "p1", doctorId: "d1", department: "Cardiology", scheduledAt: new Date(Date.now() + 3600000).toISOString(), reason: "Check" }, DOCTOR)).rejects.toMatchObject({ statusCode: 403 });
    await expect(updateAppointmentStatus("a1", "CONFIRMED", UNAUTH)).rejects.toMatchObject({ statusCode: 401 });
    await expect(listConsultations(RECEPTION)).rejects.toMatchObject({ statusCode: 403 });
    await expect(saveConsultation({ appointmentId: "a1", symptoms: "s", diagnosis: "d", notes: "n", advice: "a", prescriptions: [] }, ADMIN)).rejects.toMatchObject({ statusCode: 403 });

    // Ward, Bed & Admission writes blocked for RECEPTION/DOCTOR
    await expect(createWard({ name: "W", type: "GENERAL", dailyRatePaise: 1000 }, RECEPTION)).rejects.toMatchObject({ statusCode: 403 });
    await expect(createBed({ wardId: "w1", roomNumber: "1", bedNumber: "B1", type: "GENERAL", dailyRatePaise: 1000 }, RECEPTION)).rejects.toMatchObject({ statusCode: 403 });
    await expect(updateBedStatus("b1", "CLEANING", DOCTOR)).rejects.toMatchObject({ statusCode: 403 });
    await expect(getAdmissionById("adm1", UNAUTH)).rejects.toMatchObject({ statusCode: 401 });
    await expect(createAdmission({ patientId: "p1", attendingDoctorId: "d1", bedId: "b1", department: "Gen", reason: "Check" }, DOCTOR)).rejects.toMatchObject({ statusCode: 403 });

    // Billing & Payment ops blocked for DOCTOR
    await expect(listBills({}, DOCTOR)).rejects.toMatchObject({ statusCode: 403 });
    await expect(getBillById("b1", DOCTOR)).rejects.toMatchObject({ statusCode: 403 });
    await expect(createBill({ patientId: "p1", items: [] }, DOCTOR)).rejects.toMatchObject({ statusCode: 403 });
    await expect(addBillItem("b1", { category: "PROCEDURE", description: "X", quantity: 1, unitPricePaise: 100 }, DOCTOR)).rejects.toMatchObject({ statusCode: 403 });
    await expect(updateBillItem("b1", "i1", { quantity: 2 }, DOCTOR)).rejects.toMatchObject({ statusCode: 403 });
    await expect(deleteBillItem("b1", "i1", DOCTOR)).rejects.toMatchObject({ statusCode: 403 });
    await expect(updateBillAdjustments("b1", { discountPaise: 0 }, DOCTOR)).rejects.toMatchObject({ statusCode: 403 });
    await expect(recordPayment("b1", { amountPaise: 100, mode: "CASH" }, DOCTOR)).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      recordPaymentWithStatus(
        "b1",
        { kind: "REFUND", amountPaise: 100, mode: "CASH", reason: "Refund auth test" },
        RECEPTION
      )
    ).rejects.toMatchObject({ statusCode: 403 });

    // Discharge, Operations Report & Audit Logs
    await expect(listDischarges({}, DOCTOR)).rejects.toMatchObject({ statusCode: 403 });
    await expect(processDischarge({ admissionId: "adm1", diagnosis: "d", summary: "s", advice: "a" }, DOCTOR)).rejects.toMatchObject({ statusCode: 403 });
    await expect(getOperationsReport({}, DOCTOR)).rejects.toMatchObject({ statusCode: 403 });
    await expect(listAuditLogs(RECEPTION)).rejects.toMatchObject({ statusCode: 403 });
    await expect(listAuditLogs(DOCTOR)).rejects.toMatchObject({ statusCode: 403 });
    await expect(exportAuditLogsSnapshot(RECEPTION)).rejects.toMatchObject({ statusCode: 403 });
    await expect(exportAuditLogsSnapshot(DOCTOR)).rejects.toMatchObject({ statusCode: 403 });
  });
});
