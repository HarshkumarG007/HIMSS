import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthenticatedUser } from "@/lib/rbac";

const { mockState, prismaMock } = vi.hoisted(() => {
  const mockState: { currentUser: AuthenticatedUser } = {
    currentUser: {
      id: "u_doc",
      name: "Dr. Sharma",
      email: "dr.sharma@hims.demo",
      role: "DOCTOR",
      active: true,
      doctorId: "doc_sharma",
      organizationId: "org_default",
      facilityId: "fac_default",
    },
  };

  const prismaMock = {
    doctor: { findMany: vi.fn() },
    bill: { findUnique: vi.fn(), findMany: vi.fn() },
    patient: { findUnique: vi.fn() },
    appointment: { findMany: vi.fn() },
    consultation: { findMany: vi.fn() },
    user: { findMany: vi.fn() },
    ward: { findMany: vi.fn() },
    auditLog: { findMany: vi.fn() },
  };

  return { mockState, prismaMock };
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

vi.mock("@/lib/auth", async () => {
  const rbac = await vi.importActual<typeof import("@/lib/rbac")>("@/lib/rbac");
  return {
    requirePermission: vi.fn(async (permission: Parameters<typeof rbac.assertPermission>[1]) =>
      rbac.assertPermission(mockState.currentUser, permission)
    ),
  };
});

import { normalizePagination, parseListPagination } from "@/validators/common";
import { listDoctors } from "@/services/doctor-service";
import { getBillById, listBills } from "@/services/billing-service";
import { getPatientProfile } from "@/services/patient-service";
import { GET as getDoctorsRoute } from "@/app/api/doctors/route";
import { GET as getAppointmentsRoute } from "@/app/api/appointments/route";
import { GET as getUsersRoute } from "@/app/api/users/route";
import { GET as getWardsRoute } from "@/app/api/wards/route";
import { GET as getConsultationsRoute } from "@/app/api/consultations/route";
import { GET as getAuditLogsRoute } from "@/app/api/audit-logs/route";

const ADMIN: AuthenticatedUser = {
  id: "u_adm",
  name: "Admin",
  email: "admin@hims.demo",
  role: "ADMIN",
  active: true,
  organizationId: "org_default",
  facilityId: "fac_default",
};

const RECEPTION: AuthenticatedUser = {
  id: "u_rec",
  name: "Reception",
  email: "reception@hims.demo",
  role: "RECEPTION",
  active: true,
  organizationId: "org_default",
  facilityId: "fac_default",
};

const DOCTOR: AuthenticatedUser = {
  id: "u_doc",
  name: "Dr. Sharma",
  email: "dr.sharma@hims.demo",
  role: "DOCTOR",
  active: true,
  doctorId: "doc_sharma",
  organizationId: "org_default",
  facilityId: "fac_default",
};

describe("Gate 3: Nested DTO Minimization & Bounded Pagination", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.currentUser = DOCTOR;
  });

  it("clamps page and limit cleanly in normalizePagination and parseListPagination", () => {
    expect(normalizePagination(undefined, 100)).toEqual({ page: 1, limit: 100, skip: 0 });
    expect(normalizePagination({ page: 0, limit: 500 }, 20)).toEqual({
      page: 1,
      limit: 100,
      skip: 0,
    });
    expect(normalizePagination({ page: Number.NaN, limit: -10 }, 50)).toEqual({
      page: 1,
      limit: 50,
      skip: 0,
    });
    expect(normalizePagination({ page: 3, limit: 25 }, 100)).toEqual({
      page: 3,
      limit: 25,
      skip: 50,
    });

    const sp = new URLSearchParams("page=2&limit=999");
    expect(parseListPagination(sp, 100)).toEqual({ page: 2, limit: 100 });
    expect(parseListPagination(new URLSearchParams("page=-1&limit=0"), 25)).toEqual({
      page: 1,
      limit: 25,
    });
    expect(() => parseListPagination(new URLSearchParams("page=abc"), 25)).toThrow();
    expect(() => parseListPagination(new URLSearchParams("limit=1.5"), 25)).toThrow();
    expect(() => parseListPagination(new URLSearchParams("page=1e5"), 25)).toThrow();
  });

  it("excludes staff phone, email, userId, and user metadata from listDoctors for DOCTOR/RECEPTION", async () => {
    prismaMock.doctor.findMany.mockResolvedValue([]);

    await listDoctors({}, DOCTOR);
    const docQuery = prismaMock.doctor.findMany.mock.calls[0][0];
    expect(docQuery.include).toBeUndefined();
    expect(docQuery.select).toEqual({
      id: true,
      name: true,
      department: true,
      speciality: true,
      availability: true,
      consultationFeePaise: true,
      active: true,
    });

    await listDoctors({}, RECEPTION);
    const recQuery = prismaMock.doctor.findMany.mock.calls[1][0];
    expect(recQuery.include).toBeUndefined();
    expect(recQuery.select.phone).toBeUndefined();
    expect(recQuery.select.email).toBeUndefined();

    await listDoctors({}, ADMIN);
    const adminQuery = prismaMock.doctor.findMany.mock.calls[2][0];
    expect(adminQuery.include?.user?.select).toEqual({
      id: true,
      email: true,
      role: true,
      active: true,
    });
  });

  it("limits getBillById discharge projection to non-clinical discharge status fields", async () => {
    prismaMock.bill.findUnique.mockResolvedValueOnce({
      id: "bill_1",
      admission: { discharge: { id: "dis_1", dischargeAt: new Date(), adminOverrideUsed: false } },
      items: [],
      payments: [],
    });

    await getBillById("bill_1", RECEPTION);
    const billQuery = prismaMock.bill.findUnique.mock.calls[0][0];
    expect(billQuery.include.admission.include.discharge).toEqual({
      select: {
        id: true,
        dischargeAt: true,
        adminOverrideUsed: true,
      },
    });
  });

  it("scopes getPatientProfile at the Prisma query boundary for DOCTOR without loading bills or PII", async () => {
    prismaMock.patient.findUnique.mockResolvedValueOnce({
      id: "pat_1",
      uhid: "HIMS-2026-00001",
      fullName: "Patient One",
      dateOfBirth: null,
      ageYears: 30,
      gender: "FEMALE",
      createdAt: new Date(),
      updatedAt: new Date(),
      appointments: [{ id: "appt_1", doctor: { id: "doc_sharma" } }],
      consultations: [],
      admissions: [],
    });

    const profile = await getPatientProfile("pat_1", DOCTOR);
    const queryArg = prismaMock.patient.findUnique.mock.calls[0][0];
    expect(queryArg.select).toBeDefined();
    expect(queryArg.select.phone).toBeUndefined();
    expect(queryArg.select.address).toBeUndefined();
    expect(queryArg.select.bills).toBeUndefined();
    expect(queryArg.select.appointments.where).toEqual({ doctorId: "doc_sharma" });
    expect(queryArg.select.consultations.where).toEqual({ doctorId: "doc_sharma" });
    expect(queryArg.select.admissions.where).toEqual({ attendingDoctorId: "doc_sharma" });
    expect(queryArg.select.admissions.include.bill).toBeUndefined();
    expect(profile.bills).toEqual([]);
    expect(profile.phone).toBeNull();
  });

  it("passes bounded take/skip pagination across appointments, doctors, users, wards, consultations, and audit-logs routes", async () => {
    prismaMock.appointment.findMany.mockResolvedValue([]);
    prismaMock.doctor.findMany.mockResolvedValue([]);
    prismaMock.user.findMany.mockResolvedValue([]);
    prismaMock.ward.findMany.mockResolvedValue([]);
    prismaMock.consultation.findMany.mockResolvedValue([]);
    prismaMock.auditLog.findMany.mockResolvedValue([]);

    mockState.currentUser = DOCTOR;
    await getAppointmentsRoute(
      new NextRequest("http://localhost:3000/api/appointments?page=3&limit=999")
    );
    expect(prismaMock.appointment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 100, skip: 200 })
    );

    await getConsultationsRoute(
      new NextRequest("http://localhost:3000/api/consultations?page=2&limit=25")
    );
    expect(prismaMock.consultation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 25, skip: 25 })
    );

    await getDoctorsRoute(
      new NextRequest("http://localhost:3000/api/doctors?page=4&limit=15")
    );
    expect(prismaMock.doctor.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 15, skip: 45 })
    );

    await getWardsRoute(
      new NextRequest("http://localhost:3000/api/wards?page=2&limit=10")
    );
    expect(prismaMock.ward.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 10, skip: 10 })
    );

    mockState.currentUser = ADMIN;
    await getUsersRoute(
      new NextRequest("http://localhost:3000/api/users?page=2&limit=500")
    );
    expect(prismaMock.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 100, skip: 100 })
    );

    await getAuditLogsRoute(
      new NextRequest("http://localhost:3000/api/audit-logs?page=3&limit=40")
    );
    expect(prismaMock.auditLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 40, skip: 80 })
    );
  });

  it("omits unused _count on listBills and avoids clinical text/prescriptions in getPatientProfile SQL for RECEPTION", async () => {
    prismaMock.bill.findMany.mockResolvedValueOnce([]);
    await listBills({ q: "test" }, RECEPTION);
    const billsQuery = prismaMock.bill.findMany.mock.calls[0][0];
    expect(billsQuery.include._count).toBeUndefined();

    prismaMock.patient.findUnique.mockResolvedValueOnce({
      id: "pat_r1",
      uhid: "HIMS-2026-00010",
      fullName: "Patient Rec",
      appointments: [{ id: "a_1", consultation: { id: "c_1", createdAt: new Date() } }],
      consultations: [{ id: "c_1", appointmentId: "a_1", createdAt: new Date(), doctor: { id: "d1", name: "Dr. A", department: "Gen" } }],
      admissions: [],
      bills: [],
    });

    const recProfile = await getPatientProfile("pat_r1", RECEPTION);
    const recQuery = prismaMock.patient.findUnique.mock.calls[0][0];
    expect(recQuery.include.appointments.include.consultation).toEqual({
      select: { id: true, createdAt: true },
    });
    expect(recQuery.include.consultations.select).toEqual({
      id: true,
      appointmentId: true,
      createdAt: true,
      doctor: { select: { id: true, name: true, department: true } },
    });
    expect((recProfile.consultations[0] as { redacted?: boolean }).redacted).toBe(true);
    expect((recProfile.appointments[0].consultation as { redacted?: boolean })?.redacted).toBe(true);
  });
});
