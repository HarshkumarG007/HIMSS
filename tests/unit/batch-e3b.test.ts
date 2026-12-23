import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_CALLED_AUTO_HOLD_MINUTES,
  resolveCalledAutoHoldMinutes,
} from "@/services/queue-service";
import { acceptWaitlistSchema } from "@/validators/clinical-safety";

const { requirePermissionMock, acceptWaitlistOfferMock } = vi.hoisted(() => ({
  requirePermissionMock: vi.fn(),
  acceptWaitlistOfferMock: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  requirePermission: requirePermissionMock,
}));

vi.mock("@/services/waitlist-service", () => ({
  acceptWaitlistOffer: acceptWaitlistOfferMock,
}));

import { POST as acceptWaitlistPost } from "@/app/api/waitlist/[id]/accept/route";

describe("Batch E3-B — CALLED Auto-Hold Config, Waitlist offerCode Schema & Accept Route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requirePermissionMock.mockResolvedValue({
      id: "u_rec",
      role: "RECEPTION",
      active: true,
      organizationId: "org_1",
      facilityId: "fac_1",
    });
    acceptWaitlistOfferMock.mockResolvedValue({ token: { id: "qt_1" } });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("#15: resolveCalledAutoHoldMinutes defaults safely to 10 and clamps env overrides to [2, 120]", () => {
    vi.stubEnv("QUEUE_CALLED_HOLD_MINUTES", "");
    expect(resolveCalledAutoHoldMinutes()).toBe(DEFAULT_CALLED_AUTO_HOLD_MINUTES);
    expect(DEFAULT_CALLED_AUTO_HOLD_MINUTES).toBe(10);

    vi.stubEnv("QUEUE_CALLED_HOLD_MINUTES", "0");
    expect(resolveCalledAutoHoldMinutes()).toBe(10);

    vi.stubEnv("QUEUE_CALLED_HOLD_MINUTES", "1");
    expect(resolveCalledAutoHoldMinutes()).toBe(10);

    vi.stubEnv("QUEUE_CALLED_HOLD_MINUTES", "15");
    expect(resolveCalledAutoHoldMinutes()).toBe(15);

    vi.stubEnv("QUEUE_CALLED_HOLD_MINUTES", "999");
    expect(resolveCalledAutoHoldMinutes()).toBe(120);

    vi.stubEnv("QUEUE_CALLED_HOLD_MINUTES", "abc");
    expect(resolveCalledAutoHoldMinutes()).toBe(10);
  });

  it("#16: acceptWaitlistSchema validates optional opaque offerCode strictly", () => {
    expect(acceptWaitlistSchema.safeParse({}).success).toBe(true);
    expect(
      acceptWaitlistSchema.safeParse({
        idempotencyKey: "wl-accept-key-1234",
        offerCode: "AbCdEfGhIjKlMnOpQrStUvWx",
      }).success
    ).toBe(true);
    expect(acceptWaitlistSchema.safeParse({ offerCode: "short" }).success).toBe(false);
    expect(acceptWaitlistSchema.safeParse({ offerCode: "   " }).success).toBe(false);
    expect(
      acceptWaitlistSchema.safeParse({ offerCode: "x".repeat(129) }).success
    ).toBe(false);
    expect(acceptWaitlistSchema.safeParse({ extra: true }).success).toBe(false);
  });

  it("#16: POST /api/waitlist/[id]/accept allows empty body, rejects malformed JSON (400), and rejects oversized body (413)", async () => {
    const emptyReq = new NextRequest("http://localhost/api/waitlist/wl_1/accept", {
      method: "POST",
      body: "",
      headers: { "content-type": "application/json" },
    });
    const emptyRes = await acceptWaitlistPost(emptyReq, { params: Promise.resolve({ id: "wl_1" }) });
    expect(emptyRes.status).toBe(200);
    expect(acceptWaitlistOfferMock).toHaveBeenCalledWith("wl_1", undefined, expect.anything(), undefined);

    const badJsonReq = new NextRequest("http://localhost/api/waitlist/wl_1/accept", {
      method: "POST",
      body: '{"offerCode":"truncated',
      headers: { "content-type": "application/json" },
    });
    const badJsonRes = await acceptWaitlistPost(badJsonReq, { params: Promise.resolve({ id: "wl_1" }) });
    expect(badJsonRes.status).toBe(400);
    const badJsonBody = (await badJsonRes.json()) as { error?: { code?: string } };
    expect(badJsonBody.error?.code).toBe("INVALID_JSON");
    expect(acceptWaitlistOfferMock).toHaveBeenCalledTimes(1);

    const bigReq = new NextRequest("http://localhost/api/waitlist/wl_1/accept", {
      method: "POST",
      body: JSON.stringify({ offerCode: "x".repeat(70 * 1024) }),
      headers: { "content-type": "application/json" },
    });
    const bigRes = await acceptWaitlistPost(bigReq, { params: Promise.resolve({ id: "wl_1" }) });
    expect(bigRes.status).toBe(413);
    expect(acceptWaitlistOfferMock).toHaveBeenCalledTimes(1);
  });
});
