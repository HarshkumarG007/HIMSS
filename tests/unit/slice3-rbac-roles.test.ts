import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ALL_USER_ROLES,
  canViewFinancialSummary,
  hasPermission,
  isClinicalTextRedactedRole,
} from "@/lib/rbac";
import { SESSION_ROLES } from "@/lib/session-token";
import { createUserSchema, updateUserSchema } from "@/validators/auth";

const { mockBillAgg, mockApptFindMany, mockAdmFindMany, mockPatientFindUnique } =
  vi.hoisted(() => ({
    mockBillAgg: vi.fn().mockResolvedValue({ _sum: { balancePaise: 50000 }, _count: { _all: 2 } }),
    mockApptFindMany: vi.fn().mockResolvedValue([{ id: "appt_1" }]),
    mockAdmFindMany: vi.fn().mockResolvedValue([{ id: "adm_1" }]),
    mockPatientFindUnique: vi.fn(),
  }));

vi.mock("@/lib/prisma", () => ({
  withTenantRead: vi.fn(async (_tenant: unknown, fn: (tx: unknown) => Promise<unknown>) =>
    fn({
      patient: {
        count: vi.fn().mockResolvedValue(4),
        findUnique: mockPatientFindUnique,
      },
      appointment: {
        count: vi.fn().mockResolvedValue(2),
        findMany: mockApptFindMany,
      },
      bed: { groupBy: vi.fn().mockResolvedValue([]) },
      admission: {
        count: vi.fn().mockResolvedValue(1),
        findMany: mockAdmFindMany,
      },
      bill: { aggregate: mockBillAgg },
    })
  ),
}));

import { getDashboardSummary } from "@/services/dashboard-service";
import { getPatientProfile } from "@/services/patient-service";

