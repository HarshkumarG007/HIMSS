import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { mockState, prismaMock } = vi.hoisted(() => {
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

  const prismaMock = {
    patient: {
      findMany: vi.fn(),
      count: vi.fn(),
      findUnique: vi.fn(),
    },
    admission: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn(),
    },
    appointment: {
      count: vi.fn(),
      findMany: vi.fn(),
    },
    bed: {
      groupBy: vi.fn(),
    },
    bill: {
      aggregate: vi.fn(),
    },
    ward: {
      findMany: vi.fn(),
    },
  };

  return { mockState, prismaMock };
});

vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  const { assertPermission, assertRole } = await import("@/lib/rbac");
  return {
    ...actual,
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
  withTransaction: vi.fn(),
  withTenantRead: vi.fn(async (_tenant: unknown, cb: (tx: typeof prismaMock) => Promise<unknown>) =>
    cb(prismaMock)
  ),
  withTenantTransaction: vi.fn(
    async (_tenant: unknown, cb: (tx: typeof prismaMock) => Promise<unknown>) => cb(prismaMock)
  ),
}));

import { GET as getPatients } from "@/app/api/patients/route";
import { GET as getPatientById } from "@/app/api/patients/[id]/route";
import { GET as getAdmissions } from "@/app/api/admissions/route";
import { GET as getAdmissionById } from "@/app/api/admissions/[id]/route";
import { GET as getAppointments } from "@/app/api/appointments/route";
import { GET as getDashboard } from "@/app/api/dashboard/route";
import { GET as getWards } from "@/app/api/wards/route";

