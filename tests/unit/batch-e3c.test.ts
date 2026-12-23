import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthenticatedUser } from "@/lib/rbac";

const { mockTx } = vi.hoisted(() => ({
  mockTx: {
    $queryRaw: vi.fn(),
    user: {
      findUnique: vi.fn(),
      count: vi.fn(),
      update: vi.fn(),
    },
    facilityMembership: {
      findFirst: vi.fn(),
      count: vi.fn(),
      updateMany: vi.fn(),
    },
    patient: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
    },
    patientAllergy: {
      findMany: vi.fn(),
    },
    auditLog: {
      create: vi.fn(),
    },
  },
}));

vi.mock("@/lib/prisma", () => ({
  prisma: mockTx,
  withTenantRead: vi.fn(async (_t: unknown, cb: (tx: typeof mockTx) => Promise<unknown>) => cb(mockTx)),
  withTenantTransaction: vi.fn(async (_t: unknown, cb: (tx: typeof mockTx) => Promise<unknown>) => cb(mockTx)),
}));

import { updateUser } from "@/services/user-service";
import { getPatientProfile } from "@/services/patient-service";
import { listPatientAllergies } from "@/services/clinical-safety-service";

const adminActor: AuthenticatedUser = {
  id: "u_adm_1",
  name: "Admin One",
  email: "admin1@hims.test",
  role: "ADMIN",
  active: true,
  organizationId: "org_a",
  facilityId: "fac_a1",
};

const doctorActor: AuthenticatedUser = {
  id: "u_doc_1",
  name: "Dr. One",
  email: "doc1@hims.test",
  role: "DOCTOR",
  doctorId: "doc_1",
  active: true,
  organizationId: "org_a",
  facilityId: "fac_a1",
};

