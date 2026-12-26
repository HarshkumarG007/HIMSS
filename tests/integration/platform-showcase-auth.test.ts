import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError, unauthorized } from "@/lib/errors";

const mockOwnerGuard = vi.hoisted(() => ({
  fn: vi.fn(),
}));

vi.mock("@/services/platform-governance-service", () => ({
  requirePlatformOwner: mockOwnerGuard.fn,
}));

import { GET as showcaseCatalogGet } from "@/app/api/platform/showcase/route";
import { POST as showcaseRunPost } from "@/app/api/platform/showcase/[key]/route";

describe("Owner-only Pitch Showcase API authorization", () => {
  beforeEach(() => {
    mockOwnerGuard.fn.mockReset();
  });

  it("rejects unauthenticated and hospital callers with 401 and leaks zero catalog data", async () => {
    mockOwnerGuard.fn.mockRejectedValue(unauthorized("Platform owner authentication required."));
    const res1 = await showcaseCatalogGet();
    expect(res1.status).toBe(401);
    const body1 = await res1.text();
    expect(body1).not.toContain("GAP-01");

    const req = new NextRequest("http://localhost:3000/api/platform/showcase/emar", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    const res2 = await showcaseRunPost(req, { params: Promise.resolve({ key: "emar" }) });
    expect(res2.status).toBe(401);
  });

  it("rejects PLATFORM_SECURITY_APPROVER with 403 (strictly PLATFORM_OWNER only)", async () => {
    mockOwnerGuard.fn.mockRejectedValue(
      new AppError(403, "FORBIDDEN", "Only PLATFORM_OWNER may perform this action.")
    );
    const res = await showcaseCatalogGet();
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain("GAP-01");
  });

  it("allows authenticated PLATFORM_OWNER and preserves zero-DB / synthetic-only headers", async () => {
    mockOwnerGuard.fn.mockResolvedValue({
      id: "plat_owner_1",
      displayName: "Platform Owner",
      role: "PLATFORM_OWNER",
    });

    const catRes = await showcaseCatalogGet();
    expect(catRes.status).toBe(200);
    expect(catRes.headers.get("cache-control")).toContain("no-store");
    const catJson = (await catRes.json()) as {
      data: { pitchBoundary: { migrationsAdded: number; clinicalDataAccess: boolean }; modules: unknown[] };
    };
    expect(catJson.data.pitchBoundary.migrationsAdded).toBe(0);
    expect(catJson.data.pitchBoundary.clinicalDataAccess).toBe(false);
    expect(catJson.data.modules).toHaveLength(8);

    const req = new NextRequest("http://localhost:3000/api/platform/showcase/emar", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ patientIdVerified: false }),
    });
    const runRes = await showcaseRunPost(req, { params: Promise.resolve({ key: "emar" }) });
    expect(runRes.status).toBe(200);
    const runJson = (await runRes.json()) as {
      data: { syntheticOnly: boolean; databaseWrites: boolean; result: { allowed: boolean } };
    };
    expect(runJson.data.syntheticOnly).toBe(true);
    expect(runJson.data.databaseWrites).toBe(false);
    expect(runJson.data.result.allowed).toBe(false);
  });
});
