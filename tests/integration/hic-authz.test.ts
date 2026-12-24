import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { AuthenticatedUser } from "@/lib/rbac";

const { auditCalls, mhTxSpy, mockActor } = vi.hoisted(() => ({
  auditCalls: [] as Array<Record<string, unknown>>,
  mhTxSpy: vi.fn(),
  mockActor: { current: null as AuthenticatedUser | null },
}));

vi.mock("@/lib/auth", () => ({
  requirePermission: vi.fn(async (perm: string) => {
    const { assertPermission } = await import("@/lib/rbac");
    return assertPermission(mockActor.current, perm as never);
  }),
}));

vi.mock("@/lib/prisma", () => {
  const tx = {
    $queryRaw: vi.fn(async () => [{ "?column?": 1 }]),
    doctor: {
      findFirst: vi.fn(async () => ({
        id: "doc_psych_1",
        facilityId: "fac_main",
        practitionerType: "MENTAL_HEALTH",
        active: true,
        legacyGrandfathered: false,
        legacyGrandfatheredAt: null,
        legacyGrandfatheredUntil: null,
        legacyGrandfatheredApprovedById: null,
        credentials: [
          {
            id: "cred_psych_1",
            facilityId: "fac_main",
            credentialType: "PSYCHIATRIST_MD",
            verificationStatus: "VERIFIED",
            expiresAt: null,
          },
        ],
      })),
    },
    patient: {
      findUnique: vi.fn(async () => ({ id: "pat_1", mergedIntoPatientId: null })),
    },
    user: {
      findUnique: vi.fn(async () => ({ id: "usr_oncall", active: true })),
    },
    mentalHealthNote: {
      findMany: vi.fn(async () => [
        {
          id: "mhn_1",
          patientId: "pat_1",
          doctorId: "doc_psych_1",
          authorUserId: "usr_psych",
          supersedesNoteId: null,
          noteBody: "TOP SECRET THERAPY BODY MUST NEVER HIT AUDIT LOG",
          contentSha256: "a".repeat(64),
          crisisFlag: false,
          escalationOutcome: null,
          escalatedToUserId: null,
          escalatedAt: null,
          createdAt: new Date("2026-12-24T09:00:00Z"),
        },
      ]),
      create: vi.fn(async (args: { data: { contentSha256: string; crisisFlag: boolean } }) => ({
        id: "mhn_created",
        patientId: "pat_1",
        doctorId: "doc_psych_1",
        supersedesNoteId: null,
        contentSha256: args.data.contentSha256,
        crisisFlag: args.data.crisisFlag,
        escalationOutcome: null,
        escalatedToUserId: null,
        escalatedAt: null,
        createdAt: new Date("2026-12-24T10:00:00Z"),
      })),
    },
    auditLog: {
      create: vi.fn(async (args: { data: Record<string, unknown> }) => {
        auditCalls.push(args.data);
        return { id: "aud_1" };
      }),
    },
  };

  return {
    prisma: tx,
    withTenantRead: vi.fn(async (_t: unknown, fn: (c: typeof tx) => Promise<unknown>) => fn(tx)),
    withTenantTransaction: vi.fn(async (_t: unknown, fn: (c: typeof tx) => Promise<unknown>) => fn(tx)),
    withMentalHealthTransaction: vi.fn(async (t: unknown, fn: (c: typeof tx) => Promise<unknown>) => {
      mhTxSpy(t);
      return fn(tx);
    }),
  };
});

import * as mhNotesRoute from "@/app/api/hic/mental-health/notes/route";
import * as mhGrantsRoute from "@/app/api/hic/mental-health/grants/route";

describe("Phase 21 — MentalHealthNote Standing-Admin Block, Crisis Gate & Hash-Only Audit", () => {
  beforeEach(() => {
    auditCalls.length = 0;
    mhTxSpy.mockClear();
    mockActor.current = null;
  });

  it("denies standing ADMIN access to confidential mental health note GET/POST with 403", async () => {
    mockActor.current = {
      id: "usr_admin",
      name: "Admin",
      email: "admin@walkthrough.invalid",
      role: "ADMIN",
      active: true,
      organizationId: "org_1",
      facilityId: "fac_main",
    };

    const getRes = await mhNotesRoute.GET(
      new NextRequest("http://localhost:3000/api/hic/mental-health/notes")
    );
    expect(getRes.status).toBe(403);

    const postRes = await mhNotesRoute.POST(
      new NextRequest("http://localhost:3000/api/hic/mental-health/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ patientId: "pat_1", noteBody: "Attempted admin note write" }),
      })
    );
    expect(postRes.status).toBe(403);
    expect(mhTxSpy).not.toHaveBeenCalled();
  });

  it("uses withMentalHealthTransaction and logs ONLY IDs/SHA-256 hashes (zero note text)", async () => {
    mockActor.current = {
      id: "usr_psych",
      name: "Dr Psych",
      email: "psych@walkthrough.invalid",
      role: "DOCTOR",
      active: true,
      doctorId: "doc_psych_1",
      organizationId: "org_1",
      facilityId: "fac_main",
    };

    const res = await mhNotesRoute.GET(
      new NextRequest("http://localhost:3000/api/hic/mental-health/notes?patientId=pat_1")
    );
    expect(res.status).toBe(200);
    expect(mhTxSpy).toHaveBeenCalledTimes(1);
    expect(auditCalls).toHaveLength(1);
    expect(auditCalls[0]?.action).toBe("MH_NOTE_READ");
    expect(JSON.stringify(auditCalls[0])).not.toContain("TOP SECRET THERAPY BODY");
  });

  it("blocks crisis-flagged mental health note without escalationOutcome + escalatedToUserId (409 ESCALATION_REQUIRED)", async () => {
    mockActor.current = {
      id: "usr_psych",
      name: "Dr Psych",
      email: "psych@walkthrough.invalid",
      role: "DOCTOR",
      active: true,
      doctorId: "doc_psych_1",
      organizationId: "org_1",
      facilityId: "fac_main",
    };

    const res = await mhNotesRoute.POST(
      new NextRequest("http://localhost:3000/api/hic/mental-health/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          patientId: "pat_1",
          noteBody: "Acute distress noted during session.",
          crisisFlag: true,
        }),
      })
    );
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error.code).toBe("ESCALATION_REQUIRED");
  });

  it("blocks self-grant break-glass mental health access (403) and crisis self-escalation (409)", async () => {
    mockActor.current = {
      id: "usr_psych",
      name: "Dr Psych",
      email: "psych@walkthrough.invalid",
      role: "DOCTOR",
      active: true,
      doctorId: "doc_psych_1",
      organizationId: "org_1",
      facilityId: "fac_main",
    };

    const grantRes = await mhGrantsRoute.POST(
      new NextRequest("http://localhost:3000/api/hic/mental-health/grants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          patientId: "pat_1",
          granteeUserId: "usr_psych",
          justification: "Attempting self-grant bypass",
          durationHours: 12,
        }),
      })
    );
    expect(grantRes.status).toBe(403);

    const selfEscalateRes = await mhNotesRoute.POST(
      new NextRequest("http://localhost:3000/api/hic/mental-health/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          patientId: "pat_1",
          noteBody: "Acute distress during consult.",
          crisisFlag: true,
          escalationOutcome: "Attempted self-escalation",
          escalatedToUserId: "usr_psych",
        }),
      })
    );
    expect(selfEscalateRes.status).toBe(409);
    expect((await selfEscalateRes.json()).error.code).toBe("ESCALATION_REQUIRED");
  });
});
