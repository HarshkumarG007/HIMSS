import { describe, expect, it, vi } from "vitest";
import {
  applyTenantContextInTx,
  assertValidTenantContext,
  DEFAULT_FACILITY_ID,
  DEFAULT_ORG_ID,
  isValidTenantId,
  requireTenantContext,
} from "@/lib/tenant";
import { signSessionToken, verifySessionToken } from "@/lib/session-token";

describe("Phase 17 Step 2 — Fail-closed tenant context validation", () => {
  it("accepts strictly valid tenant identifiers and rejects missing/malformed inputs", () => {
    expect(isValidTenantId(DEFAULT_ORG_ID)).toBe(true);
    expect(isValidTenantId("org-alpha_01")).toBe(true);

    for (const bad of ["", "  ", "a", "ab", "org; DROP TABLE", "org alpha", null, undefined, 123]) {
      expect(isValidTenantId(bad)).toBe(false);
    }
  });

  it("never falls back to org_default or fac_default when actor lacks tenant claims", () => {
    expect(() =>
      requireTenantContext({ id: "u_1", organizationId: null, facilityId: null })
    ).toThrow(/Valid organization and facility context is required/);

    expect(() =>
      requireTenantContext({ id: "u_1", organizationId: DEFAULT_ORG_ID, facilityId: "" })
    ).toThrow(/Valid organization and facility context is required/);

    expect(() =>
      assertValidTenantContext({ organizationId: "bad id!", facilityId: DEFAULT_FACILITY_ID })
    ).toThrow(/Valid organization and facility context is required/);

    expect(
      requireTenantContext({
        id: "u_1",
        organizationId: "  org_beta ",
        facilityId: " fac_east ",
        departmentId: " dep_opd ",
      })
    ).toEqual({
      organizationId: "org_beta",
      facilityId: "fac_east",
      departmentId: "dep_opd",
      userId: "u_1",
    });
  });

  it("applies transaction-local GUCs with set_config(..., true) for PgBouncer safety", async () => {
    const queryRaw = vi.fn(async () => []);
    await applyTenantContextInTx(
      { $queryRaw: queryRaw } as never,
      { organizationId: "org_a", facilityId: "fac_1", userId: "u_9" }
    );
    expect(queryRaw).toHaveBeenCalledTimes(1);
    const [strings, ...values] = queryRaw.mock.calls[0] as unknown as [
      TemplateStringsArray,
      ...unknown[],
    ];
    const sql = strings.join("?");
    expect(sql).toContain("set_config('app.current_org_id'");
    expect(sql).toContain("set_config('app.current_facility_id'");
    expect(sql).toContain("set_config('app.current_user_id'");
    expect(sql).toContain(", true)");
    expect(values).toEqual(["org_a", "fac_1", "u_9"]);
  });

  it("round-trips orgId and facId claims inside signed session JWTs", async () => {
    const token = await signSessionToken({
      sub: "u_doc_dual",
      role: "DOCTOR",
      name: "Dr Dual",
      ver: 3,
      orgId: "org_two",
      facId: "fac_north",
    });
    const verified = await verifySessionToken(token);
    expect(verified).toMatchObject({
      sub: "u_doc_dual",
      role: "DOCTOR",
      ver: 3,
      orgId: "org_two",
      facId: "fac_north",
    });
  });
});
