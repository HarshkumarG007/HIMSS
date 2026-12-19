import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// Mock next/headers & auth session state before importing routes/services
const { mockState, txMock, prismaMock } = vi.hoisted(() => {
  const mockState = {
    currentUser: null as null | {
      id: string;
      name: string;
      email: string;
      role: "ADMIN" | "RECEPTION" | "DOCTOR";
      active: boolean;
      doctorId?: string | null;
      organizationId?: string;
      facilityId?: string;
    },
  };

  const txMock = {
    patient: {
      findUnique: vi.fn(),
      findFirst: vi.fn((...args: unknown[]) => (txMock.patient.findUnique as (...a: unknown[]) => unknown)(...args)),
      findMany: vi.fn(async () => []),
      create: vi.fn(),
    },
    doctor: {
      findUnique: vi.fn(),
      findFirst: vi.fn((...args: unknown[]) => (txMock.doctor.findUnique as (...a: unknown[]) => unknown)(...args)),
    },
    admission: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    bed: {
      findUnique: vi.fn(),
      findFirst: vi.fn((...args: unknown[]) => (txMock.bed.findUnique as (...a: unknown[]) => unknown)(...args)),
      updateMany: vi.fn(),
      update: vi.fn(),
    },
    appointment: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    queueToken: {
      findUnique: vi.fn(async () => null),
      findFirst: vi.fn(async () => null),
      update: vi.fn(),
    },
    queueSession: {
      findUniqueOrThrow: vi.fn(),
      update: vi.fn(),
    },
    queueEvent: {
      create: vi.fn(),
    },
    consultation: {
      create: vi.fn(),
      update: vi.fn(),
    },
    discharge: {
      create: vi.fn(),
    },
    auditLog: {
      create: vi.fn(),
    },
    bill: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    billItem: {
      create: vi.fn(),
    },
    payment: {
      create: vi.fn(),
    },
    $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...vals: unknown[]) => {
      const sql = Array.isArray(strings) ? strings.join("?") : String(strings);
      if (sql.includes('INSERT INTO "Admission"')) {
        return [{ id: String(vals[0] ?? "adm_new") }];
      }
      return [{ seq: 12 }];
    }),
  };

  const prismaMock = {
    ...txMock,
    user: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    appointment: {
      ...txMock.appointment,
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
    },
    $transaction: vi.fn(async (cb: (tx: typeof txMock) => Promise<unknown>) =>
      cb(txMock)
    ),
  };

  return { mockState, txMock, prismaMock };
});

vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  const { assertAuthenticated, assertPermission, assertRole } = await import("@/lib/rbac");
  return {
    ...actual,
    getCurrentUser: vi.fn(async () => mockState.currentUser),
    requireAuth: vi.fn(async () => assertAuthenticated(mockState.currentUser)),
    requireRole: vi.fn(async (roles) =>
      assertRole(mockState.currentUser, roles)
    ),
    requirePermission: vi.fn(async (permission) =>
      assertPermission(mockState.currentUser, permission)
    ),
  };
});

vi.mock("@/lib/prisma", () => ({
  prisma: prismaMock,
  withTransaction: prismaMock.$transaction,
  withTenantRead: vi.fn(async (_tenant: unknown, cb: (tx: typeof txMock) => Promise<unknown>) =>
    cb(txMock)
  ),
  withTenantTransaction: vi.fn(
    async (_tenant: unknown, cb: (tx: typeof txMock) => Promise<unknown>) =>
      prismaMock.$transaction(cb)
  ),
}));

import { GET as getUsers, POST as createUser } from "@/app/api/users/route";
import { POST as createPatient } from "@/app/api/patients/route";
import { GET as getPatientById } from "@/app/api/patients/[id]/route";
import { POST as createDoctor } from "@/app/api/doctors/route";
import { POST as createAppointment } from "@/app/api/appointments/route";
import { POST as saveConsultation } from "@/app/api/consultations/route";
import { PATCH as patchBedStatus } from "@/app/api/beds/[id]/route";
import { POST as createAdmission } from "@/app/api/admissions/route";
import { POST as createBill } from "@/app/api/bills/route";
import { POST as createDischarge } from "@/app/api/discharges/route";
import { GET as getAuditLogs } from "@/app/api/audit-logs/route";