describe("R-01: Strict Doctor clinical & financial data isolation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.currentUser = {
      id: "doc_u1",
      name: "Dr. Sharma",
      email: "dr.sharma@hims.demo",
      role: "DOCTOR",
      active: true,
      doctorId: "doc_sharma",
      organizationId: "org_default",
      facilityId: "fac_default",
    };
  });

  it("scopes /api/patients and /api/admissions queries strictly to actor.doctorId for DOCTOR", async () => {
    prismaMock.patient.findMany.mockResolvedValueOnce([]);
    prismaMock.patient.count.mockResolvedValueOnce(0);
    await getPatients(new NextRequest(new URL("/api/patients?q=9811", "http://localhost:3000")));
    const patientWhereArg = prismaMock.patient.findMany.mock.calls[0][0];
    expect(JSON.stringify(patientWhereArg.where)).toContain("doc_sharma");
    expect(JSON.stringify(patientWhereArg.where)).not.toContain('"phone"');
    expect(patientWhereArg.select).toBeDefined();
    expect(patientWhereArg.select.phone).toBeUndefined();

    prismaMock.admission.findMany.mockResolvedValueOnce([]);
    await getAdmissions(new NextRequest(new URL("/api/admissions", "http://localhost:3000")));
    const admArg = prismaMock.admission.findMany.mock.calls[0][0];
    expect(admArg.where.attendingDoctorId).toBe("doc_sharma");
    expect(admArg.include.bill).toBeUndefined();
    expect(admArg.include.patient.select.phone).toBeUndefined();
  });

  it("forbids DOCTOR from reading another doctor's admission by ID (403)", async () => {
    prismaMock.admission.findUnique.mockResolvedValueOnce({
      id: "adm_iyer",
      attendingDoctorId: "doc_iyer",
      patient: { id: "p2", uhid: "HIMS-2026-00002", fullName: "Pat B" },
      attendingDoctor: { id: "doc_iyer", name: "Dr. Iyer" },
      bed: { id: "b1", ward: { name: "ICU" } },
      discharge: null,
    });

    const res = await getAdmissionById(
      new NextRequest(new URL("/api/admissions/adm_iyer", "http://localhost:3000")),
      { params: Promise.resolve({ id: "adm_iyer" }) }
    );
    expect(res.status).toBe(403);
  });

  it("strips cross-doctor records, bills, and contact PII when DOCTOR opens a shared care patient profile, and rejects unrelated patients (403)", async () => {
    // Unrelated patient -> 403
    prismaMock.patient.findUnique.mockResolvedValueOnce({
      id: "pat_other",
      uhid: "HIMS-2026-00099",
      fullName: "Other Pat",
      appointments: [{ id: "a_iyer", doctor: { id: "doc_iyer" } }],
      consultations: [{ id: "c_iyer", doctor: { id: "doc_iyer" } }],
      admissions: [{ id: "adm_iyer", attendingDoctor: { id: "doc_iyer" } }],
      bills: [{ id: "bill_1", grandTotalPaise: 50000 }],
    });

    const blockedRes = await getPatientById(
      new NextRequest(new URL("/api/patients/pat_other", "http://localhost:3000")),
      { params: Promise.resolve({ id: "pat_other" }) }
    );
    expect(blockedRes.status).toBe(403);

    // Shared patient -> filtered only to doc_sharma & 0 billing exposure
    prismaMock.patient.findUnique.mockResolvedValueOnce({
      id: "pat_shared",
      uhid: "HIMS-2026-00050",
      fullName: "Shared Pat",
      phone: "9876543210",
      address: "Private Home Address",
      emergencyContactName: "Guard",
      emergencyContactPhone: "9876543211",
      appointments: [
        { id: "a_sharma", doctor: { id: "doc_sharma" }, consultation: { id: "c_sharma", diagnosis: "Sharma Note" } },
        { id: "a_iyer", doctor: { id: "doc_iyer" }, consultation: { id: "c_iyer", diagnosis: "Iyer Secret" } },
      ],
      consultations: [
        { id: "c_sharma", doctor: { id: "doc_sharma" }, diagnosis: "Sharma Note" },
        { id: "c_iyer", doctor: { id: "doc_iyer" }, diagnosis: "Iyer Secret" },
      ],
      admissions: [
        { id: "adm_sharma", attendingDoctor: { id: "doc_sharma" }, bill: { id: "bill_1", balancePaise: 10000 } },
        { id: "adm_iyer", attendingDoctor: { id: "doc_iyer" }, bill: { id: "bill_2", balancePaise: 20000 } },
      ],
      bills: [{ id: "bill_1", grandTotalPaise: 10000 }],
    });

    const allowedRes = await getPatientById(
      new NextRequest(new URL("/api/patients/pat_shared", "http://localhost:3000")),
      { params: Promise.resolve({ id: "pat_shared" }) }
    );
    expect(allowedRes.status).toBe(200);
    const body = await allowedRes.json();
    const p = body.data.patient;
    expect(p.appointments).toHaveLength(1);
    expect(p.appointments[0].id).toBe("a_sharma");
    expect(p.consultations).toHaveLength(1);
    expect(p.consultations[0].id).toBe("c_sharma");
    expect(p.admissions).toHaveLength(1);
    expect(p.admissions[0].id).toBe("adm_sharma");
    expect(p.admissions[0].bill).toBeNull();
    expect(p.bills).toEqual([]);
    expect(p.phone).toBeNull();
    expect(p.address).toBeNull();
  });

  it("omits financial aggregate dues and scopes wards/inpatients for DOCTOR", async () => {
    prismaMock.patient.count.mockResolvedValueOnce(2);
    prismaMock.appointment.count.mockResolvedValueOnce(1);
    prismaMock.bed.groupBy.mockResolvedValueOnce([{ status: "AVAILABLE", _count: { _all: 9 } }]);
    prismaMock.admission.count.mockResolvedValueOnce(1);
    prismaMock.appointment.findMany.mockResolvedValueOnce([]);
    prismaMock.admission.findMany.mockResolvedValueOnce([]);

    const dashRes = await getDashboard();
    expect(dashRes.status).toBe(200);
    const dashBody = await dashRes.json();
    expect(prismaMock.bill.aggregate).not.toHaveBeenCalled();
    expect(dashBody.data.kpis.pendingDuesPaise).toBeNull();
    expect(prismaMock.admission.findMany.mock.calls[0][0].where.attendingDoctorId).toBe("doc_sharma");

    prismaMock.ward.findMany.mockResolvedValueOnce([]);
    await getWards(new NextRequest(new URL("/api/wards", "http://localhost:3000")));
    expect(
      prismaMock.ward.findMany.mock.calls[0][0].include.beds.include.admissions.where
        .attendingDoctorId
    ).toBe("doc_sharma");
  });

  it("excludes patient.phone from /api/appointments list responses for DOCTOR while retaining it for RECEPTION", async () => {
    prismaMock.appointment.findMany.mockResolvedValueOnce([]);
    const docRes = await getAppointments(
      new NextRequest(new URL("/api/appointments", "http://localhost:3000"))
    );
    expect(docRes.status).toBe(200);
    const docQuery = prismaMock.appointment.findMany.mock.calls[0][0];
    expect(docQuery.where.doctorId).toBe("doc_sharma");
    expect(docQuery.include.patient.select.phone).toBeUndefined();

    mockState.currentUser = {
      id: "rec_1",
      name: "Reception",
      email: "reception@hims.demo",
      role: "RECEPTION",
      active: true,
      organizationId: "org_default",
      facilityId: "fac_default",
    };
    prismaMock.appointment.findMany.mockResolvedValueOnce([
      {
        id: "appt_r1",
        patient: { id: "p1", uhid: "HIMS-2026-00001", fullName: "Asha", phone: "+91-98111-11111" },
        doctor: { id: "doc_sharma", name: "Dr. Sharma", department: "Cardiology", speciality: "MD" },
        consultation: { id: "con_1", diagnosis: "Sensitive Note", createdAt: new Date() },
      },
    ]);
    const recRes = await getAppointments(
      new NextRequest(new URL("/api/appointments", "http://localhost:3000"))
    );
    expect(recRes.status).toBe(200);
    const recQuery = prismaMock.appointment.findMany.mock.calls[1][0];
    expect(recQuery.include.patient.select.phone).toBe(true);
    const recBody = await recRes.json();
    expect(recBody.data.appointments[0].consultation.redacted).toBe(true);
    expect(recBody.data.appointments[0].consultation.diagnosis).toBeUndefined();
  });
});