describe("Batch E3-C — E-M06 Facility-Scoped updateUser & E-M13 Clinical Care Relationship", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("E-M06: rejects updating a user without FacilityMembership in the active facility (404)", async () => {
    mockTx.user.findUnique.mockResolvedValueOnce({
      id: "u_other_fac",
      name: "Other Fac User",
      email: "other@hims.test",
      role: "DOCTOR",
      active: true,
    });
    mockTx.facilityMembership.findFirst.mockResolvedValueOnce(null);

    await expect(
      updateUser("u_other_fac", { active: false }, adminActor)
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(mockTx.user.update).not.toHaveBeenCalled();
  });

  it("E-M06: keeps global name untouched on multi-org users, audits ignoredGlobalNameChange, and returns FacilityMembership role/active", async () => {
    mockTx.user.findUnique.mockResolvedValueOnce({
      id: "u_multi",
      name: "Original Name",
      email: "multi@hims.test",
      role: "ADMIN",
      active: true,
    });
    mockTx.facilityMembership.findFirst.mockResolvedValueOnce({
      role: "DOCTOR",
      active: false,
    });
    mockTx.$queryRaw
      .mockResolvedValueOnce([]) // P2-8: lock target User row FOR UPDATE
      .mockResolvedValueOnce([{ has_other_facility: true }]);
    mockTx.facilityMembership.updateMany.mockResolvedValueOnce({ count: 1 });
    mockTx.auditLog.create.mockResolvedValueOnce({ id: "aud_1" });

    const res = await updateUser("u_multi", { name: "Renamed Globally", active: true }, adminActor);
    expect(res.name).toBe("Original Name");
    expect(res.role).toBe("DOCTOR");
    expect(res.active).toBe(true);
    expect(mockTx.user.update).not.toHaveBeenCalled();
    expect(mockTx.auditLog.create.mock.calls[0][0].data.details).toMatchObject({
      scopedToFacilityOnly: true,
      ignoredGlobalNameChange: true,
      previousRole: "DOCTOR",
      newRole: "DOCTOR",
      previousActive: false,
      active: true,
    });
  });

  it("E-M06: enforces facility-scoped last-Admin floor inside lock before RPC", async () => {
    mockTx.user.findUnique
      .mockResolvedValueOnce({ id: "u_adm_2", name: "Adm 2", email: "adm2@hims.test", role: "ADMIN", active: true })
      .mockResolvedValueOnce({ id: "u_adm_2", name: "Adm 2", email: "adm2@hims.test", role: "ADMIN", active: true });
    mockTx.facilityMembership.findFirst
      .mockResolvedValueOnce({ role: "ADMIN", active: true })
      .mockResolvedValueOnce({ role: "ADMIN", active: true });
    mockTx.$queryRaw
      .mockResolvedValueOnce([]) // lockActiveAdminsForUpdate
      .mockResolvedValueOnce([]); // lockActiveFacilityAdminsForUpdate
    mockTx.facilityMembership.count.mockResolvedValueOnce(1); // facility admins = 1

    await expect(
      updateUser("u_adm_2", { role: "DOCTOR" }, adminActor)
    ).rejects.toMatchObject({ statusCode: 422, code: "CANNOT_REMOVE_LAST_ADMIN" });
    expect(mockTx.user.count).not.toHaveBeenCalled();
    expect(mockTx.$queryRaw).toHaveBeenCalledTimes(2); // RPC NOT called before floor check
    expect(mockTx.user.update).not.toHaveBeenCalled();
  });

  it("E-M06: does not trigger false-positive global last-Admin block on multi-org DOCTOR membership", async () => {
    mockTx.user.findUnique
      .mockResolvedValueOnce({ id: "u_multi_doc", name: "Multi Doc", email: "mdoc@hims.test", role: "ADMIN", active: true })
      .mockResolvedValueOnce({ id: "u_multi_doc", name: "Multi Doc", email: "mdoc@hims.test", role: "ADMIN", active: true });
    mockTx.facilityMembership.findFirst
      .mockResolvedValueOnce({ role: "DOCTOR", active: true })
      .mockResolvedValueOnce({ role: "DOCTOR", active: true });
    mockTx.$queryRaw
      .mockResolvedValueOnce([]) // lockActiveAdminsForUpdate
      .mockResolvedValueOnce([]) // lockActiveFacilityAdminsForUpdate
      .mockResolvedValueOnce([]) // P2-8: lock target User row FOR UPDATE
      .mockResolvedValueOnce([{ has_other_facility: true }]);
    mockTx.facilityMembership.updateMany.mockResolvedValueOnce({ count: 1 });
    mockTx.auditLog.create.mockResolvedValueOnce({ id: "aud_2" });

    const res = await updateUser("u_multi_doc", { active: false }, adminActor);
    expect(res.role).toBe("DOCTOR");
    expect(res.active).toBe(false);
    expect(mockTx.user.count).not.toHaveBeenCalled();
    expect(mockTx.facilityMembership.count).not.toHaveBeenCalled();
  });

  it("E-M13: rejects DOCTOR getPatientProfile when only appointment is CANCELLED", async () => {
    mockTx.patient.findUnique.mockResolvedValueOnce({
      id: "pat_1",
      uhid: "HIMS-2026-00001",
      fullName: "Cancelled Only",
      appointments: [{ id: "a_1", status: "CANCELLED", doctor: { id: "doc_1" } }],
      consultations: [],
      admissions: [],
    });

    await expect(getPatientProfile("pat_1", doctorActor)).rejects.toMatchObject({
      statusCode: 403,
    });
  });

  it("E-M13: assertDoctorPatientCareRelationship includes mergedIntoPatientId records", async () => {
    mockTx.patient.findFirst
      .mockResolvedValueOnce({ id: "pat_primary" }) // exists check
      .mockResolvedValueOnce({ id: "pat_primary" }) // care check matches merged source!
      .mockResolvedValueOnce({ id: "pat_primary" }); // listPatientAllergies existence check
    mockTx.patient.findMany.mockResolvedValueOnce([{ id: "pat_merged_src" }]);
    mockTx.patientAllergy.findMany.mockResolvedValueOnce([]);

    const res = await listPatientAllergies("pat_primary", doctorActor);
    expect(res).toEqual([]);
    const careQuery = mockTx.patient.findFirst.mock.calls[1][0];
    expect(JSON.stringify(careQuery.where)).toContain("mergedIntoPatientId");
    expect(JSON.stringify(careQuery.where)).toContain("pat_primary");
  });
});