function jsonReq(url: string, method: string, body: unknown): NextRequest {
  return new NextRequest(new URL(url, "http://localhost:3000"), {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("API RBAC and business rule enforcement", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.currentUser = null;
  });

  it("rejects unauthenticated requests with 401", async () => {
    const res1 = await getUsers(new NextRequest(new URL("/api/users", "http://localhost:3000")));
    expect(res1.status).toBe(401);

    const res2 = await createPatient(
      jsonReq("/api/patients", "POST", { fullName: "Test" })
    );
    expect(res2.status).toBe(401);
  });

  it("forbids Reception from Admin-only endpoints (403)", async () => {
    mockState.currentUser = {
      id: "rec_1",
      name: "Reception",
      email: "reception@hims.demo",
      role: "RECEPTION",
      active: true,
      organizationId: "org_default",
      facilityId: "fac_default",
    };

    const userRes = await createUser(
      jsonReq("/api/users", "POST", {
        name: "X",
        email: "x@hims.demo",
        password: "Password123",
        role: "RECEPTION",
      })
    );
    expect(userRes.status).toBe(403);

    const docRes = await createDoctor(
      jsonReq("/api/doctors", "POST", {
        name: "Dr X",
        department: "General",
        speciality: "MD",
        phone: "+91-9000000000",
        email: "x@hims.demo",
        availability: "9-5",
      })
    );
    expect(docRes.status).toBe(403);

    const auditRes = await getAuditLogs(new NextRequest(new URL("/api/audit-logs", "http://localhost:3000")));
    expect(auditRes.status).toBe(403);
  });

  it("forbids Doctor from Patient registration, Billing, and Discharge (403)", async () => {
    mockState.currentUser = {
      id: "doc_u1",
      name: "Dr Sharma",
      email: "dr.sharma@hims.demo",
      role: "DOCTOR",
      active: true,
      doctorId: "doc_1",
      organizationId: "org_default",
      facilityId: "fac_default",
    };

    const patRes = await createPatient(
      jsonReq("/api/patients", "POST", {
        fullName: "Test",
        ageYears: 20,
        gender: "MALE",
        phone: "9999999999",
        address: "123 Street",
        emergencyContactName: "Parent",
        emergencyContactPhone: "8888888888",
      })
    );
    expect(patRes.status).toBe(403);

    const billRes = await createBill(
      jsonReq("/api/bills", "POST", { patientId: "p1", items: [] })
    );
    expect(billRes.status).toBe(403);

    const disRes = await createDischarge(
      jsonReq("/api/discharges", "POST", {
        admissionId: "adm_1",
        diagnosis: "OK",
        summary: "Good recovery",
        advice: "Rest",
      })
    );
    expect(disRes.status).toBe(403);
  });

  it("prevents Doctor from consulting on another doctor's appointment (403)", async () => {
    mockState.currentUser = {
      id: "doc_u1",
      name: "Dr Sharma",
      email: "dr.sharma@hims.demo",
      role: "DOCTOR",
      active: true,
      doctorId: "doc_1",
      organizationId: "org_default",
      facilityId: "fac_default",
    };

    txMock.appointment.findUnique.mockResolvedValueOnce({
      id: "appt_99",
      patientId: "p1",
      doctorId: "doc_2",
      status: "BOOKED",
      consultation: null,
    });

    const res = await saveConsultation(
      jsonReq("/api/consultations", "POST", {
        appointmentId: "appt_99",
        symptoms: "Fever",
        diagnosis: "Viral",
        notes: "Observed",
        advice: "Rest",
        prescriptions: [],
      })
    );
    expect(res.status).toBe(403);
  });

  it("prevents duplicate appointment booking for the same doctor and time slot (409)", async () => {
    mockState.currentUser = {
      id: "rec_1",
      name: "Reception",
      email: "reception@hims.demo",
      role: "RECEPTION",
      active: true,
      organizationId: "org_default",
      facilityId: "fac_default",
    };

    txMock.patient.findUnique.mockResolvedValueOnce({ id: "p1" });
    txMock.doctor.findUnique.mockResolvedValueOnce({
      id: "doc_1",
      active: true,
      department: "Cardiology",
    });
    txMock.appointment.findFirst.mockResolvedValueOnce({ id: "existing_appt" });

    const futureIso = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const res = await createAppointment(
      jsonReq("/api/appointments", "POST", {
        patientId: "p1",
        doctorId: "doc_1",
        department: "Cardiology",
        scheduledAt: futureIso,
        reason: "Follow-up check",
      })
    );

    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error.code).toBe("SLOT_ALREADY_BOOKED");

    // Dates beyond MAX_BOOKING_HORIZON_DAYS (90d) must reject with 422 TOO_FAR_FUTURE_APPOINTMENT
    const farFutureIso = new Date(Date.now() + 91 * 24 * 60 * 60 * 1000).toISOString();
    const farRes = await createAppointment(
      jsonReq("/api/appointments", "POST", {
        patientId: "p1",
        doctorId: "doc_1",
        department: "Cardiology",
        scheduledAt: farFutureIso,
        reason: "Far future booking check",
      })
    );
    expect(farRes.status).toBe(422);
    const farJson = await farRes.json();
    expect(farJson.error.code).toBe("TOO_FAR_FUTURE_APPOINTMENT");
  });

  it("prevents allocating an occupied/unavailable bed atomically (409)", async () => {
    mockState.currentUser = {
      id: "rec_1",
      name: "Reception",
      email: "reception@hims.demo",
      role: "RECEPTION",
      active: true,
      organizationId: "org_default",
      facilityId: "fac_default",
    };

    prismaMock.patient.findUnique.mockResolvedValueOnce({ id: "p1" });
    prismaMock.doctor.findUnique.mockResolvedValueOnce({ id: "doc_1", active: true });
    txMock.bed.findUnique.mockResolvedValueOnce({
      id: "bed_1",
      status: "OCCUPIED",
      bedNumber: "GW-103",
    });

    const res = await createAdmission(
      jsonReq("/api/admissions", "POST", {
        patientId: "p1",
        attendingDoctorId: "doc_1",
        bedId: "bed_1",
        department: "General Medicine",
        reason: "Observation",
      })
    );

    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error.code).toBe("BED_NOT_AVAILABLE");

    // Also test inside-transaction CAS failure if status changes mid-race
    prismaMock.patient.findUnique.mockResolvedValueOnce({ id: "p1" });
    prismaMock.doctor.findUnique.mockResolvedValueOnce({ id: "doc_1", active: true });
    txMock.bed.findUnique.mockResolvedValueOnce({
      id: "bed_1",
      status: "AVAILABLE",
      bedNumber: "GW-103",
    });
    txMock.admission.findFirst.mockResolvedValueOnce(null);
    txMock.bed.updateMany.mockResolvedValueOnce({ count: 0 });

    const raceRes = await createAdmission(
      jsonReq("/api/admissions", "POST", {
        patientId: "p1",
        attendingDoctorId: "doc_1",
        bedId: "bed_1",
        department: "General Medicine",
        reason: "Race observation",
      })
    );
    expect(raceRes.status).toBe(409);
  });

  it("blocks discharge with unpaid balance (409) and forbids Reception from Admin override (403)", async () => {
    mockState.currentUser = {
      id: "rec_1",
      name: "Reception",
      email: "reception@hims.demo",
      role: "RECEPTION",
      active: true,
      organizationId: "org_default",
      facilityId: "fac_default",
    };

    txMock.admission.findUnique.mockResolvedValue({
      id: "adm_1",
      bedId: "bed_1",
      status: "ADMITTED",
      discharge: null,
      bed: { id: "bed_1", bedNumber: "GW-101" },
      bill: {
        id: "bill_1",
        billNumber: "BILL-2026-00001",
        grandTotalPaise: 150000,
        amountPaidPaise: 0,
        balancePaise: 150000,
        items: [{ id: "bi_1" }],
      },
    });

    const blockedRes = await createDischarge(
      jsonReq("/api/discharges", "POST", {
        admissionId: "adm_1",
        diagnosis: "Recovered",
        summary: "Patient stable for discharge.",
        advice: "Take meds",
      })
    );
    expect(blockedRes.status).toBe(409);

    const overrideAttemptRes = await createDischarge(
      jsonReq("/api/discharges", "POST", {
        admissionId: "adm_1",
        diagnosis: "Recovered",
        summary: "Patient stable for discharge.",
        advice: "Take meds",
        allowPendingDuesOverride: true,
        overrideReason: "Attempted by reception",
      })
    );
    expect(overrideAttemptRes.status).toBe(403);
  });

  it("allows audited Admin override on unpaid discharge and releases bed to AVAILABLE", async () => {
    mockState.currentUser = {
      id: "admin_1",
      name: "Admin",
      email: "admin@hims.demo",
      role: "ADMIN",
      active: true,
      organizationId: "org_default",
      facilityId: "fac_default",
    };

    txMock.admission.findUnique.mockResolvedValueOnce({
      id: "adm_1",
      bedId: "bed_1",
      status: "ADMITTED",
      discharge: null,
      bed: { id: "bed_1", bedNumber: "GW-101" },
      bill: {
        id: "bill_1",
        billNumber: "BILL-2026-00001",
        grandTotalPaise: 150000,
        amountPaidPaise: 0,
        balancePaise: 150000,
        items: [{ id: "bi_1" }],
      },
    });
    txMock.discharge.create.mockResolvedValueOnce({
      id: "dis_1",
      adminOverrideUsed: true,
      overrideReason: "Corporate insurance credit verified",
    });
    txMock.admission.update.mockResolvedValueOnce({
      id: "adm_1",
      status: "DISCHARGED",
    });
    txMock.bed.update.mockResolvedValueOnce({
      id: "bed_1",
      bedNumber: "GW-101",
      status: "AVAILABLE",
    });

    const res = await createDischarge(
      jsonReq("/api/discharges", "POST", {
        admissionId: "adm_1",
        diagnosis: "Recovered",
        summary: "Patient stable for discharge.",
        advice: "Take meds",
        allowPendingDuesOverride: true,
        overrideReason: "Corporate insurance credit verified",
      })
    );

    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.data.admission.status).toBe("DISCHARGED");
    expect(json.data.bed.status).toBe("AVAILABLE");
    expect(txMock.auditLog.create).toHaveBeenCalledTimes(1);
  });

  it("completes standard zero-balance discharge and releases bed to AVAILABLE", async () => {
    mockState.currentUser = {
      id: "rec_1",
      name: "Reception",
      email: "reception@hims.demo",
      role: "RECEPTION",
      active: true,
      organizationId: "org_default",
      facilityId: "fac_default",
    };

    txMock.admission.findUnique.mockResolvedValueOnce({
      id: "adm_2",
      bedId: "bed_2",
      status: "ADMITTED",
      discharge: null,
      bed: { id: "bed_2", bedNumber: "GW-102" },
      bill: {
        id: "bill_2",
        billNumber: "BILL-2026-00002",
        grandTotalPaise: 50000,
        amountPaidPaise: 50000,
        balancePaise: 0,
        items: [{ id: "bi_2" }],
      },
    });
    txMock.discharge.create.mockResolvedValueOnce({
      id: "dis_2",
      adminOverrideUsed: false,
    });
    txMock.admission.update.mockResolvedValueOnce({
      id: "adm_2",
      status: "DISCHARGED",
    });
    txMock.bed.update.mockResolvedValueOnce({
      id: "bed_2",
      bedNumber: "GW-102",
      status: "AVAILABLE",
    });

    const res = await createDischarge(
      jsonReq("/api/discharges", "POST", {
        admissionId: "adm_2",
        diagnosis: "Resolved Viral Fever",
        summary: "Afebrile for 48 hours.",
        advice: "Adequate oral fluids",
      })
    );

    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.data.admission.status).toBe("DISCHARGED");
    expect(json.data.bed.status).toBe("AVAILABLE");
    expect(txMock.auditLog.create).not.toHaveBeenCalled();

    // Zero-item empty bill (NO_CHARGE) must be blocked without Admin override
    txMock.admission.findUnique.mockResolvedValueOnce({
      id: "adm_empty_bill",
      bedId: "bed_empty",
      status: "ADMITTED",
      discharge: null,
      bed: { id: "bed_empty", bedNumber: "GW-109" },
      bill: {
        id: "bill_empty",
        billNumber: "BILL-2026-00099",
        grandTotalPaise: 0,
        amountPaidPaise: 0,
        balancePaise: 0,
        items: [],
      },
    });
    const noItemsRes = await createDischarge(
      jsonReq("/api/discharges", "POST", {
        admissionId: "adm_empty_bill",
        diagnosis: "Observation complete",
        summary: "No procedures performed",
        advice: "Rest at home",
      })
    );
    expect(noItemsRes.status).toBe(409);
    const noItemsJson = await noItemsRes.json();
    expect(noItemsJson.error.code).toBe("NO_BILL_ITEMS");

    // 3rd block case: missing bill (!bill) -> 409 OUTSTANDING_DUES_BLOCKED
    txMock.admission.findUnique.mockResolvedValueOnce({
      id: "adm_no_bill",
      bedId: "bed_nb",
      status: "ADMITTED",
      discharge: null,
      bed: { id: "bed_nb", bedNumber: "GW-110" },
      bill: null,
    });
    const noBillRes = await createDischarge(
      jsonReq("/api/discharges", "POST", {
        admissionId: "adm_no_bill",
        diagnosis: "Observation complete",
        summary: "Missing bill admission test",
        advice: "Rest at home",
      })
    );
    expect(noBillRes.status).toBe(409);
    expect((await noBillRes.json()).error.code).toBe("OUTSTANDING_DUES_BLOCKED");

    // Admin override reason boundary: 9 chars rejected (400), 10 chars accepted (201)
    mockState.currentUser = {
      id: "admin_1",
      name: "Admin",
      email: "admin@hims.demo",
      role: "ADMIN",
      active: true,
      organizationId: "org_default",
      facilityId: "fac_default",
    };
    txMock.admission.findUnique.mockResolvedValueOnce({
      id: "adm_override_9",
      bedId: "bed_ov9",
      status: "ADMITTED",
      discharge: null,
      bed: { id: "bed_ov9", bedNumber: "GW-111" },
      bill: {
        id: "bill_ov9",
        billNumber: "BILL-2026-00111",
        grandTotalPaise: 0,
        amountPaidPaise: 0,
        balancePaise: 0,
        items: [],
      },
    });
    const len9Res = await createDischarge(
      jsonReq("/api/discharges", "POST", {
        admissionId: "adm_override_9",
        diagnosis: "Recovered",
        summary: "9-char override reason check",
        advice: "Rest",
        allowPendingDuesOverride: true,
        overrideReason: "123456789",
      })
    );
    expect(len9Res.status).toBe(400);
    expect((await len9Res.json()).error.code).toBe("BAD_REQUEST");

    txMock.admission.findUnique.mockResolvedValueOnce({
      id: "adm_override_10",
      bedId: "bed_ov10",
      status: "ADMITTED",
      discharge: null,
      bed: { id: "bed_ov10", bedNumber: "GW-112" },
      bill: {
        id: "bill_ov10",
        billNumber: "BILL-2026-00112",
        grandTotalPaise: 0,
        amountPaidPaise: 0,
        balancePaise: 0,
        items: [],
      },
    });
    txMock.discharge.create.mockResolvedValueOnce({
      id: "dis_ov10",
      adminOverrideUsed: true,
      overrideReason: "1234567890",
    });
    txMock.admission.update.mockResolvedValueOnce({
      id: "adm_override_10",
      status: "DISCHARGED",
    });
    txMock.bed.update.mockResolvedValueOnce({
      id: "bed_ov10",
      bedNumber: "GW-112",
      status: "AVAILABLE",
    });
    const len10Res = await createDischarge(
      jsonReq("/api/discharges", "POST", {
        admissionId: "adm_override_10",
        diagnosis: "Recovered",
        summary: "10-char override reason check",
        advice: "Rest",
        allowPendingDuesOverride: true,
        overrideReason: "1234567890",
      })
    );
    expect(len10Res.status).toBe(201);
    expect(txMock.auditLog.create).toHaveBeenCalledTimes(1);
  });

  it("auto-creates an admission bill atomically when allocating an available bed", async () => {
    mockState.currentUser = {
      id: "rec_1",
      name: "Reception",
      email: "reception@hims.demo",
      role: "RECEPTION",
      active: true,
      organizationId: "org_default",
      facilityId: "fac_default",
    };

    prismaMock.patient.findUnique.mockResolvedValueOnce({ id: "p1" });
    prismaMock.doctor.findUnique.mockResolvedValueOnce({ id: "doc_1", active: true });
    txMock.admission.findFirst.mockResolvedValueOnce(null);
    txMock.bed.findUnique.mockResolvedValueOnce({
      id: "bed_1",
      status: "AVAILABLE",
      bedNumber: "GW-101",
    });
    txMock.bed.updateMany.mockResolvedValueOnce({ count: 1 });
    txMock.admission.findUniqueOrThrow.mockResolvedValueOnce({
      id: "adm_new",
      patientId: "p1",
      bedId: "bed_1",
      status: "ADMITTED",
      patient: { id: "p1", uhid: "HIMS-2026-00001", fullName: "Test" },
      attendingDoctor: { id: "doc_1", name: "Dr. Sharma", department: "General" },
      bed: { bedNumber: "GW-101", ward: { name: "General Ward A" } },
    });
    txMock.bill.create.mockResolvedValueOnce({
      id: "bill_auto",
      billNumber: "BILL-2026-00012",
      taxRateBps: 500,
      grandTotalPaise: 0,
      amountPaidPaise: 0,
      balancePaise: 0,
      paymentStatus: "NO_CHARGE",
    });

    const res = await createAdmission(
      jsonReq("/api/admissions", "POST", {
        patientId: "p1",
        attendingDoctorId: "doc_1",
        bedId: "bed_1",
        department: "General Medicine",
        reason: "Fever workup",
      })
    );

    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.data.admission.bill.billNumber).toBe("BILL-2026-00012");
    expect(txMock.bill.create).toHaveBeenCalledTimes(1);
  });

  it("locks completed consultations against overwrite and redacts clinical notes for Reception", async () => {
    mockState.currentUser = {
      id: "doc_u1",
      name: "Dr Sharma",
      email: "dr.sharma@hims.demo",
      role: "DOCTOR",
      active: true,
      doctorId: "doc_1",
      organizationId: "org_default",
      facilityId: "fac_default",
    };

    txMock.appointment.findUnique.mockResolvedValueOnce({
      id: "appt_done",
      patientId: "p1",
      doctorId: "doc_1",
      status: "COMPLETED",
      consultation: { id: "con_1" },
    });

    const lockedRes = await saveConsultation(
      jsonReq("/api/consultations", "POST", {
        appointmentId: "appt_done",
        symptoms: "Updated",
        diagnosis: "Updated diagnosis",
        notes: "Updated",
        advice: "Updated",
        prescriptions: [],
      })
    );
    expect(lockedRes.status).toBe(409);

    mockState.currentUser = {
      id: "rec_1",
      name: "Reception",
      email: "reception@hims.demo",
      role: "RECEPTION",
      active: true,
      organizationId: "org_default",
      facilityId: "fac_default",
    };

    prismaMock.patient.findUnique.mockResolvedValueOnce({
      id: "p1",
      uhid: "HIMS-2026-00001",
      fullName: "Test Patient",
      appointments: [
        {
          id: "appt_1",
          consultation: {
            id: "con_1",
            createdAt: new Date(),
            diagnosis: "Confidential diagnosis",
            symptoms: "Confidential symptoms",
          },
        },
      ],
      consultations: [
        {
          id: "con_1",
          appointmentId: "appt_1",
          createdAt: new Date(),
          doctor: { id: "doc_1", name: "Dr. Sharma", department: "General" },
          diagnosis: "Confidential diagnosis",
        },
      ],
      admissions: [],
      bills: [],
    });

    const recProfileRes = await getPatientById(
      new NextRequest(new URL("/api/patients/p1", "http://localhost:3000")),
      { params: Promise.resolve({ id: "p1" }) }
    );
    expect(recProfileRes.status).toBe(200);
    const body = await recProfileRes.json();
    expect(body.data.patient.consultations[0].redacted).toBe(true);
    expect(body.data.patient.consultations[0].diagnosis).toBeUndefined();
    expect(body.data.patient.appointments[0].consultation.diagnosis).toBeUndefined();
  });

  it("forbids Reception from changing bed status and rejects discharge before admissionAt", async () => {
    mockState.currentUser = {
      id: "rec_1",
      name: "Reception",
      email: "reception@hims.demo",
      role: "RECEPTION",
      active: true,
      organizationId: "org_default",
      facilityId: "fac_default",
    };

    const bedRes = await patchBedStatus(
      jsonReq("/api/beds/bed_1", "PATCH", { status: "CLEANING" }),
      { params: Promise.resolve({ id: "bed_1" }) }
    );
    expect(bedRes.status).toBe(403);

    txMock.admission.findUnique.mockResolvedValueOnce({
      id: "adm_1",
      bedId: "bed_1",
      admissionAt: new Date("2026-12-15T10:00:00.000Z"),
      status: "ADMITTED",
      discharge: null,
      bed: { id: "bed_1", bedNumber: "GW-101" },
      bill: { id: "bill_1", billNumber: "BILL-2026-00001", balancePaise: 0 },
    });

    const earlyDisRes = await createDischarge(
      jsonReq("/api/discharges", "POST", {
        admissionId: "adm_1",
        dischargeAt: "2026-12-15T09:00:00.000Z",
        diagnosis: "Recovered",
        summary: "Discharge too early",
        advice: "Rest",
      })
    );
    expect(earlyDisRes.status).toBe(422);
    const errJson = await earlyDisRes.json();
    expect(errJson.error.code).toBe("DISCHARGE_BEFORE_ADMISSION");
  });
});