describe("Slice 3 — Granular UserRole & PRIVACY_OFFICER Isolation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("accepts all 8 roles in Zod create/update schemas and rejects unknown roles", () => {
    expect(ALL_USER_ROLES).toHaveLength(8);
    expect([...SESSION_ROLES]).toEqual([...ALL_USER_ROLES]);
    for (const role of ALL_USER_ROLES) {
      expect(updateUserSchema.parse({ role }).role).toBe(role);
      expect(
        createUserSchema.parse({
          name: "Test Staff",
          email: "staff@example.invalid",
          password: "StrongPassword123!",
          role,
        }).role
      ).toBe(role);
    }
    expect(() => updateUserSchema.parse({ role: "SUPER_ADMIN" })).toThrow();
  });

  it("enforces zero standing clinical-record, patient-chart, billing, or mental-health read rights on PRIVACY_OFFICER", () => {
    const forbiddenForPrivacyOfficer = [
      "patients:read",
      "patients:write",
      "patients:merge",
      "allergies:write",
      "vitals:write",
      "appointments:read",
      "consultations:read",
      "consultations:write",
      "consultations:amend",
      "admissions:read",
      "billing:read",
      "billing:write",
      "payments:record",
      "payments:refund",
      "discharge:process",
      "discharge:override_dues",
      "reports:read",
      "users:manage",
      "hic:read",
      "hic:plans_write",
      "hic:plans_review",
      "hic:mental_health_read",
      "hic:mental_health_write",
      "hic:fhir_export",
      "ehr:conditions_write",
      "documents:read",
      "documents:write",
      "pharmacy:read",
      "pharmacy:manage",
      "pharmacy:dispense",
      "lab:read",
      "lab:order",
      "lab:manage",
      "lab:critical_ack",
      "clinical:icu_write",
      "surveillance:manage",
      "field_drafts:write",
      "outbox:manage",
      "ai:clinical_assist",
      "ai:ops_assist",
      "followups:manage",
      "clinical:alerts_manage",
      "continuity:manage",
      "affordability:manage",
      "emergency:transfer_manage",
      "rural:referrals_manage",
      "incidents:report",
      "incidents:read",
      "sharing:manage",
      "coordination:registry_manage",
    ] as const;

    for (const perm of forbiddenForPrivacyOfficer) {
      expect(
        hasPermission("PRIVACY_OFFICER", perm),
        `PRIVACY_OFFICER MUST NOT hold ${perm}`
      ).toBe(false);
    }

    expect(hasPermission("PRIVACY_OFFICER", "dashboard:read")).toBe(true);
    expect(hasPermission("PRIVACY_OFFICER", "audit:read")).toBe(true);
    expect(hasPermission("PRIVACY_OFFICER", "hic:mh_grant_manage")).toBe(true);
    expect(hasPermission("PRIVACY_OFFICER", "dpdp:requests_manage")).toBe(true);
    expect(hasPermission("PRIVACY_OFFICER", "abdm:consent_manage")).toBe(true);
  });

  it("enforces least-privilege boundaries for NURSE, PHARMACIST, LAB_TECH, and BILLING_CLERK", () => {
    expect(hasPermission("NURSE", "vitals:write")).toBe(true);
    expect(hasPermission("NURSE", "consultations:read")).toBe(true);
    expect(hasPermission("NURSE", "consultations:write")).toBe(false);
    expect(hasPermission("NURSE", "billing:read")).toBe(false);
    expect(hasPermission("NURSE", "audit:read")).toBe(false);

    expect(hasPermission("PHARMACIST", "consultations:read")).toBe(true);
    expect(hasPermission("PHARMACIST", "consultations:write")).toBe(false);
    expect(hasPermission("PHARMACIST", "vitals:write")).toBe(false);
    expect(hasPermission("PHARMACIST", "billing:read")).toBe(false);

    expect(hasPermission("LAB_TECH", "patients:read")).toBe(true);
    expect(hasPermission("LAB_TECH", "consultations:read")).toBe(false);
    expect(hasPermission("LAB_TECH", "billing:read")).toBe(false);
    expect(hasPermission("LAB_TECH", "dpdp:requests_manage")).toBe(false);
    expect(hasPermission("LAB_TECH", "outbox:manage")).toBe(false);

    expect(hasPermission("BILLING_CLERK", "billing:write")).toBe(true);
    expect(hasPermission("BILLING_CLERK", "payments:record")).toBe(true);
    expect(hasPermission("BILLING_CLERK", "payments:refund")).toBe(false);
    expect(hasPermission("BILLING_CLERK", "discharge:override_dues")).toBe(false);
    expect(hasPermission("BILLING_CLERK", "consultations:read")).toBe(false);
    expect(hasPermission("BILLING_CLERK", "audit:read")).toBe(false);

    expect(isClinicalTextRedactedRole("RECEPTION")).toBe(true);
    expect(isClinicalTextRedactedRole("BILLING_CLERK")).toBe(true);
    expect(isClinicalTextRedactedRole("LAB_TECH")).toBe(true);
    expect(isClinicalTextRedactedRole("PRIVACY_OFFICER")).toBe(true);
    expect(isClinicalTextRedactedRole("NURSE")).toBe(false);
    expect(isClinicalTextRedactedRole("PHARMACIST")).toBe(false);
    expect(isClinicalTextRedactedRole("DOCTOR")).toBe(false);

    expect(canViewFinancialSummary("BILLING_CLERK")).toBe(true);
    expect(canViewFinancialSummary("NURSE")).toBe(false);
    expect(canViewFinancialSummary("PHARMACIST")).toBe(false);
    expect(canViewFinancialSummary("LAB_TECH")).toBe(false);
    expect(canViewFinancialSummary("PRIVACY_OFFICER")).toBe(false);
  });

  it("hides financial KPIs and patient-name lists from PRIVACY_OFFICER on dashboard", async () => {
    const summary = await getDashboardSummary({
      id: "u_po",
      name: "PO",
      email: "po@example.invalid",
      role: "PRIVACY_OFFICER",
      active: true,
      organizationId: "org_1",
      facilityId: "fac_1",
    });

    expect(mockBillAgg).not.toHaveBeenCalled();
    expect(mockApptFindMany).not.toHaveBeenCalled();
    expect(mockAdmFindMany).not.toHaveBeenCalled();
    expect(summary.kpis.pendingDuesPaise).toBeNull();
    expect(summary.recentAppointments).toEqual([]);
    expect(summary.activeInpatients).toEqual([]);
  });

  it("redacts clinical consultation text in getPatientById for BILLING_CLERK and LAB_TECH", async () => {
    mockPatientFindUnique.mockResolvedValue({
      id: "pat_1",
      uhid: "HIMS-1",
      fullName: "Synth Patient",
      appointments: [],
      consultations: [{ id: "con_1", appointmentId: "appt_1", createdAt: new Date(), doctor: { id: "d1", name: "Dr", department: "OPD" } }],
      admissions: [],
      bills: [],
    });

    for (const role of ["BILLING_CLERK", "LAB_TECH"] as const) {
      const res = await getPatientProfile("pat_1", {
        id: "u_x",
        name: "Staff",
        email: "x@example.invalid",
        role,
        active: true,
        organizationId: "org_1",
        facilityId: "fac_1",
      });
      expect(res.consultations[0]).not.toHaveProperty("notes");
      expect(res.consultations[0]).not.toHaveProperty("diagnosis");
      const lastCallInclude =
        mockPatientFindUnique.mock.calls[mockPatientFindUnique.mock.calls.length - 1][0].include;
      expect(lastCallInclude.consultations.select).toBeDefined();
      expect(lastCallInclude.consultations.select).not.toHaveProperty("notes");
    }
  });
});
