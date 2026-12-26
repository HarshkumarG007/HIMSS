import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { queryRawMock, mockUser } = vi.hoisted(() => ({
  queryRawMock: vi.fn(),
  mockUser: {
    id: "u_doc",
    name: "Doctor",
    email: "doctor@example.invalid",
    role: "DOCTOR" as const,
    active: true,
    organizationId: "org_default",
    facilityId: "fac_default",
  },
}));

vi.mock("@/lib/prisma", () => ({
  prisma: { $queryRaw: queryRawMock },
  withTenantRead: vi.fn(),
  withTenantTransaction: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  requirePermission: vi.fn(async () => mockUser),
}));

import { POST as soapDraftPost } from "@/app/api/ai/soap-draft/route";
import { GET as actionBoardGet } from "@/app/api/operations/action-board/route";
import { POST as schemeScreenPost } from "@/app/api/affordability/scheme-screen/route";

describe("TASK 002.1 — Live Hospital Route Runtime Feature-Gate Enforcement (P1-7)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 403 FEATURE_LOCKED_BY_GOVERNANCE when policy row is missing (fail-closed)", async () => {
    queryRawMock.mockResolvedValueOnce([]);
    const res = await actionBoardGet();
    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json?.error?.code).toBe("FEATURE_LOCKED_BY_GOVERNANCE");
  });

  it("returns 403 FEATURE_LOCKED_BY_GOVERNANCE when killSwitchActive=true or globalLockdownActive=true", async () => {
    queryRawMock.mockResolvedValueOnce([
      {
        feature_key: "ai_documentation_copilot",
        clinical_validation_required: true,
        regulatory_gate_required: true,
        release_gate_approved: true,
        dev_enabled: true,
        demo_enabled: true,
        pilot_enabled: true,
        prod_enabled: true,
        kill_switch_active: true,
        allowed_org_ids_json: ["org_default"],
        allowed_roles_json: ["DOCTOR"],
        review_expires_at: new Date(Date.now() + 86_400_000),
        clinical_approval_ref: "CLIN-1",
        regulatory_approval_ref: "REG-1",
        global_lockdown_active: false,
        global_lockdown_reason: null,
      },
    ]);
    const killed = await soapDraftPost(
      new NextRequest("http://localhost:3000/api/ai/soap-draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      })
    );
    expect(killed.status).toBe(403);
    expect((await killed.json())?.error?.details?.denialCode).toBe("KILL_SWITCH_ACTIVE");

    queryRawMock.mockResolvedValueOnce([
      {
        feature_key: "revenue_insurance_pmjay",
        clinical_validation_required: false,
        regulatory_gate_required: true,
        release_gate_approved: true,
        dev_enabled: true,
        demo_enabled: true,
        pilot_enabled: true,
        prod_enabled: true,
        kill_switch_active: false,
        allowed_org_ids_json: ["org_default"],
        allowed_roles_json: ["DOCTOR"],
        review_expires_at: new Date(Date.now() + 86_400_000),
        clinical_approval_ref: null,
        regulatory_approval_ref: "REG-1",
        global_lockdown_active: true,
        global_lockdown_reason: "Incident containment",
      },
    ]);
    const locked = await schemeScreenPost(
      new NextRequest("http://localhost:3000/api/affordability/scheme-screen", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      })
    );
    expect(locked.status).toBe(403);
    expect((await locked.json())?.error?.details?.denialCode).toBe("GLOBAL_LOCKDOWN");
  });
});
